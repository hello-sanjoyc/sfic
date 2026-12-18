import assert from "node:assert/strict";
import { test } from "node:test";
import type { FastifyReply, FastifyRequest } from "fastify";
import { juryController } from "./jury.controller.js";

type Scope = "Region" | "State" | "District";

function updateRequest(input: {
    body: Record<string, unknown>;
    inProgress?: boolean;
    role?: string;
    scope: Scope;
}) {
    const profile = {
        id: "7",
        full_name: "Jury Member",
        email: "jury@example.org",
        mobile: "9876543210",
        scope: input.scope,
        state_id: input.scope === "Region" ? null : "3",
        district_id: input.scope === "District" ? "11" : null,
        is_active: true,
        invitation_accepted: true,
    };
    const updates: Array<{ sql: string; values: unknown[] }> = [];
    let response: { data?: { jury: { scope: Scope; state_id: string | null; district_id: string | null } }; message: string; statusCode: number } | undefined;
    const request = {
        adminAccess: { role: input.role ?? "SUPERADMIN", stateId: 3, districtId: 11, userId: 1 },
        body: input.body,
        method: "PATCH",
        params: { id: "7" },
        url: "/jury/admin/profiles/7",
        server: {
            hasDecorator: (name: string) => name === "pg",
            pg: { async query(sql: string, values: unknown[] = []) {
                if (sql.includes("FROM jury_profiles jp")) return { rows: [{ ...profile, categories: ["Healthcare"] }] };
                if (sql.includes("SELECT EXISTS(SELECT 1 FROM states")) return { rows: [{ valid: true }] };
                if (sql.includes("SELECT EXISTS(SELECT 1 FROM jury_evaluations")) return { rows: [{ exists: input.inProgress ?? false }] };
                if (sql.includes("FROM app_settings WHERE setting_key")) return { rows: [{ setting_value: "4" }] };
                if (sql.includes("FROM challenge_categories WHERE id=ANY")) return { rows: [{ count: String((values[0] as number[]).length) }] };
                if (sql.includes("FROM jury_profile_categories WHERE jury_profile_id")) return { rows: [{ count: "2" }] };
                if (sql.startsWith("UPDATE jury_profiles SET")) {
                    updates.push({ sql, values });
                    for (const match of sql.matchAll(/(scope|state_id|district_id)=\$(\d+)/g)) {
                        const value = values[Number(match[2]) - 1];
                        (profile as Record<string, unknown>)[match[1]] = value == null ? null : String(value);
                    }
                }
                return { rows: [] };
            } },
        },
    } as unknown as FastifyRequest;
    const reply = {
        code() { return this; },
        send(body: typeof response) { response = body; return this; },
    } as unknown as FastifyReply;
    return { request, reply, response: () => response, updates };
}

for (const transition of [
    { from: "Region", to: "State", stateId: 3, districtId: null },
    { from: "State", to: "District", stateId: 3, districtId: 11 },
    { from: "District", to: "Region", stateId: null, districtId: null },
] as const) {
    test(`Super Admin changes jury level from ${transition.from} to ${transition.to}`, async () => {
        const context = updateRequest({ scope: transition.from, body: {
            categoryIds: [1, 2],
            scope: transition.to,
            stateId: transition.stateId,
            districtId: transition.districtId,
        } });
        await juryController.updateAdminProfile(context.request as Parameters<typeof juryController.updateAdminProfile>[0], context.reply);
        assert.equal(context.response()?.statusCode, 200);
        assert.equal(context.response()?.data?.jury.scope, transition.to);
        assert.equal(context.response()?.data?.jury.state_id, transition.stateId === null ? null : String(transition.stateId));
        assert.equal(context.response()?.data?.jury.district_id, transition.districtId === null ? null : String(transition.districtId));
        assert.equal(context.updates.length, 1);
    });
}

test("District category limit applies to a level change", async () => {
    const context = updateRequest({ scope: "State", body: { scope: "District", stateId: 3, districtId: 11, categoryIds: [1, 2, 3, 4, 5] } });
    await juryController.updateAdminProfile(context.request as Parameters<typeof juryController.updateAdminProfile>[0], context.reply);
    assert.equal(context.response()?.statusCode, 400);
    assert.match(context.response()?.message ?? "", /one to 4/);
    assert.equal(context.updates.length, 0);
});

test("Only Super Admin can change jury level", async () => {
    const context = updateRequest({ scope: "State", role: "ADMIN_STATE", body: { scope: "Region", stateId: null, districtId: null } });
    await juryController.updateAdminProfile(context.request as Parameters<typeof juryController.updateAdminProfile>[0], context.reply);
    assert.equal(context.response()?.statusCode, 403);
    assert.equal(context.updates.length, 0);
});

test("An in-progress evaluation blocks jury level changes", async () => {
    const context = updateRequest({ scope: "State", inProgress: true, body: { scope: "Region", stateId: null, districtId: null } });
    await juryController.updateAdminProfile(context.request as Parameters<typeof juryController.updateAdminProfile>[0], context.reply);
    assert.equal(context.response()?.statusCode, 409);
    assert.equal(context.updates.length, 0);
});
