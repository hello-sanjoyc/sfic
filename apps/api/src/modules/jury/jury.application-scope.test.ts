import assert from "node:assert/strict";
import { test } from "node:test";
import type { FastifyReply, FastifyRequest } from "fastify";
import { juryApplicationsController, maskPersonName } from "./jury.applications.js";
import { juryEvaluationController } from "./jury.evaluation.js";

function juryRequest(scope: "State" | "District" | "Region", applicationFound = false) {
    const queries: Array<{ sql: string; values?: unknown[] }> = [];
    let response: unknown;
    const request = {
        jury: { sub: "7" },
        params: { applicationId: "88" },
        query: {},
        server: {
            hasDecorator: (name: string) => name === "pg",
            pg: { async query(sql: string, values?: unknown[]) {
                queries.push({ sql, values });
                if (sql.includes("FROM public.jury_profiles jp")) return { rows: [{
                    id: "7", scope, is_active: true, state_id: scope === "Region" ? null : "3", district_id: scope === "District" ? "11" : null,
                    state_name: scope === "Region" ? "Eastern Region" : "West Bengal", district_name: scope === "District" ? "Kolkata" : null,
                }] };
                if (sql.includes("FROM public.jury_profile_categories jpc")) return { rows: [{ id: "5", name: "Healthcare" }] };
                if (sql.includes("SELECT COUNT(*)::text AS count")) return { rows: [{ count: "0" }] };
                if (scope === "State" && sql.includes("SELECT e.application_id::text")) return { rows: [{ application_id: "88", application_number: "APP-88" }] };
                if (applicationFound && sql.includes("AS application") && sql.includes("WHERE")) return { rows: [{ application: {
                    id: 88, applicationNumber: "APP-88", profile: {},
                    participant: { fullName: "Alice Example" },
                    teamMembers: [
                        { id: 1, fullName: "Alice Example", isApplicant: true },
                        { id: 2, fullName: "Bob-Singh", isApplicant: false },
                    ],
                } }] };
                return { rows: [] };
            } },
        },
    } as unknown as FastifyRequest;
    const reply = {
        code() { return this; },
        header() { return this; },
        send(body: unknown) { response = body; return this; },
    } as unknown as FastifyReply;
    return { queries, request, reply, response: () => response };
}

test("State jury list uses the shortlist while an existing evaluation remains reachable", async () => {
    const { queries, request, reply, response } = juryRequest("State");
    await juryApplicationsController.getJuryApplications(request as Parameters<typeof juryApplicationsController.getJuryApplications>[0], reply);
    const listQueries = queries.filter(({ sql }) => sql.includes("SELECT COUNT(*)::text AS count") || sql.includes("SELECT pa.id::text"));
    assert.equal(listQueries.length, 2);
    for (const { sql } of listQueries) {
        assert.match(sql, /shortlisted\.scope_type = 'state'/);
        assert.match(sql, /shortlisted\.application_id = pa\.id/);
    }
    assert.equal((response() as { data: { pagination: { total: number } } }).data.pagination.total, 0);
    assert.equal((response() as { data: { juryScope: string } }).data.juryScope, "State");
    assert.deepEqual((response() as { data: { currentEvaluation: unknown } }).data.currentEvaluation,
        { applicationId: 88, applicationNumber: "APP-88" });
});

test("State jury direct detail and evaluation access use the same shortlist", async () => {
    const { queries, request, reply, response } = juryRequest("State");
    await juryApplicationsController.getJuryApplication(request as Parameters<typeof juryApplicationsController.getJuryApplication>[0], reply);
    const detail = queries.find(({ sql }) => sql.includes("AS application") && sql.includes("WHERE"));
    assert.ok(detail);
    assert.match(detail.sql, /shortlisted\.scope_type = 'state'/);
    assert.match(detail.sql, /current_evaluation\.jury_profile_id = \$5/);
    assert.deepEqual(detail.values, [3, null, [5], 88, 7]);
    assert.equal((response() as { statusCode: number }).statusCode, 404);

    queries.length = 0;
    await juryEvaluationController.startEvaluation(request as Parameters<typeof juryEvaluationController.startEvaluation>[0], reply);
    const evaluation = queries.find(({ sql }) => sql.includes("SELECT 1 FROM public.participant_applications pa"));
    assert.ok(evaluation);
    assert.match(evaluation.sql, /shortlisted\.scope_type = 'state'/);
    assert.match(evaluation.sql, /current_evaluation\.jury_profile_id = \$5/);
    assert.deepEqual(evaluation.values, [3, null, [5], 88, 7]);
    assert.equal((response() as { statusCode: number }).statusCode, 404);
});

