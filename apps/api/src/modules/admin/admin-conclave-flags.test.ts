import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatabasePool } from "./admin.service.js";
import { adminService } from "./admin.service.js";

function flagPool(options: { currentValue: string; otherEnabled: boolean; conclaveProgress?: boolean; regionalProgress?: boolean; screeningProgress?: boolean }) {
    const statements: string[] = [];
    const client = { async query(sql: string) {
        statements.push(sql);
        if (sql.includes("WHERE setting_key = $1 FOR UPDATE")) return { rows: [{ setting_value: options.currentValue }] };
        if (sql.includes("SELECT setting_value, is_active")) return { rows: [{ setting_value: String(options.otherEnabled), is_active: true }] };
        if (sql.includes("FROM public.conclave_shortlisted_candidates")) return { rows: [{ exists:
            sql.includes("shortlisted.region_shortlisted_at IS NOT NULL") ? options.regionalProgress ?? false : options.conclaveProgress ?? false,
        }] };
        if (sql.includes("FROM public.jury_evaluations")) return { rows: [{ exists: options.screeningProgress ?? false }] };
        if (sql.includes("UPDATE app_settings")) return { rows: [{
            setting_key: "JURY_STATE_EVALUATION_WB", setting_value: "true", setting_type: "boolean",
            description: null, is_active: true, created_at: new Date(), updated_at: new Date(),
        }] };
        return { rows: [] };
    }, release() {} };
    return { pg: { async connect() { return client; } } as unknown as DatabasePool, statements };
}

test("Conclave flags cannot leave both rounds disabled", async () => {
    const { pg, statements } = flagPool({ currentValue: "true", otherEnabled: false });
    await assert.rejects(() => adminService.updateSettingsConfiguration(pg, "JURY_DISTRICT_EVALUATION_WB", {
        key: "JURY_DISTRICT_EVALUATION_WB", type: "boolean", value: "false", isActive: true,
    }), /Enable either the District Conclave or State Conclave/);
    assert.ok(statements.includes("ROLLBACK"));
});

test("Conclave selections block disabling the State flag", async () => {
    const { pg, statements } = flagPool({ currentValue: "true", otherEnabled: true, conclaveProgress: true });
    await assert.rejects(() => adminService.updateSettingsConfiguration(pg, "JURY_STATE_EVALUATION_WB", {
        key: "JURY_STATE_EVALUATION_WB", type: "boolean", value: "false", isActive: true,
    }), /Conclave selections or invitation history/);
    assert.ok(!statements.some((sql) => sql.includes("UPDATE app_settings")));
});

test("State Conclave can be enabled after District selections and invitations", async () => {
    const { pg, statements } = flagPool({ currentValue: "false", otherEnabled: true, conclaveProgress: true });
    const result = await adminService.updateSettingsConfiguration(pg, "JURY_STATE_EVALUATION_WB", {
        key: "JURY_STATE_EVALUATION_WB", type: "boolean", value: "true", isActive: true,
    });
    assert.equal(result?.configuration.value, "true");
    assert.ok(statements.some((sql) => sql.includes("UPDATE app_settings")));
    assert.ok(statements.some((sql) => sql.includes("shortlisted.region_shortlisted_at IS NOT NULL") && sql.includes("sends.region_code IS NOT NULL")));
});

test("Regional progress blocks enabling the State Conclave", async () => {
    const { pg, statements } = flagPool({ currentValue: "false", otherEnabled: true, regionalProgress: true });
    await assert.rejects(() => adminService.updateSettingsConfiguration(pg, "JURY_STATE_EVALUATION_WB", {
        key: "JURY_STATE_EVALUATION_WB", type: "boolean", value: "true", isActive: true,
    }), /Regional selections or invitation history/);
    assert.ok(!statements.some((sql) => sql.includes("UPDATE app_settings")));
});

test("Existing screening evaluations block District flag changes", async () => {
    const { pg, statements } = flagPool({ currentValue: "true", otherEnabled: true, screeningProgress: true });
    await assert.rejects(() => adminService.updateSettingsConfiguration(pg, "JURY_DISTRICT_EVALUATION_WB", {
        key: "JURY_DISTRICT_EVALUATION_WB", type: "boolean", value: "false", isActive: true,
    }), /District screening evaluations already exist/);
    assert.ok(!statements.some((sql) => sql.includes("UPDATE app_settings")));
});

test("State flag can change after Conclave records are cleared while screening evaluations remain", async () => {
    const { pg, statements } = flagPool({ currentValue: "false", otherEnabled: true, screeningProgress: true });
    const result = await adminService.updateSettingsConfiguration(pg, "JURY_STATE_EVALUATION_WB", {
        key: "JURY_STATE_EVALUATION_WB", type: "boolean", value: "true", isActive: true,
    });
    assert.equal(result?.configuration.value, "true");
    assert.ok(statements.some((sql) => sql.includes("UPDATE app_settings")));
    assert.ok(statements.includes("COMMIT"));
    assert.ok(!statements.some((sql) => sql.includes("FROM public.jury_evaluations")));
});

test("Regional Junior setting cannot be disabled while Junior Regional progress exists", async () => {
    const statements: string[] = [];
    const client = { async query(sql: string) {
        statements.push(sql);
        if (sql.includes("WHERE setting_key = $1 FOR UPDATE")) return { rows: [{ setting_value: "true" }] };
        if (sql.includes("FROM public.conclave_shortlisted_candidates shortlisted")) return { rows: [{ exists: true }] };
        return { rows: [] };
    }, release() {} };
    const pg = { async connect() { return client; } } as unknown as DatabasePool;
    await assert.rejects(() => adminService.updateSettingsConfiguration(pg, "IS_JUNIOR_ALLOWED_FOR_REGIONAL_CONCLAVE", {
        key: "IS_JUNIOR_ALLOWED_FOR_REGIONAL_CONCLAVE", type: "boolean", value: "false", isActive: true,
    }), /Reconcile them before disabling Junior participation/);
    assert.ok(statements.includes("ROLLBACK"));
    assert.ok(!statements.some((sql) => sql.includes("UPDATE app_settings")));
});
