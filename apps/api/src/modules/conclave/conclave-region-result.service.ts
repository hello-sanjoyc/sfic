import type { DatabaseClient, DatabasePool } from "../admin/admin.service.js";
import { ConclaveResultError, type DistrictConclaveMark } from "./conclave-result.service.js";

export const regionStates = ["west bengal", "bihar", "jharkhand"];

export async function getRegionFullMarks(pg: DatabaseClient) {
    const setting = await pg.query<{ setting_value: string }>(
        `SELECT setting_value FROM public.app_settings
         WHERE setting_key = 'REGION_CONCLAVE_FULLMARKS' AND is_active = TRUE`,
    );
    const value = setting.rows[0]?.setting_value?.trim() ?? "";
    const fullMarks = Number(value);
    if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(value) || !Number.isFinite(fullMarks) || fullMarks <= 0 || fullMarks > 999.99) {
        throw new ConclaveResultError("Configure REGION_CONCLAVE_FULLMARKS with a value from 0.01 to 999.99 before entering Region marks.");
    }
    return fullMarks;
}

export function regionConclaveCandidatesSql(statesParameter: string) {
    return `
    SELECT DISTINCT ON (shortlisted.application_id)
           shortlisted.application_id, shortlisted.application_number,
           shortlisted.regional_conclave_score, shortlisted.regional_conclave_rank
    FROM public.conclave_shortlisted_candidates shortlisted
    JOIN public.participant_applications application ON application.id = shortlisted.application_id
    JOIN public.participant_categories category ON category.id = application.participant_category_id
    JOIN public.states state ON state.id = shortlisted.state_id
    LEFT JOIN public.app_settings junior_flag
      ON junior_flag.setting_key = 'IS_JUNIOR_ALLOWED_FOR_REGIONAL_CONCLAVE'
     AND junior_flag.is_active = TRUE
    LEFT JOIN public.app_settings state_flag
      ON state_flag.is_active = TRUE
     AND state_flag.setting_key = 'JURY_STATE_EVALUATION_' || CASE LOWER(TRIM(state.name_en))
           WHEN 'west bengal' THEN 'WB' WHEN 'bihar' THEN 'BI' WHEN 'jharkhand' THEN 'JH' END
    LEFT JOIN public.app_settings district_flag
      ON district_flag.is_active = TRUE
     AND district_flag.setting_key = 'JURY_DISTRICT_EVALUATION_' || CASE LOWER(TRIM(state.name_en))
           WHEN 'west bengal' THEN 'WB' WHEN 'bihar' THEN 'BI' WHEN 'jharkhand' THEN 'JH' END
    WHERE shortlisted.region_shortlisted_at IS NOT NULL
      AND (UPPER(TRIM(category.code)) = 'OPEN'
        OR (UPPER(TRIM(category.code)) = 'JUNIOR' AND LOWER(TRIM(junior_flag.setting_value)) = 'true'))
      AND LOWER(TRIM(state.name_en)) = ANY(${statesParameter}::text[])
      AND ((LOWER(TRIM(state_flag.setting_value)) = 'true' AND shortlisted.scope_type = 'state')
        OR (COALESCE(LOWER(TRIM(state_flag.setting_value)), 'false') <> 'true'
            AND LOWER(TRIM(district_flag.setting_value)) = 'true' AND shortlisted.scope_type = 'district'))
    ORDER BY shortlisted.application_id,
             CASE shortlisted.scope_type WHEN 'state' THEN 0 ELSE 1 END,
             shortlisted.id
`;
}

const selectedCandidates = regionConclaveCandidatesSql("$1");

export async function getRegionConclaveResult(pg: DatabaseClient) {
    const [fullMarks, result] = await Promise.all([getRegionFullMarks(pg), pg.query<{
        application_number: string;
        applicant_name: string;
        district_name: string | null;
        state_name: string;
        phone: string | null;
        email: string | null;
        challenge_category: string | null;
        conclave_mark: string | null;
        conclave_rank: number | null;
    }>(`
        WITH chosen AS (${selectedCandidates})
        SELECT chosen.application_number, participant.full_name AS applicant_name,
               district.name_en AS district_name, state.name_en AS state_name,
               participant.mobile AS phone, participant.email,
               challenge.name_en AS challenge_category,
               chosen.regional_conclave_score::text AS conclave_mark,
               chosen.regional_conclave_rank AS conclave_rank
        FROM chosen
        JOIN public.participant_applications application ON application.id = chosen.application_id
        JOIN public.states state ON state.id = application.state_id
        LEFT JOIN public.districts district ON district.id = application.district_id AND district.state_id = state.id
        JOIN public.participants participant ON participant.id = application.participant_id
        LEFT JOIN public.challenge_categories challenge ON challenge.id = application.challenge_category_id
        ORDER BY chosen.regional_conclave_rank NULLS LAST,
                 chosen.regional_conclave_score DESC NULLS LAST, chosen.application_number
    `, [regionStates])]);
    return {
        regionName: "Eastern Region",
        fullMarks,
        candidates: result.rows.map((row) => ({
            applicationNumber: row.application_number,
            name: row.applicant_name,
            districtName: row.district_name,
            stateName: row.state_name,
            phone: row.phone,
            email: row.email,
            challengeCategory: row.challenge_category,
            conclaveMark: row.conclave_mark === null ? null : Number(row.conclave_mark),
            conclaveRank: row.conclave_rank,
        })),
    };
}

