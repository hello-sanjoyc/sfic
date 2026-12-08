import type { DatabasePool } from "../admin/admin.service.js";

export type ShortlistScope = "district" | "state";
export type ConclaveShortlist = { applicationNumbers: string[]; confirmedAt: Date };
export type ShortlistedCard = { applicationNumber: string; score: number };

export async function getConclaveShortlist(
    pg: DatabasePool, scope: ShortlistScope, scopeId: number,
): Promise<ConclaveShortlist | null> {
    const result = await pg.query<{ application_numbers: string[] | null; confirmed_at: Date | null }>(
        `SELECT array_agg(application_number ORDER BY application_number) AS application_numbers,
                max(confirmed_at) AS confirmed_at
         FROM public.conclave_shortlisted_candidates
         WHERE scope_type = $1::text
           AND CASE WHEN $1::text = 'district' THEN district_id = $2::bigint ELSE state_id = $2::bigint END`,
        [scope, scopeId],
    );
    const row = result.rows[0];
    return row?.application_numbers && row.confirmed_at
        ? { applicationNumbers: row.application_numbers, confirmedAt: row.confirmed_at }
        : null;
}

export async function confirmConclaveShortlist(
    pg: DatabasePool, scope: ShortlistScope, scopeId: number, userId: number, cards: ShortlistedCard[],
): Promise<ConclaveShortlist> {
    const client = await pg.connect();
    const applicationNumbers = cards.map((card) => card.applicationNumber);
    try {
        await client.query("BEGIN");
        // Serialize confirmations for the same Conclave, including concurrent edits.
        await client.query(scope === "district"
            ? "SELECT id FROM public.districts WHERE id = $1 FOR UPDATE"
            : "SELECT id FROM public.states WHERE id = $1 FOR UPDATE", [scopeId]);
        const previous = await client.query<{ application_number: string }>(
            `SELECT application_number FROM public.conclave_shortlisted_candidates
             WHERE scope_type = $2 AND ${scope === "district" ? "district_id" : "state_id"} = $1`, [scopeId, scope],
        );
        const previousNumbers = new Set(previous.rows.map((row) => row.application_number));
        const selectionChanged = previousNumbers.size !== applicationNumbers.length ||
            applicationNumbers.some((number) => !previousNumbers.has(number));
        await client.query(
            `DELETE FROM public.conclave_shortlisted_candidates
             WHERE scope_type = $1::text
               AND CASE WHEN $1::text = 'district' THEN district_id = $2::bigint ELSE state_id = $2::bigint END
               AND NOT (application_number = ANY($3::text[]))`,
            [scope, scopeId, applicationNumbers],
        );
        const inserted = await client.query<{ id: string }>(
            `INSERT INTO public.conclave_shortlisted_candidates (
                scope_type, application_id, application_number, state_id, district_id,
                district_screening_score, state_screening_score, confirmed_by_user_id
             )
             SELECT $1::text, pa.id, pa.application_number, pa.state_id, pa.district_id,
                    CASE WHEN $1::text = 'district' THEN selected.score ELSE NULL END,
                    CASE WHEN $1::text = 'state' THEN selected.score ELSE NULL END, $3::bigint
             FROM unnest($4::text[], $5::numeric[]) AS selected(application_number, score)
             JOIN public.participant_applications pa
               ON pa.application_number = selected.application_number
             WHERE CASE WHEN $1::text = 'district' THEN pa.district_id = $2::bigint ELSE pa.state_id = $2::bigint END
             ON CONFLICT (application_id, scope_type) DO UPDATE SET
                application_number = EXCLUDED.application_number,
                state_id = EXCLUDED.state_id,
                district_id = EXCLUDED.district_id,
                district_screening_score = CASE WHEN EXCLUDED.scope_type = 'district'
                    THEN EXCLUDED.district_screening_score
                    ELSE conclave_shortlisted_candidates.district_screening_score END,
                state_screening_score = CASE WHEN EXCLUDED.scope_type = 'state'
                    THEN EXCLUDED.state_screening_score
                    ELSE conclave_shortlisted_candidates.state_screening_score END,
                confirmed_by_user_id = EXCLUDED.confirmed_by_user_id,
                confirmed_at = now()
             RETURNING id::text`,
            [scope, scopeId, userId, applicationNumbers, cards.map((card) => card.score)],
        );
        if (inserted.rows.length !== cards.length) throw new Error("Shortlist changed while it was being confirmed.");
        if (selectionChanged) {
            await client.query("SELECT pg_advisory_xact_lock(51782, hashtext('EASTERN_REGION'))");
            await client.query(
                `UPDATE public.conclave_shortlisted_candidates
                 SET ${scope === "district" ? "district_conclave_rank" : "state_conclave_rank"} = NULL,
                     region_shortlisted_at = NULL, region_shortlisted_by_user_id = NULL,
                     regional_conclave_score = NULL, regional_conclave_rank = NULL
                 WHERE scope_type = $2 AND ${scope === "district" ? "district_id" : "state_id"} = $1`, [scopeId, scope],
            );
            await client.query(
                `UPDATE public.conclave_shortlisted_candidates SET regional_conclave_rank = NULL
                 WHERE region_shortlisted_at IS NOT NULL`,
            );
        }
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
    const saved = await getConclaveShortlist(pg, scope, scopeId);
    if (!saved) throw new Error("Confirmed shortlist could not be read.");
    return saved;
}

export const getDistrictShortlist = (pg: DatabasePool, districtId: number) =>
    getConclaveShortlist(pg, "district", districtId);

export const getStateShortlist = (pg: DatabasePool, stateId: number) =>
    getConclaveShortlist(pg, "state", stateId);