test("District jury list retains district and category scope", async () => {
    const { queries, request, reply, response } = juryRequest("District");
    await juryApplicationsController.getJuryApplications(request as Parameters<typeof juryApplicationsController.getJuryApplications>[0], reply);
    const list = queries.find(({ sql }) => sql.includes("SELECT COUNT(*)::text AS count"));
    assert.ok(list);
    assert.match(list.sql, /pa\.district_id = \$2/);
    assert.ok(!list.sql.includes("conclave_shortlisted_candidates"));
    assert.equal((response() as { data: { juryScope: string } }).data.juryScope, "District");
});

test("Region jury list and details use the eligible Region Conclave shortlist", async () => {
    const { queries, request, reply, response } = juryRequest("Region", true);
    await juryApplicationsController.getJuryApplications(request as Parameters<typeof juryApplicationsController.getJuryApplications>[0], reply);
    const listQueries = queries.filter(({ sql }) => sql.includes("SELECT COUNT(*)::text AS count") || sql.includes("SELECT pa.id::text"));
    assert.equal(listQueries.length, 2);
    for (const { sql, values } of listQueries) {
        assert.match(sql, /shortlisted\.region_shortlisted_at IS NOT NULL/);
        assert.match(sql, /IS_JUNIOR_ALLOWED_FOR_REGIONAL_CONCLAVE/);
        assert.match(sql, /pa\.challenge_category_id = ANY\(\$2::bigint\[\]\)/);
        assert.ok(!sql.includes("pa.state_id = $1"));
        assert.deepEqual(values?.slice(0, 3), [["west bengal", "bihar", "jharkhand"], [5], "Region"]);
    }
    assert.equal((response() as { data: { juryScope: string } }).data.juryScope, "Region");

    queries.length = 0;
    await juryApplicationsController.getJuryApplication(request as Parameters<typeof juryApplicationsController.getJuryApplication>[0], reply);
    const detail = queries.find(({ sql }) => sql.includes("AS application") && sql.includes("WHERE"));
    assert.ok(detail);
    assert.match(detail.sql, /shortlisted\.region_shortlisted_at IS NOT NULL/);
    assert.match(detail.sql, /pa\.id = \$3/);
    assert.deepEqual(detail.values, [["west bengal", "bihar", "jharkhand"], [5], 88]);
    assert.equal((response() as { data: { application: { applicationNumber: string }; juryScope: string } }).data.application.applicationNumber, "APP-88");
    assert.equal((response() as { data: { juryScope: string } }).data.juryScope, "Region");
});

test("jury detail and PDF mask applicant and team member names", async () => {
    const { request, reply, response } = juryRequest("Region", true);
    await juryApplicationsController.getJuryApplication(request as Parameters<typeof juryApplicationsController.getJuryApplication>[0], reply);
    const application = (response() as { data: { application: {
        participant: { fullName: string };
        teamMembers: Array<{ fullName: string }>;
    } } }).data.application;
    assert.equal(application.participant.fullName, "A**** E******");
    assert.deepEqual(application.teamMembers.map((member) => member.fullName), ["A**** E******", "B**-S****"]);

    await juryApplicationsController.downloadJuryApplicationPdf(request as Parameters<typeof juryApplicationsController.downloadJuryApplicationPdf>[0], reply);
    const pdf = response();
    assert.ok(Buffer.isBuffer(pdf));
    const text = pdf.toString("latin1");
    assert.ok(!text.includes("Alice Example"));
    assert.ok(!text.includes("Bob-Singh"));
    assert.match(text, /A\*\*\*\* E\*\*\*\*\*\*/);
});

test("person name masking preserves initials and separators", () => {
    assert.equal(maskPersonName("Alice Example"), "A**** E******");
    assert.equal(maskPersonName("Bob-Singh"), "B**-S****");
    assert.equal(maskPersonName(null), null);
});
