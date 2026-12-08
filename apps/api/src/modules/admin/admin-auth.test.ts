import assert from "node:assert/strict";
import { test } from "node:test";
import type { FastifyReply, FastifyRequest } from "fastify";
import { authenticateAdmin } from "./admin-auth.js";

function authorize(role: string, url: string) {
    let statusCode: number | null = null;
    const request = {
        headers: { authorization: "Bearer test-token" },
        method: "PUT",
        url,
        server: {
            hasDecorator: (name: string) => name === "pg",
            pg: { query: async () => ({ rows: [{
                user_id: "17", role, scope: "Region", state_id: null, district_id: null,
                applications_access: "View Only", settings_access: "No Access",
                analytics_access: "View Only", users_access: "View Only",
            }] }) },
        },
    } as unknown as FastifyRequest;
    const reply = {
        code(value: number) { statusCode = value; return this; },
        send() { return this; },
    } as unknown as FastifyReply;
    return authenticateAdmin(request, reply).then(() => ({
        access: (request as FastifyRequest & { adminAccess?: { role: string } }).adminAccess,
        statusCode,
    }));
}

test("Super and Region Admins can edit Eastern Region Conclave settings", async () => {
    const path = "/api/v1/conclave/regions/EASTERN_REGION/settings";
    for (const role of ["SUPERADMIN", "ADMIN_REGION", "REGION_ADMIN"]) {
        const result = await authorize(role, path);
        assert.equal(result.statusCode, null);
        assert.equal(result.access?.role, role);
    }
});

test("Region settings edit access does not grant other Conclave writes", async () => {
    assert.equal((await authorize("ADMIN_REGION", "/api/v1/conclave/regions/EASTERN_REGION/results/marks")).statusCode, 403);
    assert.equal((await authorize("ADMIN_STATE", "/api/v1/conclave/regions/EASTERN_REGION/settings")).statusCode, 403);
});
