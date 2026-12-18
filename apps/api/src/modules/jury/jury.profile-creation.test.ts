import assert from "node:assert/strict";
import { test } from "node:test";
import type { FastifyReply, FastifyRequest } from "fastify";
import { juryController } from "./jury.controller.js";

for (const databaseError of [
    { code: "23502", column: "state_id" },
    { code: "23514", constraint: "jury_profiles_scope_check" },
]) {
    test(`Regional jury creation identifies the missing schema (${databaseError.code})`, async () => {
        let response: { statusCode: number; message: string } | undefined;
        let insertAttempted = false;
        const request = {
            adminAccess: { role: "SUPERADMIN", userId: 1 },
            body: {
                categoryIds: [1],
                districtId: null,
                email: "region.juror@example.org",
                fullName: "Regional Juror",
                mobile: "9876543210",
                scope: "Region",
                stateId: null,
            },
            server: {
                hasDecorator: (name: string) => name === "pg",
                pg: {
                    async query(sql: string) {
                        insertAttempted = sql.includes("INSERT INTO jury_profiles");
                        throw databaseError;
                    },
                },
            },
        } as unknown as FastifyRequest;
        const reply = {
            code() { return this; },
            send(body: { statusCode: number; message: string }) { response = body; return this; },
        } as unknown as FastifyReply;

        await juryController.createProfile(
            request as Parameters<typeof juryController.createProfile>[0],
            reply,
        );

        assert.equal(insertAttempted, true);
        assert.equal(response?.statusCode, 503);
        assert.match(response?.message ?? "", /migration 0051_add_region_jury_level\.sql/);
    });
}