async function withRegionLock(pg: DatabasePool, work: (client: Awaited<ReturnType<DatabasePool["connect"]>>) => Promise<void>) {
    const client = await pg.connect();
    try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(51782, hashtext('EASTERN_REGION'))");
        await work(client);
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function saveRegionConclaveMarks(pg: DatabasePool, marks: DistrictConclaveMark[]) {
    await withRegionLock(pg, async (client) => {
        const fullMarks = await getRegionFullMarks(client);
        if (marks.some((entry) => entry.mark !== null && entry.mark > fullMarks)) {
            throw new ConclaveResultError(`Region Conclave marks must be between 0 and ${fullMarks}.`, 400);
        }
        const current = await client.query<{ application_number: string; mark: string | null }>(`
            WITH chosen AS (${selectedCandidates})
            SELECT application_number, regional_conclave_score::text AS mark FROM chosen
        `, [regionStates]);
        const submitted = new Map(marks.map((entry) => [entry.applicationNumber, entry]));
        if (current.rows.length === 0) throw new ConclaveResultError("Select participants for the Region Conclave before entering marks.");
        if (current.rows.length !== submitted.size || current.rows.some((row) => !submitted.has(row.application_number))) {
            throw new ConclaveResultError("The Region Conclave participants changed. Reload before saving marks.");
        }
        if (current.rows.some((row) => (row.mark === null ? null : Number(row.mark)) !== submitted.get(row.application_number)?.expectedMark)) {
            throw new ConclaveResultError("Region Conclave marks were updated by another admin. Reload before saving.");
        }
        if (current.rows.every((row) => (row.mark === null ? null : Number(row.mark)) === submitted.get(row.application_number)?.mark)) return;
        await client.query(`
            UPDATE public.conclave_shortlisted_candidates shortlisted
            SET regional_conclave_score = submitted.mark, regional_conclave_rank = NULL
            FROM unnest($2::text[], $3::numeric[]) AS submitted(application_number, mark),
                 public.states state
            WHERE shortlisted.application_number = submitted.application_number
              AND state.id = shortlisted.state_id
              AND LOWER(TRIM(state.name_en)) = ANY($1::text[])
              AND shortlisted.region_shortlisted_at IS NOT NULL
        `, [regionStates, marks.map((entry) => entry.applicationNumber), marks.map((entry) => entry.mark)]);
    });
    return getRegionConclaveResult(pg);
}

export async function generateRegionConclaveRanks(pg: DatabasePool) {
    await withRegionLock(pg, async (client) => {
        const fullMarks = await getRegionFullMarks(client);
        const count = await client.query<{ total: string; scored: string }>(`
            WITH chosen AS (${selectedCandidates})
            SELECT COUNT(*)::text AS total, COUNT(regional_conclave_score)::text AS scored FROM chosen
        `, [regionStates]);
        if (Number(count.rows[0]?.total ?? 0) === 0) throw new ConclaveResultError("Select participants for the Region Conclave before generating ranks.");
        if (Number(count.rows[0]?.scored ?? 0) === 0) throw new ConclaveResultError("Enter at least one Region Conclave mark before generating ranks.");
        const overLimit = await client.query<{ count: string }>(`
            WITH chosen AS (${selectedCandidates})
            SELECT COUNT(*)::text AS count FROM chosen WHERE regional_conclave_score > $2::numeric
        `, [regionStates, fullMarks]);
        if (Number(overLimit.rows[0]?.count ?? 0) > 0) {
            throw new ConclaveResultError(`Some Region Conclave marks exceed the current full marks of ${fullMarks}. Edit those marks before generating ranks.`);
        }
        await client.query(`
            WITH chosen AS (${selectedCandidates}), ranked AS (
                SELECT application_id,
                       RANK() OVER (ORDER BY regional_conclave_score DESC)::integer AS rank
                FROM chosen WHERE regional_conclave_score IS NOT NULL
            )
            UPDATE public.conclave_shortlisted_candidates shortlisted
            SET regional_conclave_rank = ranked.rank
            FROM ranked, public.states state
            WHERE shortlisted.application_id = ranked.application_id
              AND state.id = shortlisted.state_id
              AND LOWER(TRIM(state.name_en)) = ANY($1::text[])
              AND shortlisted.region_shortlisted_at IS NOT NULL
        `, [regionStates]);
    });
    return getRegionConclaveResult(pg);
}
