import type { PoolClient } from "pg";
import type { DatabasePool } from "../admin/admin.service.js";

export type DistrictConclaveMark = { applicationNumber: string; mark: number | null; expectedMark: number | null };
type ResultScope = "district" | "state";

function resultColumns(scope: ResultScope) {
    return scope === "district"
        ? { location: "district_id", score: "district_conclave_score", rank: "district_conclave_rank" }
        : { location: "state_id", score: "state_conclave_score", rank: "state_conclave_rank" };
}

export class ConclaveResultError extends Error {
    constructor(message: string, readonly statusCode = 409) {
        super(message);
    }
}

async function withConclaveLock<T>(pg: DatabasePool, scope: ResultScope, scopeId: number, work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pg.connect();
    try {
        await client.query("BEGIN");
        await client.query(scope === "district"
            ? "SELECT id FROM public.districts WHERE id = $1 FOR UPDATE"
            : "SELECT id FROM public.states WHERE id = $1 FOR UPDATE", [scopeId]);
        const value = await work(client);
        await client.query("COMMIT");
        return value;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function getConclaveResult(pg: DatabasePool, scope: ResultScope, scopeId: number) {
    const columns = resultColumns(scope);
    const [location, result] = await Promise.all([
        pg.query<{ district_name: string; state_name: string }>(
            scope === "district"
                ? `SELECT d.name_en AS district_name, s.name_en AS state_name
                   FROM public.districts d JOIN public.states s ON s.id = d.state_id WHERE d.id = $1`
                : `SELECT '' AS district_name, name_en AS state_name FROM public.states WHERE id = $1`,
            [scopeId],
        ),
        pg.query<{
            application_number: string;
            applicant_name: string;
            phone: string | null;
            email: string | null;
            category: "JUNIOR" | "OPEN";
            challenge_category: string | null;
            conclave_mark: string | null;
            conclave_rank: number | null;
            region_shortlisted_at: Date | null;
        }>(
            `SELECT shortlisted.application_number, participant.full_name AS applicant_name,
                    participant.mobile AS phone, participant.email,
                    UPPER(TRIM(category.code)) AS category,
                    challenge.name_en AS challenge_category,
                    shortlisted.${columns.score}::text AS conclave_mark,
                    shortlisted.${columns.rank} AS conclave_rank,
                    shortlisted.region_shortlisted_at
             FROM public.conclave_shortlisted_candidates shortlisted
             JOIN public.participant_applications application ON application.id = shortlisted.application_id
             JOIN public.participants participant ON participant.id = application.participant_id
             JOIN public.participant_categories category ON category.id = application.participant_category_id
             LEFT JOIN public.challenge_categories challenge ON challenge.id = application.challenge_category_id
             WHERE shortlisted.scope_type = $2 AND shortlisted.${columns.location} = $1
             ORDER BY CASE UPPER(TRIM(category.code)) WHEN 'JUNIOR' THEN 0 ELSE 1 END,
                      shortlisted.${columns.rank} NULLS LAST,
                      shortlisted.${columns.score} DESC NULLS LAST,
                      shortlisted.application_number`,
            [scopeId, scope],
        ),
    ]);
    return {
        districtName: location.rows[0]?.district_name ?? "",
        stateName: location.rows[0]?.state_name ?? "",
        candidates: result.rows.map((row) => ({
            applicationNumber: row.application_number,
            name: row.applicant_name,
            phone: row.phone,
            email: row.email,
            category: row.category,
            challengeCategory: row.challenge_category,
            conclaveMark: row.conclave_mark === null ? null : Number(row.conclave_mark),
            conclaveRank: row.conclave_rank,
            regionShortlisted: row.region_shortlisted_at !== null,
        })),
    };
}

export const getDistrictConclaveResult = (pg: DatabasePool, districtId: number) => getConclaveResult(pg, "district", districtId);
export const getStateConclaveResult = (pg: DatabasePool, stateId: number) => getConclaveResult(pg, "state", stateId);

async function saveConclaveMarks(pg: DatabasePool, scope: ResultScope, scopeId: number, marks: DistrictConclaveMark[]) {
    const columns = resultColumns(scope);
    await withConclaveLock(pg, scope, scopeId, async (client) => {
        const existing = await client.query<{ application_number: string; mark: string | null }>(
            `SELECT application_number, ${columns.score}::text AS mark
             FROM public.conclave_shortlisted_candidates
             WHERE scope_type = $2 AND ${columns.location} = $1 FOR UPDATE`,
            [scopeId, scope],
        );
        const submitted = new Map(marks.map((entry) => [entry.applicationNumber, entry]));
        if (existing.rows.length === 0) throw new ConclaveResultError(`Confirm a ${scope === "district" ? "District" : "State"} shortlist before entering Conclave marks.`);
        if (existing.rows.length !== submitted.size || existing.rows.some((row) => !submitted.has(row.application_number))) {
            throw new ConclaveResultError(`The ${scope === "district" ? "District" : "State"} shortlist changed. Reload results and enter the marks again.`);
        }
        if (existing.rows.some((row) => (row.mark === null ? null : Number(row.mark)) !== submitted.get(row.application_number)?.expectedMark)) {
            throw new ConclaveResultError("Conclave marks were updated by another admin. Reload results before saving your changes.");
        }
        const changed = existing.rows.some((row) => {
            const current = row.mark === null ? null : Number(row.mark);
            return current !== submitted.get(row.application_number)?.mark;
        });
        if (!changed) return;
        await client.query(
            `UPDATE public.conclave_shortlisted_candidates shortlisted
             SET ${columns.score} = submitted.mark
             FROM unnest($3::text[], $4::numeric[]) AS submitted(application_number, mark)
             WHERE shortlisted.scope_type = $2 AND shortlisted.${columns.location} = $1
               AND shortlisted.application_number = submitted.application_number`,
            [scopeId, scope, marks.map((entry) => entry.applicationNumber), marks.map((entry) => entry.mark)],
        );
        await client.query("SELECT pg_advisory_xact_lock(51782, hashtext('EASTERN_REGION'))");
        await client.query(
            `UPDATE public.conclave_shortlisted_candidates
             SET ${columns.rank} = NULL, region_shortlisted_at = NULL, region_shortlisted_by_user_id = NULL,
                 regional_conclave_score = NULL, regional_conclave_rank = NULL
             WHERE scope_type = $2 AND ${columns.location} = $1`,
            [scopeId, scope],
        );
        await client.query(
            `UPDATE public.conclave_shortlisted_candidates SET regional_conclave_rank = NULL
             WHERE region_shortlisted_at IS NOT NULL`,
        );
    });
    return getConclaveResult(pg, scope, scopeId);
}

export const saveDistrictConclaveMarks = (pg: DatabasePool, districtId: number, marks: DistrictConclaveMark[]) =>
    saveConclaveMarks(pg, "district", districtId, marks);
export const saveStateConclaveMarks = (pg: DatabasePool, stateId: number, marks: DistrictConclaveMark[]) =>
    saveConclaveMarks(pg, "state", stateId, marks);

async function generateConclaveRanks(pg: DatabasePool, scope: ResultScope, scopeId: number) {
    const columns = resultColumns(scope);
    await withConclaveLock(pg, scope, scopeId, async (client) => {
        const count = await client.query<{ total: string; scored: string }>(
            `SELECT COUNT(*)::text AS total, COUNT(${columns.score})::text AS scored
             FROM public.conclave_shortlisted_candidates
             WHERE scope_type = $2 AND ${columns.location} = $1`,
            [scopeId, scope],
        );
        if (Number(count.rows[0]?.total ?? 0) === 0) throw new ConclaveResultError(`Confirm a ${scope === "district" ? "District" : "State"} shortlist before generating ranks.`);
        if (Number(count.rows[0]?.scored ?? 0) === 0) throw new ConclaveResultError("Enter at least one Conclave mark before generating ranks.");
        await client.query(
            `WITH ranked AS (
                SELECT shortlisted.id,
                       RANK() OVER (PARTITION BY UPPER(TRIM(category.code))
                                    ORDER BY shortlisted.${columns.score} DESC)::integer AS rank
                FROM public.conclave_shortlisted_candidates shortlisted
                JOIN public.participant_applications application ON application.id = shortlisted.application_id
                JOIN public.participant_categories category ON category.id = application.participant_category_id
                WHERE shortlisted.scope_type = $2 AND shortlisted.${columns.location} = $1
                  AND shortlisted.${columns.score} IS NOT NULL
             )
             UPDATE public.conclave_shortlisted_candidates shortlisted
             SET ${columns.rank} = ranked.rank
             FROM ranked WHERE shortlisted.id = ranked.id`,
            [scopeId, scope],
        );
    });
    return getConclaveResult(pg, scope, scopeId);
}

export const generateDistrictConclaveRanks = (pg: DatabasePool, districtId: number) => generateConclaveRanks(pg, "district", districtId);
export const generateStateConclaveRanks = (pg: DatabasePool, stateId: number) => generateConclaveRanks(pg, "state", stateId);

async function confirmRegionShortlist(
    pg: DatabasePool, scope: ResultScope, scopeId: number, userId: number, applicationNumbers: string[],
) {
    const columns = resultColumns(scope);
    await withConclaveLock(pg, scope, scopeId, async (client) => {
        const rows = await client.query<{ application_number: string; conclave_rank: number | null; region_shortlisted_at: Date | null }>(
            `SELECT application_number, ${columns.rank} AS conclave_rank, region_shortlisted_at
             FROM public.conclave_shortlisted_candidates
             WHERE scope_type = $2 AND ${columns.location} = $1 FOR UPDATE`,
            [scopeId, scope],
        );
        const selected = new Set(applicationNumbers);
        if (rows.rows.length === 0 || rows.rows.filter((row) => selected.has(row.application_number) && row.conclave_rank !== null).length !== selected.size) {
            throw new ConclaveResultError(`Select ranked ${scope === "district" ? "District" : "State"} Conclave candidates only. Reload results if the shortlist changed.`);
        }
        const selectionChanged = rows.rows.some((row) => (row.region_shortlisted_at !== null) !== selected.has(row.application_number));
        if (selectionChanged) await client.query("SELECT pg_advisory_xact_lock(51782, hashtext('EASTERN_REGION'))");
        await client.query(
            `UPDATE public.conclave_shortlisted_candidates
             SET region_shortlisted_at = CASE WHEN application_number = ANY($3::text[]) THEN now() ELSE NULL END,
                 region_shortlisted_by_user_id = CASE WHEN application_number = ANY($3::text[]) THEN $4::bigint ELSE NULL END,
                 regional_conclave_score = CASE WHEN application_number = ANY($3::text[]) THEN regional_conclave_score ELSE NULL END,
                 regional_conclave_rank = CASE WHEN application_number = ANY($3::text[]) THEN regional_conclave_rank ELSE NULL END
             WHERE scope_type = $2 AND ${columns.location} = $1`,
            [scopeId, scope, applicationNumbers, userId],
        );
        if (selectionChanged) await client.query(
            `UPDATE public.conclave_shortlisted_candidates SET regional_conclave_rank = NULL
             WHERE region_shortlisted_at IS NOT NULL`,
        );
    });
    return getConclaveResult(pg, scope, scopeId);
}

export const confirmDistrictRegionShortlist = (pg: DatabasePool, districtId: number, userId: number, applicationNumbers: string[]) =>
    confirmRegionShortlist(pg, "district", districtId, userId, applicationNumbers);
export const confirmStateRegionShortlist = (pg: DatabasePool, stateId: number, userId: number, applicationNumbers: string[]) =>
    confirmRegionShortlist(pg, "state", stateId, userId, applicationNumbers);
