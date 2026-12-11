import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatabasePool } from "../admin/admin.service.js";
import { generateRegionConclaveRanks, getRegionConclaveResult, saveRegionConclaveMarks } from "./conclave-region-result.service.js";

test("Region results combine District and State selections into one rank list", async () => {
    const statements: string[] = [];
    const pool = {
        async query(sql: string) {
            statements.push(sql);
            if (sql.includes("REGION_CONCLAVE_FULLMARKS")) return { rows: [{ setting_value: "100" }] };
            return { rows: [{ application_number: "APP-1", applicant_name: "Applicant", district_name: "Bhagalpur", state_name: "Bihar", phone: null, email: null,
                challenge_category: "Innovation", conclave_mark: "75.50", conclave_rank: 1 }] };
        },
    } as unknown as DatabasePool;
    const result = await getRegionConclaveResult(pool);
    assert.equal(result.candidates.length, 1);
    assert.equal(result.fullMarks, 100);
    assert.equal(result.candidates[0]?.conclaveMark, 75.5);
    assert.equal(result.candidates[0]?.districtName, "Bhagalpur");
    assert.equal(result.candidates[0]?.stateName, "Bihar");
    const candidatesQuery = statements.find((sql) => sql.includes("DISTINCT ON (shortlisted.application_id)"));
    assert.ok(candidatesQuery?.includes("district.name_en AS district_name, state.name_en AS state_name"));
    assert.ok(candidatesQuery?.includes("shortlisted.region_shortlisted_at IS NOT NULL"));
    assert.ok(candidatesQuery?.includes("UPPER(TRIM(category.code)) = 'OPEN'"));
    assert.ok(candidatesQuery?.includes("IS_JUNIOR_ALLOWED_FOR_REGIONAL_CONCLAVE"));
    assert.ok(!candidatesQuery?.includes("PARTITION BY UPPER(TRIM(category.code))"));
});

test("Region mark changes clear ranks and rank generation uses one combined ordering", async () => {
    const statements: string[] = [];
    const client = {
        async query(sql: string) {
            statements.push(sql);
            if (sql.includes("REGION_CONCLAVE_FULLMARKS")) return { rows: [{ setting_value: "100" }] };
            if (sql.includes("AS mark FROM chosen")) return { rows: [{ application_number: "APP-1", mark: "40.00" }] };
            if (sql.includes("AS total") && sql.includes("AS scored")) return { rows: [{ total: "1", scored: "1" }] };
            return { rows: [] };
        },
        release() {},
    };
    const pool = {
        async connect() { return client; },
        async query(sql: string) {
            if (sql.includes("REGION_CONCLAVE_FULLMARKS")) return { rows: [{ setting_value: "100" }] };
            return { rows: [{ application_number: "APP-1", applicant_name: "Applicant", phone: null,
                email: null, challenge_category: null, conclave_mark: "75.50", conclave_rank: 1 }] };
        },
    } as unknown as DatabasePool;
    await saveRegionConclaveMarks(pool, [{ applicationNumber: "APP-1", mark: 75.5, expectedMark: 40 }]);
    await generateRegionConclaveRanks(pool);
    assert.ok(statements.some((sql) => sql.includes("SET regional_conclave_score = submitted.mark, regional_conclave_rank = NULL")));
    assert.ok(statements.some((sql) => sql.includes("RANK() OVER (ORDER BY regional_conclave_score DESC)")));
    assert.equal(statements.filter((sql) => sql === "COMMIT").length, 2);
});

test("Region marks above the configured full marks are rejected before writing", async () => {
    const statements: string[] = [];
    const client = {
        async query(sql: string) {
            statements.push(sql);
            if (sql.includes("REGION_CONCLAVE_FULLMARKS")) return { rows: [{ setting_value: "100" }] };
            return { rows: [] };
        },
        release() {},
    };
    const pool = { async connect() { return client; } } as unknown as DatabasePool;
    await assert.rejects(
        saveRegionConclaveMarks(pool, [{ applicationNumber: "APP-1", mark: 100.01, expectedMark: null }]),
        /between 0 and 100/,
    );
    assert.ok(statements.includes("ROLLBACK"));
    assert.ok(!statements.some((sql) => sql.includes("SET regional_conclave_score = submitted.mark")));
});
