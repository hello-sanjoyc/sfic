import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatabasePool } from "../admin/admin.service.js";
import { confirmConclaveShortlist } from "./conclave-shortlist.service.js";

test("changing a State shortlist clears its Conclave ranks and Region selection", async () => {
    const statements: Array<{ sql: string; values: readonly unknown[] }> = [];
    const client = {
        async query(sql: string, values: readonly unknown[] = []) {
            statements.push({ sql, values });
            if (sql.includes("SELECT application_number FROM public.conclave_shortlisted_candidates")) {
                return { rows: [{ application_number: "OLD-1" }] };
            }
            if (sql.includes("RETURNING id::text")) return { rows: [{ id: "1" }] };
            return { rows: [] };
        },
        release() {},
    };
    const pool = {
        async connect() { return client; },
        async query() { return { rows: [{ application_numbers: ["NEW-1"], confirmed_at: new Date() }] }; },
    } as unknown as DatabasePool;

    const saved = await confirmConclaveShortlist(pool, "state", 3, 7, [{ applicationNumber: "NEW-1", score: 75 }]);
    assert.deepEqual(saved.applicationNumbers, ["NEW-1"]);
    assert.ok(statements.some(({ sql, values }) => sql.includes("state_conclave_rank = NULL") &&
        sql.includes("region_shortlisted_at = NULL") && values[0] === 3 && values[1] === "state"));
    assert.ok(statements.every(({ sql }) => !sql.includes("SET district_conclave_rank = NULL")));
});

test("applicants can be added to an invited State shortlist before Conclave results begin", async () => {
    const statements: string[] = [];
    const client = {
        async query(sql: string) {
            statements.push(sql);
            if (sql.includes("SELECT application_number FROM public.conclave_shortlisted_candidates")) {
                return { rows: [{ application_number: "APP-1" }] };
            }
            if (sql.includes("AS removed_invited")) {
                return { rows: [{ removed_invited: false, any_invited: true, downstream_invited: false }] };
            }
            if (sql.includes("AS exists")) return { rows: [{ exists: false }] };
            if (sql.includes("RETURNING id::text")) return { rows: [{ id: "1" }, { id: "2" }] };
            return { rows: [] };
        },
        release() {},
    };
    const pool = {
        async connect() { return client; },
        async query() { return { rows: [{ application_numbers: ["APP-1", "APP-2"], confirmed_at: new Date() }] }; },
    } as unknown as DatabasePool;
    const result = await confirmConclaveShortlist(pool, "state", 3, 7,
        [{ applicationNumber: "APP-1", score: 75 }, { applicationNumber: "APP-2", score: 70 }]);
    assert.deepEqual(result.applicationNumbers, ["APP-1", "APP-2"]);
    assert.ok(statements.includes("COMMIT"));
    assert.ok(statements.every((sql) => !sql.includes("DELETE FROM public.conclave_invitation_sends")));
});

test("an applicant who received an invitation cannot silently be removed from a shortlist", async () => {
    const statements: string[] = [];
    const client = {
        async query(sql: string) {
            statements.push(sql);
            if (sql.includes("SELECT application_number FROM public.conclave_shortlisted_candidates")) {
                return { rows: [{ application_number: "APP-1" }, { application_number: "APP-2" }] };
            }
            if (sql.includes("AS removed_invited")) {
                return { rows: [{ removed_invited: true, any_invited: true, downstream_invited: false }] };
            }
            return { rows: [] };
        },
        release() {},
    };
    const pool = { async connect() { return client; } } as unknown as DatabasePool;
    await assert.rejects(() => confirmConclaveShortlist(pool, "state", 3, 7,
        [{ applicationNumber: "APP-1", score: 75 }]), /cannot be removed/);
    assert.ok(statements.includes("ROLLBACK"));
    assert.ok(statements.every((sql) => !sql.includes("DELETE FROM public.conclave_shortlisted_candidates")));
});
