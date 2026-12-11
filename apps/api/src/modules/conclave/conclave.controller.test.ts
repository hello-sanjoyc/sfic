import assert from "node:assert/strict";
import { test } from "node:test";
import type { FastifyReply, FastifyRequest } from "fastify";
import { conclaveController, parseInput, parseRegionInput, parseShortlistNumbers } from "./conclave.controller.js";

const configuration = {
    conclaveDate: "2026-12-18",
    capacity: 20,
    venue: "Convention centre",
    reportingTime: "09:00",
    contactPerson: "Coordinator",
    contactNumber: "1234567890",
};

test("Conclave deadlines must be at least three calendar days before the event", () => {
    assert.ok(parseInput({ ...configuration, juryEvaluationDeadline: "2026-12-15T23:59" }));
    assert.ok(parseInput({ ...configuration, juryEvaluationDeadline: "2026-12-14T18:00" }));
    assert.equal(parseInput({ ...configuration, juryEvaluationDeadline: "2026-12-16T00:00" }), null);
    assert.equal(parseInput({ ...configuration, juryEvaluationDeadline: "2026-12-18T00:00" }), null);
});

test("Region Conclave settings require no jury evaluation deadline", () => {
    assert.ok(parseRegionInput(configuration));
    assert.ok(parseRegionInput({ ...configuration, capacity: 100 }));
    assert.ok(parseRegionInput({ ...configuration, capacity: 32768 }));
    assert.ok(parseRegionInput({ ...configuration, capacity: 1000000 }));
    assert.equal(parseRegionInput({ ...configuration, capacity: 0 }), null);
    assert.equal(parseRegionInput({ ...configuration, capacity: Number.MAX_SAFE_INTEGER + 1 }), null);
    assert.equal(parseRegionInput({ ...configuration, contactNumber: "123" }), null);
});

test("District and State Conclave settings accept capacities above 40", () => {
    const input = { ...configuration, juryEvaluationDeadline: "2026-12-15T23:59" };
    assert.ok(parseInput({ ...input, capacity: 1000000 }));
    assert.equal(parseInput({ ...input, capacity: 0 }), null);
});

test("Conclave shortlists can contain more than 40 unique applications", () => {
    const applicationNumbers = Array.from({ length: 50 }, (_, index) => `APP-${index + 1}`);
    assert.deepEqual(parseShortlistNumbers({ applicationNumbers }), applicationNumbers);
});

test("District Conclave eligible states follow the admin's state access", async () => {
    for (const [role, stateId, expectedStateId] of [
        ["SUPERADMIN", null, null],
        ["ADMIN_REGION", null, null],
        ["REGION_ADMIN", null, null],
        ["ADMIN_STATE", 3, 3],
        ["STATE_ADMIN", 3, 3],
        ["ADMIN_DISTRICT", 3, 3],
        ["DISTRICT_ADMIN", 3, 3],
    ] as const) {
        const queries: Array<{ sql: string; values: readonly unknown[] }> = [];
        let response: unknown = null;
        const request = {
            adminAccess: { role, stateId },
            server: { pg: { async query(sql: string, values: readonly unknown[]) {
                queries.push({ sql, values });
                if (sql.includes("LEFT JOIN public.app_settings district")) return { rows: [] };
                return { rows: [{ id: "3", name: "West Bengal" }] };
            } } },
        } as unknown as FastifyRequest;
        const reply = {
            code() { return this; },
            send(body: unknown) { response = body; return this; },
        } as unknown as FastifyReply;
        await conclaveController.getEligibleDistrictConclaveStates(request, reply);
        assert.deepEqual(queries.map((query) => query.values), [[expectedStateId], [expectedStateId]]);
        assert.match(queries[0].sql, /JURY_DISTRICT_EVALUATION_/);
        assert.match(queries[0].sql, /setting_value\)\) = 'true'/);
        const body = response as { statusCode: number; data: { states: Array<{ id: number; name: string }> } } | null;
        assert.ok(body);
        assert.equal(body.statusCode, 200);
        assert.deepEqual(body.data.states, [{ id: 3, name: "West Bengal" }]);
    }
});

test("State Conclave lists states with its own flag enabled and limits State Admins", async () => {
    for (const [role, stateId, expectedStateId] of [
        ["SUPERADMIN", null, null],
        ["ADMIN_REGION", null, null],
        ["REGION_ADMIN", null, null],
        ["ADMIN_STATE", 3, 3],
        ["STATE_ADMIN", 3, 3],
    ] as const) {
        let queryValues: readonly unknown[] = [];
        let querySql = "";
        let response: unknown = null;
        const request = {
            adminAccess: { role, stateId },
            server: { pg: { async query(sql: string, values: readonly unknown[]) {
                querySql = sql;
                queryValues = values;
                return { rows: [{ id: "3", name: "Jharkhand" }] };
            } } },
        } as unknown as FastifyRequest;
        const reply = {
            code() { return this; },
            send(body: unknown) { response = body; return this; },
        } as unknown as FastifyReply;
        await conclaveController.getEligibleStateConclaves(request, reply);
        assert.deepEqual(queryValues, [expectedStateId]);
        assert.match(querySql, /JURY_STATE_EVALUATION_/);
        assert.match(querySql, /setting_value\)\) = 'true'/);
        const body = response as { statusCode: number; data: { states: Array<{ id: number; name: string }> } } | null;
        assert.ok(body);
        assert.equal(body.statusCode, 200);
        assert.deepEqual(body.data.states, [{ id: 3, name: "Jharkhand" }]);
    }
});
