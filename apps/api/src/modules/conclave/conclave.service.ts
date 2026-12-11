import type { DatabasePool } from "../admin/admin.service.js";
import type { Pool } from "../jury/jury.dashboard.js";
import { juryStateCode } from "../common/jury-stage.js";
import { getConclaveStages } from "./conclave-stage.js";
import type { ConclaveSettings, ConclaveSettingsInput, RegionConclaveSettingsInput } from "./conclave.model.js";

type SettingsRow = ConclaveSettings;

const fields = `
    to_char(conclave_date, 'YYYY-MM-DD') AS "conclaveDate",
    capacity::double precision AS "capacity",
    venue,
    to_char(reporting_time, 'HH24:MI') AS "reportingTime",
    contact_person AS "contactPerson",
    contact_number AS "contactNumber",
    to_char(jury_evaluation_deadline AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD"T"HH24:MI') AS "juryEvaluationDeadline",
    additional_instructions AS "additionalInstructions"
`;

export async function getDistrictJuryDeadline(pg: Pool, districtId: number) {
    const result = await pg.query<{ jury_evaluation_deadline: Date }>(
        `SELECT jury_evaluation_deadline FROM public.conclave_settings
         WHERE scope_type = 'district' AND district_id = $1 AND is_active = TRUE`,
        [districtId],
    );
    return result.rows[0]?.jury_evaluation_deadline ?? null;
}

export async function autoSubmitExpiredConclaveEvaluations(pg: Pool) {
    await pg.query(
        `UPDATE public.jury_evaluations e
         SET status = 'auto_submitted', submitted_at = NOW(), updated_at = NOW(),
             total_score = COALESCE((SELECT SUM(s.score) FROM public.jury_evaluation_scores s WHERE s.evaluation_id = e.id), 0)
         FROM public.jury_profiles jp
         JOIN public.conclave_settings cs ON cs.district_id = jp.district_id
         WHERE jp.id = e.jury_profile_id
           AND e.level = 'District'
           AND e.status = 'in_progress'
           AND cs.scope_type = 'district'
           AND cs.is_active = TRUE
           AND cs.jury_evaluation_deadline <= NOW()`,
    );
}

export async function getDistrictEvaluationStatus(pg: DatabasePool, districtId: number) {
    const summary = await pg.query<{ completed: string; district_name: string; on_evaluation: string; state_name: string; total: string }>(
        `SELECT d.name_en AS district_name, s.name_en AS state_name,
                COUNT(pa.id)::text AS total,
                COUNT(e.id) FILTER (WHERE e.status IN ('submitted', 'auto_submitted'))::text AS completed,
                COUNT(e.id) FILTER (WHERE e.status = 'in_progress')::text AS on_evaluation
         FROM public.districts d
         JOIN public.states s ON s.id = d.state_id
         LEFT JOIN public.participant_applications pa
           ON pa.district_id = d.id AND pa.state_id = d.state_id AND pa.status = 'submitted'
         LEFT JOIN public.jury_evaluations e
           ON e.application_id = pa.id AND e.level = 'District'
         WHERE d.id = $1
         GROUP BY d.id, s.id`,
        [districtId],
    );
    const total = Number(summary.rows[0]?.total ?? 0);
    const completed = Number(summary.rows[0]?.completed ?? 0);
    const onEvaluation = Number(summary.rows[0]?.on_evaluation ?? 0);
    return {
        completed,
        districtName: summary.rows[0]?.district_name ?? "",
        onEvaluation,
        pending: Math.max(total - completed - onEvaluation, 0),
        ready: total > 0 && completed === total && onEvaluation === 0,
        stateName: summary.rows[0]?.state_name ?? "",
        total,
    };
}

