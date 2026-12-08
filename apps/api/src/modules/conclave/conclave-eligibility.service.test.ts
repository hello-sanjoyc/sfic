import assert from "node:assert/strict";
import { test } from "node:test";
import type { AdminAccessContext } from "../admin/admin.model.js";
import type { DatabasePool } from "../admin/admin.service.js";
import { countEligibleForShortlisting } from "./conclave-eligibility.service.js";

test("shortlisting eligibility counts saved jury recommendations at the selected level and location", async () => {
    const queries: Array<{ sql: string; values: readonly unknown[] }> = [];
    const pool = {
        async query(sql: string, values: readonly unknown[]) {
            queries.push({ sql, values });
            return { rows: [{ count: "4" }] };
        },
    } as unknown as DatabasePool;
    const stateAdmin = { role: "ADMIN_STATE", scope: "State", stateId: 3, districtId: null } as AdminAccessContext;
    const districtAdmin = { role: "ADMIN_DISTRICT", scope: "District", stateId: 11, districtId: 210 } as AdminAccessContext;

    assert.equal(await countEligibleForShortlisting(pool, stateAdmin, "State", 3, null), 4);
    assert.equal(await countEligibleForShortlisting(pool, districtAdmin, "District", 11, 210), 4);
    assert.deepEqual(queries[0]?.values, ["State", 3, 3]);
    assert.deepEqual(queries[1]?.values, ["District", 11, 210, 11, 210]);
    for (const { sql } of queries) {
        assert.match(sql, /evaluation\.recommendation = 'Recommend'/);
        assert.match(sql, /evaluation\.status IN \('submitted', 'auto_submitted'\)/);
        assert.doesNotMatch(sql, /total_score/);
    }
});
