import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatabasePool } from "../admin/admin.service.js";
import { getConclaveInvitationMode, getConclaveInvitationStatus, getPendingConclaveApplications } from "./conclave-invitation.service.js";
import { createConclaveInvitationEmail, createTestInvitationEmail, TEST_INVITATION_RECIPIENT } from "./conclave-test-invitation.js";

test("Conclave invitation mode is real only for an active true setting", async () => {
    let value: string | null = null;
    const pg = { async query(sql: string) {
        assert.match(sql, /is_active = TRUE/);
        return { rows: value === null ? [] : [{ setting_value: value }] };
    } } as unknown as DatabasePool;
    assert.equal(await getConclaveInvitationMode(pg), "test");
    value = "false";
    assert.equal(await getConclaveInvitationMode(pg), "test");
    value = " TRUE ";
    assert.equal(await getConclaveInvitationMode(pg), "real");
});

test("test invitations target only the test mailbox; real invitation email targets its participant", () => {
    const input = { subject: "Conclave invitation", message: "Please attend.", scope: "State" as const };
    assert.equal(createTestInvitationEmail(input).to, TEST_INVITATION_RECIPIENT);
    const participant = createConclaveInvitationEmail({ ...input, to: "participant@example.com" });
    assert.equal(participant.to, "participant@example.com");
    assert.equal(participant.subject, input.subject);
});

test("real invitation status reflects the latest send and current addresses", async () => {
    let currentAddress = "old@example.com";
    const pg = { async query(sql: string, values: readonly unknown[]) {
        if (sql.includes("ORDER BY sent_at DESC")) return { rows: [{ id: "14", delivery_mode: "real", test_recipient: null,
            subject: "Invitation", message_body: "Attend", sent_at: new Date("2026-12-07T00:00:00Z") }] };
        if (sql.includes("AS delivered")) {
            assert.deepEqual(values, [3, "14", "state"]);
            assert.match(sql, /selected\.send_id = \$2::bigint/);
            assert.match(sql, /LOWER\(BTRIM\(selected\.recipient_email\)\) = LOWER\(BTRIM\(participant\.email\)\)/);
            return { rows: [{ application_number: "APP-1", delivered: currentAddress === "old@example.com" },
                { application_number: "APP-2", delivered: false }] };
        }
        if (sql.includes("SELECT DISTINCT")) return { rows: [] };
        throw new Error("Unexpected query");
    } } as unknown as DatabasePool;
    const status = await getConclaveInvitationStatus(pg, "state", 3);
    assert.equal(status?.deliveryMode, "real");
    assert.equal(status?.deliveredCount, 1);
    assert.equal(status?.notDeliveredCount, 1);
    currentAddress = "new@example.com";
    const currentRecipients = [{ applicationNumber: "APP-1", email: currentAddress }, { applicationNumber: "APP-2", email: "two@example.com" }];
    assert.equal((await getConclaveInvitationStatus(pg, "state", 3))?.deliveredCount, 0);
    assert.equal((await getPendingConclaveApplications(pg, "state", 3, currentRecipients)).size, 0);
});