export async function getStateEvaluationStatus(pg: DatabasePool, stateId: number) {
    const summary = await pg.query<{ completed: string; on_evaluation: string; state_name: string; total: string }>(
        `SELECT s.name_en AS state_name, COUNT(pa.id)::text AS total,
                COUNT(e.id) FILTER (WHERE e.status IN ('submitted', 'auto_submitted'))::text AS completed,
                COUNT(e.id) FILTER (WHERE e.status = 'in_progress')::text AS on_evaluation
         FROM public.states s
         LEFT JOIN public.participant_applications pa
           ON pa.state_id = s.id AND pa.status = 'submitted'
         LEFT JOIN public.jury_evaluations e
           ON e.application_id = pa.id AND e.level = 'State'
         WHERE s.id = $1
         GROUP BY s.id`,
        [stateId],
    );
    const total = Number(summary.rows[0]?.total ?? 0);
    const completed = Number(summary.rows[0]?.completed ?? 0);
    const onEvaluation = Number(summary.rows[0]?.on_evaluation ?? 0);
    return {
        completed,
        onEvaluation,
        pending: Math.max(total - completed - onEvaluation, 0),
        ready: total > 0 && completed === total && onEvaluation === 0,
        stateName: summary.rows[0]?.state_name ?? "",
        total,
    };
}

export type DistrictRankCard = {
    applicationNumber: string;
    applicantName: string;
    districtName?: string | null;
    email: string;
    phone: string;
    category: "JUNIOR" | "OPEN";
    challengeCategory: string | null;
    rank: number;
    score: number;
};

export const DISTRICT_CONCLAVE_INCOMPLETE_MESSAGE =
    "District Conclave is not completed. Finish Conclave marks and ranks, then confirm State qualifiers in at least one district.";

export async function getDistrictConclaveCompletion(pg: DatabasePool, stateId: number) {
    const result = await pg.query<{ district_id: string }>(`
        SELECT settings.district_id::text AS district_id
        FROM public.conclave_settings settings
        JOIN public.conclave_shortlisted_candidates candidate
          ON candidate.district_id = settings.district_id AND candidate.scope_type = 'district'
        WHERE settings.scope_type = 'district' AND settings.state_id = $1 AND settings.is_active = TRUE
        GROUP BY settings.district_id
        HAVING COUNT(candidate.district_conclave_score) > 0
           AND COUNT(*) FILTER (WHERE (candidate.district_conclave_score IS NULL)
               <> (candidate.district_conclave_rank IS NULL)) = 0
           AND COUNT(*) FILTER (WHERE candidate.state_shortlisted_at IS NOT NULL
               AND candidate.district_conclave_rank IS NOT NULL) > 0`, [stateId]);
    const districtIds = result.rows.map((row) => Number(row.district_id));
    return { districtIds, ready: districtIds.length > 0 };
}

export async function getDistrictRankCards(pg: DatabasePool, districtId: number) {
    const summary = await getDistrictEvaluationStatus(pg, districtId);
    const { completed, total } = summary;
    const result = await pg.query<{
        application_number: string;
        applicant_name: string;
        email: string;
        phone: string;
        category: "JUNIOR" | "OPEN";
        challenge_category: string | null;
        category_rank: string;
        total_score: number;
    }>(
        `WITH scored AS (
            SELECT pa.application_number, p.full_name AS applicant_name,
                   p.email, p.mobile AS phone,
                   UPPER(TRIM(pc.code)) AS category,
                   cc.name_en AS challenge_category, e.total_score
            FROM public.participant_applications pa
            JOIN public.districts d
              ON d.id = pa.district_id AND d.state_id = pa.state_id
            JOIN public.participants p ON p.id = pa.participant_id
            JOIN public.jury_evaluations e
              ON e.application_id = pa.id AND e.level = 'District'
             AND e.status IN ('submitted', 'auto_submitted')
            JOIN public.participant_categories pc ON pc.id = pa.participant_category_id
            LEFT JOIN public.challenge_categories cc ON cc.id = pa.challenge_category_id
            WHERE d.id = $1 AND pa.status = 'submitted'
              AND e.total_score >= 50
              AND UPPER(TRIM(pc.code)) IN ('JUNIOR', 'OPEN')
        ), ranked AS (
            SELECT scored.*,
                   DENSE_RANK() OVER (PARTITION BY category ORDER BY total_score DESC) AS category_rank
            FROM scored
        )
        SELECT application_number, applicant_name, email, phone,
               category, challenge_category, total_score, category_rank::text
        FROM ranked
        ORDER BY category, total_score DESC, LOWER(applicant_name), applicant_name, application_number`,
        [districtId],
    );
    return {
        ready: summary.ready,
        total,
        completed,
        onEvaluation: summary.onEvaluation,
        pending: summary.pending,
        districtName: summary.districtName,
        stateName: summary.stateName,
        cards: result.rows.map((row): DistrictRankCard => ({
            applicationNumber: row.application_number,
            applicantName: row.applicant_name,
            email: row.email,
            phone: row.phone,
            category: row.category,
            challengeCategory: row.challenge_category,
            rank: Number(row.category_rank),
            score: row.total_score,
        })),
    };
}

