import type { DatabaseClient } from "../admin/admin.service.js";

export type ConclaveStages = { districtEnabled: boolean; stateEnabled: boolean };

export class ConclaveStageError extends Error {
    constructor(message: string, readonly statusCode = 409) { super(message); }
}

export const MISSING_CONCLAVE_MESSAGE =
    "Enable either the District Conclave or State Conclave for this state before advancing participants.";

export async function getConclaveStages(pg: DatabaseClient, stateId: number): Promise<ConclaveStages> {
    const result = await pg.query<{ district_enabled: boolean; state_enabled: boolean }>(`
        WITH state_codes(name, code) AS (
            VALUES ('west bengal', 'WB'), ('bihar', 'BI'), ('jharkhand', 'JH')
        )
        SELECT COALESCE(LOWER(TRIM(district.setting_value)) = 'true', FALSE) AS district_enabled,
               COALESCE(LOWER(TRIM(state_flag.setting_value)) = 'true', FALSE) AS state_enabled
        FROM public.states state
        JOIN state_codes codes ON codes.name = LOWER(TRIM(state.name_en))
        LEFT JOIN public.app_settings district
          ON district.setting_key = 'JURY_DISTRICT_EVALUATION_' || codes.code AND district.is_active = TRUE
        LEFT JOIN public.app_settings state_flag
          ON state_flag.setting_key = 'JURY_STATE_EVALUATION_' || codes.code AND state_flag.is_active = TRUE
        WHERE state.id = $1 AND state.is_active = TRUE
    `, [stateId]);
    if (!result.rows[0]) throw new ConclaveStageError("Supported state not found.", 404);
    return { districtEnabled: result.rows[0].district_enabled, stateEnabled: result.rows[0].state_enabled };
}

export function requireConclaveStages(stages: ConclaveStages) {
    if (!stages.districtEnabled && !stages.stateEnabled) throw new ConclaveStageError(MISSING_CONCLAVE_MESSAGE);
    return stages;
}
