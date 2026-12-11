import assert from "node:assert/strict";
import { test } from "node:test";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { DatabasePool } from "../admin/admin.service.js";
import { conclaveController } from "./conclave.controller.js";
import { getStateRankCards } from "./conclave.service.js";
import { getConclaveStages, requireConclaveStages } from "./conclave-stage.js";

test("State and District flags independently select all three supported paths", async () => {
    for (const [districtEnabled, stateEnabled, path] of [
        [true, true, "District,State,Region"],
        [true, false, "District,Region"],
        [false, true, "State,Region"],
    ] as const) {
        const pg = { async query() { return { rows: [{ district_enabled: districtEnabled, state_enabled: stateEnabled }] }; } } as unknown as DatabasePool;
        const stages = requireConclaveStages(await getConclaveStages(pg, 11));
        assert.equal([stages.districtEnabled && "District", stages.stateEnabled && "State", "Region"].filter(Boolean).join(","), path);
    }
    const pg = { async query() { return { rows: [{ district_enabled: false, state_enabled: false }] }; } } as unknown as DatabasePool;
    assert.throws(() => requireConclaveStages({ districtEnabled: false, stateEnabled: false }), /Enable either the District Conclave or State Conclave/);
    assert.deepEqual(await getConclaveStages(pg, 11), { districtEnabled: false, stateEnabled: false });
});

test("State rank cards use confirmed District qualifiers when both Conclaves are enabled", async () => {
    const sql: string[] = [];
    const values: unknown[][] = [];
    const pg = { async query(query: string, parameters: unknown[] = []) {
        sql.push(query);
        values.push(parameters);
        if (query.includes("AS district_enabled")) return { rows: [{ district_enabled: true, state_enabled: true }] };
        if (query.includes("SELECT settings.district_id::text AS district_id")) return { rows: [{ district_id: "33" }] };
        if (query.includes("COUNT(c.id)::text")) return { rows: [{ state_name: "West Bengal", total: "2", completed: "2" }] };
        return { rows: [{ application_number: "APP-1", applicant_name: "One", district_name: "Bhagalpur", email: "one@example.com", phone: "123",
            category: "JUNIOR", challenge_category: null, category_rank: "1", total_score: 42 }] };
    } } as unknown as DatabasePool;
    const cards = await getStateRankCards(pg, 11);
    assert.equal(cards.sourceRound, "district");
    assert.equal(cards.ready, true);
    assert.equal(cards.cards[0]?.applicationNumber, "APP-1");
    assert.equal(cards.cards[0]?.districtName, "Bhagalpur");
    assert.ok(sql.some((query) => query.includes("d.name_en AS district_name") && query.includes("JOIN public.districts d")));
    assert.ok(sql.some((query) => query.includes("c.state_shortlisted_at IS NOT NULL") && query.includes("c.district_conclave_rank IS NOT NULL")));
    assert.ok(sql.some((query, index) => query.includes("c.district_id = ANY($2::bigint[])") &&
        Array.isArray(values[index]?.[1]) && (values[index]?.[1] as number[]).includes(33)));
    assert.ok(sql.every((query) => !query.includes("e.level = 'State'")));
});

test("State rank cards open after one District Conclave finishes", async () => {
    for (const [districtIds, expectedReady] of [[[], false], [[33], true], [[33, 34], true]] as const) {
        const pg = { async query(query: string) {
            if (query.includes("AS district_enabled")) return { rows: [{ district_enabled: true, state_enabled: true }] };
            if (query.includes("SELECT settings.district_id::text AS district_id")) return { rows: districtIds.map((id) => ({ district_id: String(id) })) };
            if (query.includes("COUNT(c.id)::text")) return { rows: [{ state_name: "West Bengal", total: "1", completed: "1" }] };
            return { rows: [{ application_number: "APP-1", applicant_name: "One", email: "one@example.com", phone: "123",
                category: "JUNIOR", challenge_category: null, category_rank: "1", total_score: 42 }] };
        } } as unknown as DatabasePool;
        const result = await getStateRankCards(pg, 11);
        assert.equal(result.ready, expectedReady);
        assert.equal(result.cards.length, expectedReady ? 1 : 0);
        assert.match(result.blockReason ?? "", expectedReady ? /^$/ : /District Conclave is not completed/);
    }
});

