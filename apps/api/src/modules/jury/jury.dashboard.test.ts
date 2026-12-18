import assert from "node:assert/strict";
import { test } from "node:test";
import type { FastifyReply, FastifyRequest } from "fastify";
import { juryDashboardController } from "./jury.dashboard.js";

async function dashboardQueries(scope: "State" | "District" | "Region") {
    const queries: string[] = [];
    const parameters: unknown[][] = [];
    const request = {
        jury: { sub: "7" },
        server: {
            hasDecorator: (name: string) => name === "pg",
            pg: { async query(sql: string, values: unknown[] = []) {
                queries.push(sql);
                parameters.push(values);
                if (sql.includes("FROM public.jury_profiles jp")) return { rows: [{
                    id: "7", scope, is_active: true, state_id: scope === "Region" ? null : "3", district_id: scope === "District" ? "11" : null,
                    state_name: scope === "Region" ? "Eastern Region" : "West Bengal", district_name: scope === "District" ? "Kolkata" : null,
                }] };
                if (sql.includes("FROM public.jury_profile_categories jpc")) return { rows: [{ id: "5", name: "Healthcare" }] };
                if (sql.includes("AS this_week")) return { rows: [{ total: "2", this_week: "1" }] };
                if (sql.includes("AS junior")) return { rows: [{ junior: "1", open: "1", single: "1", team: "1" }] };
                return { rows: [] };
            } },
        },
    } as unknown as FastifyRequest;
    let response: unknown;
    const reply = {
        code() { return this; },
        send(body: unknown) { response = body; return this; },
    } as unknown as FastifyReply;
    await juryDashboardController.getJuryDashboard(request, reply);
    return { parameters, queries, response };
}

test("State jury dashboard counts only its State Conclave roster", async () => {
    const { queries, response } = await dashboardQueries("State");
    const aggregates = queries.filter((sql) => sql.includes("public.participant_applications pa"));
    assert.equal(aggregates.length, 3);
    for (const sql of aggregates) {
        assert.match(sql, /shortlisted\.scope_type = 'state'/);
        assert.match(sql, /shortlisted\.application_id = pa\.id/);
    }
    assert.match(aggregates[0], /pa\.submitted_at >= date_trunc\('week', NOW\(\)\)/);
    assert.deepEqual((response as { data: { cards: Array<{ count: number }> } }).data.cards.map((card) => card.count), [2, 1, 1, 1, 1]);
    assert.ok(!Object.hasOwn((response as { data: object }).data, "districts"));
    assert.ok(!Object.hasOwn((response as { data: object }).data, "challengeCategories"));
});

test("District jury dashboard keeps its existing application scope", async () => {
    const { queries } = await dashboardQueries("District");
    const aggregates = queries.filter((sql) => sql.includes("public.participant_applications pa"));
    assert.equal(aggregates.length, 3);
    assert.ok(aggregates.every((sql) => !sql.includes("conclave_shortlisted_candidates")));
});

test("Region jury dashboard counts the eligible Region Conclave roster", async () => {
    const { parameters, queries, response } = await dashboardQueries("Region");
    const aggregates = queries.map((sql, index) => ({ sql, values: parameters[index] }))
        .filter(({ sql }) => sql.includes("public.participant_applications pa"));
    assert.equal(aggregates.length, 3);
    for (const { sql, values } of aggregates) {
        assert.match(sql, /shortlisted\.region_shortlisted_at IS NOT NULL/);
        assert.match(sql, /IS_JUNIOR_ALLOWED_FOR_REGIONAL_CONCLAVE/);
        assert.match(sql, /shortlisted\.scope_type = 'state'/);
        assert.match(sql, /shortlisted\.scope_type = 'district'/);
        assert.match(sql, /pa\.challenge_category_id = ANY\(\$1::bigint\[\]\)/);
        assert.ok(!sql.includes("pa.status = 'submitted'"));
        assert.deepEqual(values, [[5], ["west bengal", "bihar", "jharkhand"]]);
    }
    const cards = (response as { data: { cards: Array<{ detail: string; label: string }> } }).data.cards;
    assert.equal(cards[0]?.label, "Region Conclave Participants");
    assert.equal(cards[0]?.detail, "Selected for the Region Conclave");
});
