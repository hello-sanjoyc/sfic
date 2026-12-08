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
    assert.ok(statements.some(({ sql, values }) => sql.includes("SET state_conclave_rank = NULL") &&
        sql.includes("region_shortlisted_at = NULL") && values[0] === 3 && values[1] === "state"));
    assert.ok(statements.every(({ sql }) => !sql.includes("SET district_conclave_rank = NULL")));
});