export async function getStateRankCards(pg: DatabasePool, stateId: number) {
    const stages = await getConclaveStages(pg, stateId);
    const districtCompletion = stages.districtEnabled ? await getDistrictConclaveCompletion(pg, stateId) : null;
    const summary = stages.districtEnabled
        ? await pg.query<{ state_name: string; total: string; completed: string }>(`
            SELECT s.name_en AS state_name, COUNT(c.id)::text AS total,
                   COUNT(c.district_conclave_rank)::text AS completed
            FROM public.states s
            LEFT JOIN public.conclave_shortlisted_candidates c
              ON c.state_id = s.id AND c.scope_type = 'district' AND c.state_shortlisted_at IS NOT NULL
             AND c.district_id = ANY($2::bigint[])
            WHERE s.id = $1 GROUP BY s.id`, [stateId, districtCompletion?.districtIds ?? []]).then((result) => ({
                stateName: result.rows[0]?.state_name ?? "",
                total: Number(result.rows[0]?.total ?? 0),
                completed: Number(result.rows[0]?.completed ?? 0),
                onEvaluation: 0, pending: 0,
                ready: districtCompletion?.ready === true && Number(result.rows[0]?.total ?? 0) > 0,
            }))
        : await getStateEvaluationStatus(pg, stateId);
    if (districtCompletion && !districtCompletion.ready) {
        return { ...summary, ready: false, sourceRound: "district" as const,
            blockReason: DISTRICT_CONCLAVE_INCOMPLETE_MESSAGE, cards: [] as DistrictRankCard[] };
    }
    const result = await pg.query<{
        application_number: string;
        applicant_name: string;
        district_name?: string | null;
        email: string;
        phone: string;
        category: "JUNIOR" | "OPEN";
        challenge_category: string | null;
        category_rank: string;
        total_score: number;
    }>(stages.districtEnabled ? `WITH scored AS (
            SELECT c.application_number, p.full_name AS applicant_name,
                   d.name_en AS district_name,
                   p.email, p.mobile AS phone,
                   UPPER(TRIM(pc.code)) AS category,
                   cc.name_en AS challenge_category, c.district_conclave_score AS total_score
            FROM public.conclave_shortlisted_candidates c
            JOIN public.districts d ON d.id = c.district_id AND d.state_id = c.state_id
            JOIN public.participant_applications pa ON pa.id = c.application_id
            JOIN public.participants p ON p.id = pa.participant_id
            JOIN public.participant_categories pc ON pc.id = pa.participant_category_id
            LEFT JOIN public.challenge_categories cc ON cc.id = pa.challenge_category_id
            WHERE c.state_id = $1 AND c.scope_type = 'district'
              AND c.district_id = ANY($2::bigint[])
              AND c.state_shortlisted_at IS NOT NULL AND c.district_conclave_rank IS NOT NULL
              AND c.district_conclave_score IS NOT NULL
        ), ranked AS (
            SELECT scored.*, DENSE_RANK() OVER (PARTITION BY category ORDER BY total_score DESC) AS category_rank
            FROM scored
        )
        SELECT application_number, applicant_name, district_name, email, phone,
               category, challenge_category, total_score, category_rank::text
        FROM ranked
        ORDER BY category, total_score DESC, LOWER(applicant_name), applicant_name, application_number`
        : `WITH scored AS (
            SELECT pa.application_number, p.full_name AS applicant_name,
                   p.email, p.mobile AS phone,
                   UPPER(TRIM(pc.code)) AS category,
                   cc.name_en AS challenge_category, e.total_score
            FROM public.participant_applications pa
            JOIN public.participants p ON p.id = pa.participant_id
            JOIN public.jury_evaluations e
              ON e.application_id = pa.id AND e.level = 'State'
             AND e.status IN ('submitted', 'auto_submitted')
            JOIN public.participant_categories pc ON pc.id = pa.participant_category_id
            LEFT JOIN public.challenge_categories cc ON cc.id = pa.challenge_category_id
            WHERE pa.state_id = $1 AND pa.status = 'submitted'
              AND e.total_score >= 50
              AND UPPER(TRIM(pc.code)) IN ('JUNIOR', 'OPEN')
        ), ranked AS (
            SELECT scored.*,
                   DENSE_RANK() OVER (PARTITION BY category ORDER BY total_score DESC) AS category_rank
            FROM scored
        )
        SELECT application_number, applicant_name, email, phone,
               category, challenge_category, total_score, category_rank::text
        FROM ranked
        ORDER BY category, total_score DESC, LOWER(applicant_name), applicant_name, application_number`,
        stages.districtEnabled ? [stateId, districtCompletion?.districtIds ?? []] : [stateId],
    );
    return {
        ...summary,
        sourceRound: stages.districtEnabled ? "district" : "screening",
        blockReason: null as string | null,
        cards: result.rows.map((row): DistrictRankCard => ({
            applicationNumber: row.application_number,
            applicantName: row.applicant_name,
            districtName: row.district_name ?? null,
            email: row.email,
            phone: row.phone,
            category: row.category,
            challengeCategory: row.challenge_category,
            rank: Number(row.category_rank),
            score: row.total_score,
        })),
    };
}

