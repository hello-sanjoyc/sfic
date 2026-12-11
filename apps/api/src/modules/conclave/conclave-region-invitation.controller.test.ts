import assert from "node:assert/strict";
import { test } from "node:test";
import type { FastifyReply, FastifyRequest } from "fastify";
import { emailService } from "../email/email.service.js";
import { conclaveController } from "./conclave.controller.js";
import { TEST_INVITATION_RECIPIENT } from "./conclave-test-invitation.js";

test("Region invitations use the configured test or real recipients and reserve real sends", async () => {
    const originalSendEmail = emailService.sendEmail;
    const sentTo: string[] = [];
    let mode: "test" | "real" = "test";
    let duplicate = false;
    let pending = false;
    let recordFailure = false;
    let recordCalls = 0;
    let firstAddress = "one@example.com";
    let reservedAddress: string | null = null;
    let nextSendId = 19;
    let reservationListChanged = false;
    const deliveryKeys: string[][] = [];
    emailService.sendEmail = async (email) => { sentTo.push(email.to); return { delivered: true }; };
    const client = {
        async query(sql: string, values: readonly unknown[] = []) {
            if (sql.includes("REGION_CONCLAVE_FULLMARKS")) return { rows: [{ setting_value: "100" }] };
            if (sql.includes("WITH chosen AS")) return { rows: [
                { application_number: "APP-1", applicant_name: "One", email: firstAddress, phone: null, challenge_category: null, conclave_mark: null, conclave_rank: null },
                { application_number: "APP-2", applicant_name: "Two", email: "two@example.com", phone: null, challenge_category: null, conclave_mark: null, conclave_rank: null },
                ...(reservationListChanged ? [{ application_number: "APP-3", applicant_name: "Three", email: "three@example.com", phone: null, challenge_category: null, conclave_mark: null, conclave_rank: null }] : []),
            ] };
            if (sql.includes("FOR SHARE OF participant")) {
                const numbers = values[0] as string[];
                return { rows: numbers.map((applicationNumber) => ({ application_number: applicationNumber,
                    email: applicationNumber === "APP-1" ? reservedAddress ?? firstAddress : "two@example.com" })) };
            }
            if (sql.includes("selected.delivery_status = 'pending'")) return { rows: pending ? [{ application_number: "APP-1" }] : [] };
            if (sql.includes("RETURNING id::text")) return { rows: [{ id: String(nextSendId++) }] };
            if (sql.includes("ON CONFLICT DO NOTHING RETURNING application_number")) {
                deliveryKeys.push([...(values[3] as string[])]);
                return { rows: duplicate ? [] : [{ application_number: "APP-1" }, { application_number: "APP-2" }] };
            }
            return { rows: [] };
        },
        release() {},
    };
    const pg = {
        async connect() { return client; },
        async query(sql: string) {
            if (sql.includes("UPDATE public.conclave_invitation_send_applications")) {
                if (recordFailure && recordCalls++ === 0) throw new Error("Delivery status write failed");
                return { rows: [] };
            }
            if (sql.includes("SEND_INVITATION_CONCLAVE_EMAIL")) return { rows: [{ setting_value: mode === "real" ? "true" : "false" }] };
            if (sql.includes("REGION_CONCLAVE_FULLMARKS")) return { rows: [{ setting_value: "100" }] };
            if (sql.includes("FROM public.conclave_settings WHERE scope_type = 'region'")) return { rows: [{ capacity: 40 }] };
            if (sql.includes("WITH chosen AS")) return { rows: [
                { application_number: "APP-1", applicant_name: "One", email: firstAddress, phone: null, challenge_category: null, conclave_mark: null, conclave_rank: null },
                { application_number: "APP-2", applicant_name: "Two", email: "two@example.com", phone: null, challenge_category: null, conclave_mark: null, conclave_rank: null },
            ] };
            if (sql.includes("FROM public.conclave_invitation_sends") && sql.includes("ORDER BY sent_at DESC")) {
                return { rows: [{ id: "19", delivery_mode: mode, test_recipient: mode === "test" ? TEST_INVITATION_RECIPIENT : null,
                    subject: mode === "test" ? "[TEST] Invitation" : "Invitation", message_body: "Attend", sent_at: new Date() }] };
            }
            if (sql.includes("FALSE AS delivered") || sql.includes("AS delivered")) {
                return { rows: [{ application_number: "APP-1", delivered: mode === "real" }, { application_number: "APP-2", delivered: mode === "real" }] };
            }
            return { rows: [] };
        },
    };
    async function send(expectedMode: "test" | "real", subject: string, applicationNumbers = ["APP-1", "APP-2"]) {
        let body: unknown;
        const request = {
            adminAccess: { role: "SUPERADMIN", userId: 1 }, params: { regionCode: "EASTERN_REGION" },
            body: { applicationNumbers, expectedMode, subject, message: "Attend" }, server: { pg }, log: { error() {} },
        } as unknown as FastifyRequest;
        const reply = { code() { return this; }, send(value: unknown) { body = value; return this; } } as unknown as FastifyReply;
        await conclaveController.sendRegionInvitation(request, reply);
        return body as { statusCode: number; data: { deliveryMode: string } };
    }
    try {
        assert.equal((await send("test", "[TEST] Invitation")).statusCode, 200);
        assert.deepEqual(sentTo, [TEST_INVITATION_RECIPIENT]);
        mode = "real";
        assert.equal((await send("real", "Invitation")).statusCode, 200);
        assert.deepEqual(sentTo, [TEST_INVITATION_RECIPIENT, "one@example.com", "two@example.com"]);
        recordFailure = true;
        recordCalls = 0;
        assert.equal((await send("real", "Invitation retry")).statusCode, 500);
        assert.deepEqual(sentTo.slice(-2), ["one@example.com", "two@example.com"]);
        recordFailure = false;
        reservationListChanged = true;
        assert.equal((await send("real", "Invitation")).statusCode, 409);
        reservationListChanged = false;
        assert.equal((await send("real", "Invitation")).statusCode, 200);
        assert.deepEqual(sentTo.slice(-2), ["one@example.com", "two@example.com"]);
        assert.notDeepEqual(deliveryKeys[0], deliveryKeys[2]);
        pending = true;
        assert.equal((await send("real", "Invitation")).statusCode, 409);
        pending = false;
        firstAddress = "new@example.com";
        reservedAddress = "changed-again@example.com";
        assert.equal((await send("real", "Invitation retry")).statusCode, 409);
        assert.equal(sentTo.length, 7);
        reservedAddress = null;
        assert.equal((await send("real", "Invitation retry")).statusCode, 200);
        assert.deepEqual(sentTo.slice(-1), ["two@example.com"]);
        duplicate = true;
        assert.equal((await send("real", "Invitation")).statusCode, 409);
        assert.equal((await send("real", "Invitation", ["APP-1"])).statusCode, 409);
        assert.equal((await send("test", "[TEST] Invitation")).statusCode, 409);
        assert.equal(sentTo.length, 9);
    } finally {
        emailService.sendEmail = originalSendEmail;
    }
});