test("District cannot send candidates to Region while State is enabled, or progress with both flags disabled", async () => {
    for (const [districtEnabled, stateEnabled, expected] of [
        [true, true, "next round is the State Conclave"],
        [false, false, "Enable either the District Conclave or State Conclave"],
    ] as const) {
        let response: unknown = null;
        const request = { params: { districtId: "210" }, adminAccess: { role: "SUPERADMIN" },
            server: { pg: { async query(query: string) {
                if (query.includes("FROM public.districts d JOIN public.states s")) return { rows: [{ state_id: "11", state_name: "West Bengal" }] };
                if (query.includes("SELECT state_id::text FROM public.districts")) return { rows: [{ state_id: "11" }] };
                if (query.includes("AS district_enabled")) return { rows: [{ district_enabled: districtEnabled, state_enabled: stateEnabled }] };
                return { rows: [] };
            } } },
        } as unknown as FastifyRequest;
        const reply = { code() { return this; }, send(body: unknown) { response = body; return this; } } as unknown as FastifyReply;
        await conclaveController.confirmDistrictRegionSelection(request, reply);
        const body = response as { statusCode: number; message: string } | null;
        assert.equal(body?.statusCode, 409);
        assert.match(body?.message ?? "", new RegExp(expected));
    }
});

test("District results identify State or Region as the next round for both supported District paths", async () => {
    for (const stateEnabled of [true, false]) {
        let response: unknown = null;
        const request = { params: { districtId: "210" }, adminAccess: { role: "SUPERADMIN" },
            server: { pg: { async query(query: string) {
                if (query.includes("FROM public.districts d JOIN public.states s")) {
                    return { rows: [{ state_id: "11", district_name: "Example", state_name: "West Bengal" }] };
                }
                if (query.includes("SELECT state_id::text FROM public.districts")) return { rows: [{ state_id: "11" }] };
                if (query.includes("AS district_enabled")) return { rows: [{ district_enabled: true, state_enabled: stateEnabled }] };
                return { rows: [] };
            } } },
        } as unknown as FastifyRequest;
        const reply = { code() { return this; }, send(body: unknown) { response = body; return this; } } as unknown as FastifyReply;
        await conclaveController.getDistrictResult(request, reply);
        const body = response as { statusCode: number; data: { nextRound: string } } | null;
        assert.equal(body?.statusCode, 200);
        assert.equal(body?.data.nextRound, stateEnabled ? "state" : "region");
    }
});

test("State endpoints accept a State Conclave after District and reject disabled State Conclaves", async () => {
    for (const [districtEnabled, stateEnabled, expectedStatus] of [
        [true, true, 200], [false, true, 200], [true, false, 409], [false, false, 409],
    ] as const) {
        let response: unknown = null;
        const request = { params: { stateId: "11" }, adminAccess: { role: "SUPERADMIN" },
            server: { pg: { async query(query: string) {
                if (query.includes("SELECT s.name_en AS name")) return { rows: [{ name: "West Bengal" }] };
                if (query.includes("AS district_enabled")) return { rows: [{ district_enabled: districtEnabled, state_enabled: stateEnabled }] };
                return { rows: [] };
            } } },
        } as unknown as FastifyRequest;
        const reply = { code() { return this; }, send(body: unknown) { response = body; return this; } } as unknown as FastifyReply;
        await conclaveController.getState(request, reply);
        assert.equal((response as { statusCode: number } | null)?.statusCode, expectedStatus);
        if (!districtEnabled && !stateEnabled) assert.match((response as { message: string }).message, /Enable either/);
    }
});

test("State result evaluation is blocked until a District Conclave is complete", async () => {
    for (const [districtEnabled, districtIds, expectedStatus] of [
        [true, [], 409], [true, [33], 200], [false, [], 200],
    ] as const) {
        let response: unknown = null;
        const request = { params: { stateId: "11" }, adminAccess: { role: "SUPERADMIN" },
            server: { pg: { async query(query: string) {
                if (query.includes("SELECT s.name_en AS name")) return { rows: [{ name: "West Bengal" }] };
                if (query.includes("AS district_enabled")) return { rows: [{ district_enabled: districtEnabled, state_enabled: true }] };
                if (query.includes("SELECT settings.district_id::text AS district_id")) return { rows: districtIds.map((id) => ({ district_id: String(id) })) };
                return { rows: [] };
            } } },
        } as unknown as FastifyRequest;
        const reply = { code() { return this; }, send(body: unknown) { response = body; return this; } } as unknown as FastifyReply;
        await conclaveController.getStateResult(request, reply);
        assert.equal((response as { statusCode: number } | null)?.statusCode, expectedStatus);
        if (expectedStatus === 409) assert.match((response as { message: string }).message, /District Conclave is not completed/);
    }
});