export async function getDistrictSettings(pg: DatabasePool, districtId: number) {
    const result = await pg.query<SettingsRow>(
        `SELECT ${fields} FROM public.conclave_settings WHERE scope_type = 'district' AND district_id = $1 AND is_active = TRUE`,
        [districtId],
    );
    return result.rows[0] ?? null;
}

export async function getStateSettings(pg: DatabasePool, stateId: number) {
    const result = await pg.query<SettingsRow & { state_name: string }>(
        `SELECT ${fields}, s.name_en AS state_name
         FROM public.conclave_settings cs
         JOIN public.states s ON s.id = cs.state_id
         WHERE cs.scope_type = 'state' AND cs.state_id = $1 AND cs.is_active = TRUE`,
        [stateId],
    );
    const setting = result.rows[0];
    if (!setting) return null;
    const stages = await getConclaveStages(pg, stateId);
    if (stages.districtEnabled) return setting;
    const code = juryStateCode(setting.state_name);
    if (!code) return setting;
    const deadline = await pg.query<{ value: string }>(
        `SELECT to_char(setting_value::timestamptz AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD"T"HH24:MI') AS value
         FROM public.app_settings
         WHERE setting_key = $1 AND is_active = TRUE
           AND setting_value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'`,
        [`JURY_STATE_EVALUATION_SUBMIT_DATE_${code}`],
    );
    return { ...setting, juryEvaluationDeadline: deadline.rows[0]?.value ?? setting.juryEvaluationDeadline };
}

export async function getRegionSettings(pg: DatabasePool, regionCode: string) {
    const result = await pg.query<Omit<SettingsRow, "juryEvaluationDeadline">>(
        `SELECT to_char(conclave_date, 'YYYY-MM-DD') AS "conclaveDate", capacity::double precision AS "capacity", venue,
                to_char(reporting_time, 'HH24:MI') AS "reportingTime", contact_person AS "contactPerson",
                contact_number AS "contactNumber", additional_instructions AS "additionalInstructions"
         FROM public.conclave_settings WHERE scope_type = 'region' AND region_code = $1 AND is_active = TRUE`,
        [regionCode],
    );
    return result.rows[0] ?? null;
}

function values(input: ConclaveSettingsInput, userId: number) {
    return [input.conclaveDate, input.capacity, input.venue, input.reportingTime,
        input.contactPerson, input.contactNumber, input.juryEvaluationDeadline,
        input.additionalInstructions, userId];
}

const updateFields = `
    conclave_date = EXCLUDED.conclave_date,
    capacity = EXCLUDED.capacity,
    venue = EXCLUDED.venue,
    reporting_time = EXCLUDED.reporting_time,
    contact_person = EXCLUDED.contact_person,
    contact_number = EXCLUDED.contact_number,
    jury_evaluation_deadline = EXCLUDED.jury_evaluation_deadline,
    additional_instructions = EXCLUDED.additional_instructions,
    updated_by_user_id = EXCLUDED.updated_by_user_id
`;

