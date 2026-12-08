import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatabasePool } from "../admin/admin.service.js";
import { confirmStateRegionShortlist, generateStateConclaveRanks, saveStateConclaveMarks } from "./conclave-result.service.js";

test("State Conclave marks, ranks, and Region selection use the State shortlist", async () => {
    const statements: Array<{ sql: string; values: readonly unknown[] }> = [];
    const client = {
        async query(sql: string, values: readonly unknown[] = []) {
            statements.push({ sql, values });
            if (sql.includes("SELECT application_number, state_conclave_score::text AS mark")) {
                return { rows: [{ application_number: "APP-1", mark: "40.00" }] };
            }
            if (sql.includes("COUNT(state_conclave_score)")) return { rows: [{ total: "1", scored: "1" }] };
            if (sql.includes("SELECT application_number, state_conclave_rank AS conclave_rank")) {
                return { rows: [{ application_number: "APP-1", conclave_rank: 1 }] };
            }
            return { rows: [] };
        },
        release() {},
    };
    const pool = {
        async connect() { return client; },
        async query(sql: string, values: readonly unknown[] = []) {
            statements.push({ sql, values });
            if (sql.includes("FROM public.states WHERE id")) return { rows: [{ district_name: "", state_name: "West Bengal" }] };
            return { rows: [{ application_number: "APP-1", applicant_name: "Applicant", phone: null, email: null,
                category: "JUNIOR", challenge_category: "Innovation", conclave_mark: "45.50", conclave_rank: 1,
                region_shortlisted_at: new Date() }] };
        },
    } as unknown as DatabasePool;

    const result = await saveStateConclaveMarks(pool, 3, [{ applicationNumber: "APP-1", mark: 45.5, expectedMark: 40 }]);
    assert.equal(result.stateName, "West Bengal");
    assert.equal(result.candidates[0]?.conclaveMark, 45.5);
    await generateStateConclaveRanks(pool, 3);
    await confirmStateRegionShortlist(pool, 3, 7, ["APP-1"]);

    assert.ok(statements.some(({ sql, values }) => sql.includes("SET state_conclave_score = submitted.mark") &&
        values[0] === 3 && values[1] === "state"));
    assert.ok(statements.some(({ sql }) => sql.includes("SET state_conclave_rank = NULL, region_shortlisted_at = NULL")));
    assert.ok(statements.some(({ sql }) => sql.includes("ORDER BY shortlisted.state_conclave_score DESC") &&
        sql.includes("SET state_conclave_rank = ranked.rank")));
    assert.ok(statements.some(({ sql, values }) => sql.includes("SET region_shortlisted_at = CASE") &&
        values[0] === 3 && values[1] === "state" && values[3] === 7));
    assert.ok(statements.every(({ sql }) => !sql.includes("SET district_conclave_score") && !sql.includes("SET district_conclave_rank")));
});
