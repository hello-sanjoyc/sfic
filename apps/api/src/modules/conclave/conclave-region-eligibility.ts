import type { DatabaseClient } from "../admin/admin.service.js";

export const JUNIOR_REGIONAL_SETTING = "IS_JUNIOR_ALLOWED_FOR_REGIONAL_CONCLAVE";

export async function isJuniorAllowedForRegionalConclave(pg: DatabaseClient, lock = false) {
    const result = await pg.query<{ setting_value: string }>(
        `SELECT setting_value FROM public.app_settings
         WHERE setting_key = $1 AND is_active = TRUE${lock ? " FOR SHARE" : ""}`,
        [JUNIOR_REGIONAL_SETTING],
    );
    return result.rows[0]?.setting_value?.trim().toLowerCase() === "true";
}