export async function saveDistrictSettings(pg: DatabasePool, districtId: number, input: ConclaveSettingsInput, userId: number) {
    const result = await pg.query<SettingsRow>(`
        INSERT INTO public.conclave_settings (
            scope_type, district_id, state_id, conclave_date, capacity, venue, reporting_time,
            contact_person, contact_number, jury_evaluation_deadline,
            additional_instructions, created_by_user_id, updated_by_user_id
        ) SELECT 'district', d.id, d.state_id, $2::date, $3, $4, $5::time,
            $6, $7, $8::timestamp AT TIME ZONE 'Asia/Kolkata', $9, $10, $10
          FROM public.districts AS d
         WHERE d.id = $1
        ON CONFLICT (district_id) WHERE scope_type = 'district' AND is_active = TRUE
        DO UPDATE SET state_id = EXCLUDED.state_id, ${updateFields}
        RETURNING ${fields}
    `, [districtId, ...values(input, userId)]);
    return result.rows[0];
}

export async function saveStateSettings(pg: DatabasePool, stateId: number, input: ConclaveSettingsInput, userId: number) {
    const client = await pg.connect();
    try {
        await client.query("BEGIN");
        const state = await client.query<{ name_en: string }>(
            `SELECT name_en FROM public.states WHERE id = $1 AND is_active = TRUE`, [stateId],
        );
        const code = state.rows[0] ? juryStateCode(state.rows[0].name_en) : null;
        if (!code) throw new Error("State Conclave requires a supported state.");
        const result = await client.query<SettingsRow>(`
            INSERT INTO public.conclave_settings (
                scope_type, state_id, conclave_date, capacity, venue, reporting_time,
                contact_person, contact_number, jury_evaluation_deadline,
                additional_instructions, created_by_user_id, updated_by_user_id
            ) VALUES ('state', $1, $2::date, $3, $4, $5::time,
                $6, $7, $8::timestamp AT TIME ZONE 'Asia/Kolkata', $9, $10, $10)
            ON CONFLICT (state_id) WHERE scope_type = 'state' AND is_active = TRUE
            DO UPDATE SET ${updateFields}
            RETURNING ${fields}
        `, [stateId, ...values(input, userId)]);
        const stages = await getConclaveStages(client, stateId);
        if (!stages.districtEnabled) await client.query(
            `INSERT INTO public.app_settings (setting_key, setting_value, setting_type, description)
             VALUES ($1, $2, 'timestamp', $3)
             ON CONFLICT (setting_key) DO UPDATE
             SET setting_value = EXCLUDED.setting_value, setting_type = 'timestamp', is_active = TRUE, updated_at = NOW()`,
            [`JURY_STATE_EVALUATION_SUBMIT_DATE_${code}`, `${input.juryEvaluationDeadline}:00+05:30`,
                `Final submission deadline for state level jury evaluations - ${state.rows[0].name_en}.`],
        );
        await client.query("COMMIT");
        return result.rows[0];
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function saveRegionSettings(pg: DatabasePool, regionCode: string, input: RegionConclaveSettingsInput, userId: number) {
    const result = await pg.query<Omit<SettingsRow, "juryEvaluationDeadline">>(`
        INSERT INTO public.conclave_settings (
            scope_type, region_code, conclave_date, capacity, venue, reporting_time,
            contact_person, contact_number, additional_instructions,
            created_by_user_id, updated_by_user_id
        ) VALUES ('region', $1, $2::date, $3, $4, $5::time,
            $6, $7, $8, $9, $9)
        ON CONFLICT (region_code) WHERE scope_type = 'region' AND is_active = TRUE
        DO UPDATE SET conclave_date = EXCLUDED.conclave_date, capacity = EXCLUDED.capacity,
            venue = EXCLUDED.venue, reporting_time = EXCLUDED.reporting_time,
            contact_person = EXCLUDED.contact_person, contact_number = EXCLUDED.contact_number,
            jury_evaluation_deadline = NULL, additional_instructions = EXCLUDED.additional_instructions,
            updated_by_user_id = EXCLUDED.updated_by_user_id
        RETURNING to_char(conclave_date, 'YYYY-MM-DD') AS "conclaveDate", capacity::double precision AS "capacity", venue,
            to_char(reporting_time, 'HH24:MI') AS "reportingTime", contact_person AS "contactPerson",
            contact_number AS "contactNumber", additional_instructions AS "additionalInstructions"
    `, [regionCode, input.conclaveDate, input.capacity, input.venue, input.reportingTime,
        input.contactPerson, input.contactNumber, input.additionalInstructions, userId]);
    return result.rows[0];
}
