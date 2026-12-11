import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatabasePool } from "../admin/admin.service.js";
import { confirmDistrictRegionShortlist, confirmDistrictStateShortlist, confirmStateRegionShortlist, generateDistrictConclaveRanks, generateStateConclaveRanks, saveStateConclaveMarks } from "./conclave-result.service.js";

test("Regional shortlists admit Open always and Junior only when enabled, from either Conclave", async () => {
    for (const scope of ["district", "state"] as const) {
        for (const category of ["OPEN", "JUNIOR"] as const) {
            for (const allowed of [false, true]) {
                const statements: string[] = [];
                const client = { async query(sql: string) {
                    statements.push(sql);
                    if (sql.includes("FROM public.app_settings")) {
                        return { rows: [{ setting_value: String(allowed) }] };
                    }
                    if (sql.includes("AS conclave_rank") && sql.includes("FOR UPDATE OF shortlisted")) {
                        return { rows: [{ application_number: "APP-1", category, conclave_rank: 1, region_shortlisted_at: null }] };
                    }
                    return { rows: [] };
                }, release() {} };
                const pool = { async connect() { return client; }, async query(sql: string) {
                    if (sql.includes("FROM public.app_settings")) return { rows: [{ setting_value: String(allowed) }] };
                    if (sql.includes("AS district_name")) return { rows: [{ district_name: "Example", state_name: "Bihar" }] };
                    return { rows: [] };
                } } as unknown as DatabasePool;
                const confirm = scope === "district" ? confirmDistrictRegionShortlist : confirmStateRegionShortlist;
                if (category === "JUNIOR" && !allowed) {
                    await assert.rejects(() => confirm(pool, 33, 7, ["APP-1"]), /Junior participants are not eligible/);
                    assert.ok(!statements.some((sql) => sql.includes("SET region_shortlisted_at = CASE")));
                } else {
                    await confirm(pool, 33, 7, ["APP-1"]);
                    assert.ok(statements.some((sql) => sql.includes("SET region_shortlisted_at = CASE")));
                }
            }
        }
    }
});

test("District rank generation qualifies the application number in its joined rank query", async () => {
    const statements: string[] = [];
    const client = { async query(sql: string) {
        statements.push(sql);
        if (sql.includes("COUNT(district_conclave_score)")) return { rows: [{ total: "2", scored: "2" }] };
        return { rows: [] };
    }, release() {} };
    const pool = { async connect() { return client; }, async query(sql: string) {
        if (sql.includes("FROM public.districts d")) return { rows: [{ district_name: "Bhagalpur", state_name: "Bihar" }] };
        return { rows: [] };
    } } as unknown as DatabasePool;

    await generateDistrictConclaveRanks(pool, 33);

    assert.ok(statements.some((sql) => sql.includes("SELECT shortlisted.application_number, RANK() OVER") &&
        sql.includes("JOIN public.participant_applications application")));
    assert.ok(statements.some((sql) => sql.includes("SET district_conclave_rank = ranked.rank")));
});

test("State Conclave marks, ranks, and Region selection use the State shortlist", async () => {
    const statements: Array<{ sql: string; values: readonly unknown[] }> = [];
    const client = {
        async query(sql: string, values: readonly unknown[] = []) {
            statements.push({ sql, values });
            if (sql.includes("SELECT application_number, state_conclave_score::text AS mark")) {
                return { rows: [{ application_number: "APP-1", mark: "40.00" }] };
            }
            if (sql.includes("COUNT(state_conclave_score)")) return { rows: [{ total: "1", scored: "1" }] };
            if (sql.includes("FROM public.app_settings")) return { rows: [{ setting_value: "true" }] };
            if (sql.includes("SELECT shortlisted.application_number, shortlisted.state_conclave_rank AS conclave_rank")) {
                return { rows: [{ application_number: "APP-1", category: "OPEN", conclave_rank: 1, region_shortlisted_at: null }] };
            }
            return { rows: [] };
        },
        release() {},
    };
    const pool = {
        async connect() { return client; },
        async query(sql: string, values: readonly unknown[] = []) {
            statements.push({ sql, values });
            if (sql.includes("FROM public.app_settings")) return { rows: [{ setting_value: "true" }] };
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

test("District result selection qualifies ranked candidates for State and clears stale Region ranks", async () => {
    const statements: string[] = [];
    const client = { async query(sql: string) {
        statements.push(sql);
        if (sql.includes("SELECT application_number, district_conclave_rank AS conclave_rank")) {
            return { rows: [
                { application_number: "APP-1", conclave_rank: 1, state_shortlisted_at: null },
                { application_number: "APP-2", conclave_rank: null, state_shortlisted_at: null },
            ] };
        }
        return { rows: [] };
    }, release() {} };
    const pool = { async connect() { return client; }, async query(sql: string) {
        if (sql.includes("FROM public.districts d")) return { rows: [{ district_name: "Example", state_name: "West Bengal" }] };
        return { rows: [] };
    } } as unknown as DatabasePool;
    await assert.rejects(() => confirmDistrictStateShortlist(pool, 210, 7, ["APP-2"]), /ranked District Conclave/);
    assert.equal(statements.some((sql) => sql.includes("SET state_shortlisted_at")), false);
    await confirmDistrictStateShortlist(pool, 210, 7, ["APP-1"]);
    assert.ok(statements.some((sql) => sql.includes("SET state_shortlisted_at = CASE")));
    assert.ok(statements.some((sql) => sql.includes("DELETE FROM public.conclave_shortlisted_candidates") && sql.includes("source_round = 'district'")));
    assert.ok(statements.some((sql) => sql.includes("SET regional_conclave_rank = NULL WHERE region_shortlisted_at IS NOT NULL")));
});
