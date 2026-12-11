import assert from "node:assert/strict";
import { test } from "node:test";
import type { FastifyReply, FastifyRequest } from "fastify";
import { emailService } from "../email/email.service.js";
import { conclaveController } from "./conclave.controller.js";
import { TEST_INVITATION_RECIPIENT } from "./conclave-test-invitation.js";

test("the invitation setting routes District and State sends only to the test address or selected participants", async () => {
    const originalSendEmail = emailService.sendEmail;
    let mode: "test" | "real" = "test";
    let pending = false;
    let recordFailure = false;
    let recordCalls = 0;
    let firstAddress = "one@example.com";
    let reservedAddress: string | null = null;
    let reservationPending = false;
    let reservationListChanged = false;
    const sentTo: string[] = [];
    emailService.sendEmail = async (email) => { sentTo.push(email.to); return { delivered: true }; };
    const client = {
        async query(sql: string, values: readonly unknown[] = []) {
            if (sql.includes("FOR UPDATE")) return { rows: [{ id: "3" }] };
            if (sql.includes("FOR SHARE OF participant")) {
                const numbers = reservationListChanged ? ["APP-1", "APP-2", "APP-3"] : ["APP-1", "APP-2"];
                return { rows: numbers.map((applicationNumber) => ({ application_number: applicationNumber,
                    email: applicationNumber === "APP-1" ? reservedAddress ?? firstAddress : "two@example.com" })) };
            }
            if (sql.includes("SELECT DISTINCT selected.application_number")) {
                return { rows: reservationPending && sql.includes("delivery_status = 'pending'")
                    ? [{ application_number: "APP-1" }] : [] };
            }
            if (sql.includes("RETURNING id::text")) return { rows: [{ id: "19" }] };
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
            if (sql.includes("FROM public.districts d JOIN public.states s")) {
                return { rows: [{ state_id: "11", state_name: "West Bengal" }] };
            }
            if (sql.includes("SELECT s.name_en AS name")) {
                return { rows: [{ name: "Jharkhand" }] };
            }
            if (sql.includes("WITH state_codes(name, code) AS") && sql.includes("AS district_enabled")) {
                return { rows: [{ district_enabled: true, state_enabled: true }] };
            }
            if (sql.includes("SELECT settings.district_id::text AS district_id")) {
                return { rows: [{ district_id: "33" }] };
            }
            if (sql.includes("COUNT(c.id)::text AS total")) {
                return { rows: [{ state_name: "Jharkhand", total: "2", completed: "2" }] };
            }
            if (sql.includes("setting_key = 'SEND_INVITATION_CONCLAVE_EMAIL'")) {
                return { rows: [{ setting_value: mode === "real" ? "true" : "false" }] };
            }
            if (sql.includes("FROM public.conclave_settings WHERE scope_type = 'district'")) {
                return { rows: [{ capacity: 40 }] };
            }
            if (sql.includes("FROM public.conclave_settings cs")) {
                return { rows: [{ capacity: 40, state_name: "Jharkhand" }] };
            }
            if (sql.includes("array_agg(application_number")) {
                return { rows: [{ application_numbers: ["APP-1", "APP-2"], confirmed_at: new Date() }] };
            }
            if (sql.includes("COUNT(pa.id)::text AS total")) {
                return { rows: [{ district_name: "Example", state_name: "Jharkhand", total: "2", completed: "2", on_evaluation: "0" }] };
            }
            if (sql.includes("WITH scored AS")) {
                return { rows: [
                    { application_number: "APP-1", applicant_name: "One", email: firstAddress, phone: "1234567890", category: "JUNIOR", challenge_category: null, category_rank: "1", total_score: 75 },
                    { application_number: "APP-2", applicant_name: "Two", email: "two@example.com", phone: "1234567890", category: "OPEN", challenge_category: null, category_rank: "1", total_score: 70 },
                ] };
            }
            if (sql.includes("selected.delivery_status = 'pending'")) return { rows: pending ? [{ application_number: "APP-1" }] : [] };
            if (sql.includes("SELECT latest.test_recipient")) {
                return { rows: [{ application_numbers: ["APP-1", "APP-2"], recipient: TEST_INVITATION_RECIPIENT, sent_at: new Date() }] };
            }
            if (sql.includes("SELECT id::text, delivery_mode")) {
                return { rows: [{ id: "19", delivery_mode: mode, test_recipient: mode === "test" ? TEST_INVITATION_RECIPIENT : null,
                    subject: mode === "test" ? "[TEST] Invitation" : "Invitation", message_body: "Attend", sent_at: new Date() }] };
            }
            if (sql.includes("AS delivered") || sql.includes("FALSE AS delivered")) {
                return { rows: [{ application_number: "APP-1", delivered: mode === "real" }, { application_number: "APP-2", delivered: mode === "real" }] };
            }
            return { rows: [] };
        },
    };
    async function send(scope: "district" | "state", expectedMode: "test" | "real", subject: string) {
        let body: unknown;
        const request = {
            adminAccess: { role: "SUPERADMIN", stateId: null, districtId: null, userId: 1 },
            params: scope === "state" ? { stateId: "3" } : { districtId: "210" },
            body: { applicationNumbers: ["APP-1", "APP-2"], expectedMode, subject, message: "Attend" },
            server: { pg },
            log: { error() {} },
        } as unknown as FastifyRequest;
        const reply = { code() { return this; }, send(value: unknown) { body = value; return this; } } as unknown as FastifyReply;
        await (scope === "state" ? conclaveController.sendStateInvitation : conclaveController.sendDistrictInvitation)(request, reply);
        return body as { statusCode: number; data: { deliveryMode: string; deliveredCount: number } };
    }
    try {
        assert.equal((await send("district", "test", "[TEST] Invitation")).statusCode, 200);
        assert.deepEqual(sentTo, [TEST_INVITATION_RECIPIENT]);
        mode = "real";
        assert.equal((await send("district", "real", "Invitation")).statusCode, 200);
        assert.deepEqual(sentTo, [TEST_INVITATION_RECIPIENT, "one@example.com", "two@example.com"]);
        mode = "test";
        assert.equal((await send("state", "test", "[TEST] Invitation")).statusCode, 200);
        assert.deepEqual(sentTo, [TEST_INVITATION_RECIPIENT, "one@example.com", "two@example.com", TEST_INVITATION_RECIPIENT]);
        mode = "real";
        assert.equal((await send("state", "real", "Invitation")).statusCode, 200);
        assert.deepEqual(sentTo, [TEST_INVITATION_RECIPIENT, "one@example.com", "two@example.com", TEST_INVITATION_RECIPIENT, "one@example.com", "two@example.com"]);
        recordFailure = true;
        recordCalls = 0;
        assert.equal((await send("state", "real", "Invitation retry")).statusCode, 500);
        assert.deepEqual(sentTo.slice(-2), ["one@example.com", "two@example.com"]);
        recordFailure = false;
        reservationListChanged = true;
        assert.equal((await send("state", "real", "Invitation")).statusCode, 409);
        reservationListChanged = false;
        pending = true;
        assert.equal((await send("state", "real", "Invitation")).statusCode, 409);
        assert.equal(sentTo.length, 8);
        pending = false;
        assert.equal((await send("state", "real", "Invitation")).statusCode, 200);
        assert.deepEqual(sentTo.slice(-2), ["one@example.com", "two@example.com"]);
        firstAddress = "new@example.com";
        assert.equal((await send("state", "real", "Invitation")).statusCode, 200);
        assert.deepEqual(sentTo.slice(-2), ["new@example.com", "two@example.com"]);
        reservationPending = true;
        assert.equal((await send("state", "real", "Invitation")).statusCode, 409);
        assert.equal(sentTo.length, 12);
        reservationPending = false;
        reservedAddress = "changed-again@example.com";
        assert.equal((await send("state", "real", "Invitation")).statusCode, 409);
        assert.equal(sentTo.length, 12);
        reservedAddress = null;
        mode = "test";
        assert.equal((await send("state", "real", "Invitation")).statusCode, 409);
        assert.equal(sentTo.length, 12);
    } finally {
        emailService.sendEmail = originalSendEmail;
    }
});
