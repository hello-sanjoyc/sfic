import assert from "node:assert/strict";
import { test } from "node:test";
import type { FastifyReply, FastifyRequest } from "fastify";
import { emailService } from "../email/email.service.js";
import { conclaveController } from "./conclave.controller.js";
import { TEST_INVITATION_RECIPIENT } from "./conclave-test-invitation.js";

test("the invitation setting routes District and State sends only to the test address or selected participants", async () => {
    const originalSendEmail = emailService.sendEmail;
    let mode: "test" | "real" = "test";
    let alreadySentAll = false;
    const sentTo: string[] = [];
    emailService.sendEmail = async (email) => { sentTo.push(email.to); return { delivered: true }; };
    const client = {
        async query(sql: string) {
            if (sql.includes("RETURNING id::text")) return { rows: [{ id: "19" }] };
            return { rows: [] };
        },
        release() {},
    };
    const pg = {
        async connect() { return client; },
        async query(sql: string) {
            if (sql.includes("FROM public.districts d JOIN public.states s")) {
                return { rows: [{ state_id: "11", state_name: "West Bengal" }] };
            }
            if (sql.includes("SELECT s.name_en AS name, flag.setting_value AS district_evaluation")) {
                return { rows: [{ name: "Jharkhand", district_evaluation: "false" }] };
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
                    { application_number: "APP-1", applicant_name: "One", email: "one@example.com", phone: "1234567890", category: "JUNIOR", challenge_category: null, category_rank: "1", total_score: 75 },
                    { application_number: "APP-2", applicant_name: "Two", email: "two@example.com", phone: "1234567890", category: "OPEN", challenge_category: null, category_rank: "1", total_score: 70 },
                ] };
            }
            if (sql.includes("SELECT DISTINCT selected.application_number")) return { rows: alreadySentAll
                ? [{ application_number: "APP-1" }, { application_number: "APP-2" }] : [] };
            if (sql.includes("SELECT latest.test_recipient")) {
                return { rows: [{ application_numbers: ["APP-1", "APP-2"], recipient: TEST_INVITATION_RECIPIENT, sent_at: new Date() }] };
            }
            if (sql.includes("SELECT id::text, delivery_mode")) {
                return { rows: [{ id: "19", delivery_mode: mode, test_recipient: mode === "test" ? TEST_INVITATION_RECIPIENT : null,
                    subject: mode === "test" ? "[TEST] Invitation" : "Invitation", message_body: "Attend", sent_at: new Date() }] };
            }
            if (sql.includes("BOOL_OR") || sql.includes("FALSE AS delivered")) {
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
        alreadySentAll = true;
        assert.equal((await send("state", "real", "Invitation")).statusCode, 409);
        mode = "test";
        assert.equal((await send("state", "real", "Invitation")).statusCode, 409);
        assert.equal(sentTo.length, 6);
    } finally {
        emailService.sendEmail = originalSendEmail;
    }
});
