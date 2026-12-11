import type { DatabasePool } from "../admin/admin.service.js";
import { ConclaveResultError } from "./conclave-result.service.js";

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
    sourceRound: "screening" | "district" = "screening",
): Promise<ConclaveShortlist> {
    const client = await pg.connect();
    const applicationNumbers = cards.map((card) => card.applicationNumber);
    try {
        await client.query("BEGIN");
        // Serialize confirmations for the same Conclave, including concurrent edits.
        await client.query(scope === "district"
            ? "SELECT id FROM public.districts WHERE id = $1 FOR UPDATE"
            : "SELECT id FROM public.states WHERE id = $1 FOR UPDATE", [scopeId]);
        if (scope === "district") await client.query(
            "SELECT state.id FROM public.states state JOIN public.districts district ON district.state_id = state.id WHERE district.id = $1 FOR UPDATE OF state", [scopeId]);
        const previous = await client.query<{ application_number: string }>(
            `SELECT application_number FROM public.conclave_shortlisted_candidates
             WHERE scope_type = $2 AND ${scope === "district" ? "district_id" : "state_id"} = $1`, [scopeId, scope],
        );
        const previousNumbers = new Set(previous.rows.map((row) => row.application_number));
        const selectionChanged = previousNumbers.size !== applicationNumbers.length ||
            applicationNumbers.some((number) => !previousNumbers.has(number));
        if (selectionChanged) {
            const removedNumbers = [...previousNumbers].filter((number) => !applicationNumbers.includes(number));
            const delivered = await client.query<{
                removed_invited: boolean; any_invited: boolean; downstream_invited: boolean;
            }>(`
                SELECT EXISTS (
                    SELECT 1 FROM public.conclave_invitation_sends sends
                    JOIN public.conclave_invitation_send_applications selected ON selected.send_id = sends.id
                    WHERE sends.${scope === "district" ? "district_id" : "state_id"} = $1
                      AND selected.delivery_status = 'sent'
                      AND selected.application_number = ANY($2::text[])
                ) AS removed_invited,
                EXISTS (
                    SELECT 1 FROM public.conclave_invitation_sends sends
                    JOIN public.conclave_invitation_send_applications selected ON selected.send_id = sends.id
                    WHERE sends.${scope === "district" ? "district_id" : "state_id"} = $1
                      AND selected.delivery_status = 'sent'
                ) AS any_invited,
                EXISTS (
                    SELECT 1 FROM public.conclave_invitation_sends sends
                    JOIN public.conclave_invitation_send_applications selected ON selected.send_id = sends.id
                    JOIN public.participant_applications application
                      ON application.application_number = selected.application_number
                    WHERE selected.delivery_status = 'sent'
                      AND ${scope === "district"
                          ? `application.district_id = $1 AND
                             (sends.state_id = (SELECT state_id FROM public.districts WHERE id = $1)
                              OR sends.region_code IS NOT NULL)`
                          : "application.state_id = $1 AND sends.region_code IS NOT NULL"}
                ) AS downstream_invited`, [scopeId, removedNumbers]);
            if (delivered.rows[0]?.removed_invited) {
                throw new ConclaveResultError("An applicant who received an invitation cannot be removed from this shortlist without reconciling that invitation.");
            }
            if (delivered.rows[0]?.downstream_invited) {
                throw new ConclaveResultError("Next-round invitations have been delivered. Reconcile those participants before changing this shortlist.");
            }
            if (delivered.rows[0]?.any_invited) {
                const progress = await client.query<{ exists: boolean }>(`
                    SELECT EXISTS (
                        SELECT 1 FROM public.conclave_shortlisted_candidates candidate
                        WHERE candidate.scope_type = $2 AND candidate.${scope === "district" ? "district_id" : "state_id"} = $1
                          AND ${scope === "district"
                              ? `(candidate.district_conclave_score IS NOT NULL OR candidate.district_conclave_rank IS NOT NULL
                                  OR candidate.state_shortlisted_at IS NOT NULL OR candidate.region_shortlisted_at IS NOT NULL)`
                              : `(candidate.state_conclave_score IS NOT NULL OR candidate.state_conclave_rank IS NOT NULL
                                  OR candidate.region_shortlisted_at IS NOT NULL)`}
                    ) ${scope === "district" ? `OR EXISTS (
                        SELECT 1 FROM public.conclave_shortlisted_candidates candidate
                        WHERE candidate.scope_type = 'state' AND candidate.source_round = 'district' AND candidate.district_id = $1
                    )` : ""} AS exists`, [scopeId, scope]);
                if (progress.rows[0]?.exists) {
                    throw new ConclaveResultError("Conclave results or next-round selections exist. Reconcile them before changing an invited shortlist.");
                }
            }
            await client.query("SELECT pg_advisory_xact_lock(51782, hashtext('EASTERN_REGION'))");
            if (scope === "district") {
                await client.query(`DELETE FROM public.conclave_shortlisted_candidates
                    WHERE scope_type = 'state' AND source_round = 'district' AND district_id = $1`, [scopeId]);
            }
        }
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
                district_screening_score, state_screening_score, source_round, source_score, confirmed_by_user_id
             )
             SELECT $1::text, pa.id, pa.application_number, pa.state_id, pa.district_id,
                    CASE WHEN $1::text = 'district' THEN selected.score ELSE NULL END,
                    CASE WHEN $1::text = 'state' AND $6::text = 'screening' THEN selected.score ELSE NULL END,
                    $6::text, selected.score, $3::bigint
             FROM unnest($4::text[], $5::numeric[]) AS selected(application_number, score)
             JOIN public.participant_applications pa
               ON pa.application_number = selected.application_number
             WHERE CASE WHEN $1::text = 'district' THEN pa.district_id = $2::bigint ELSE pa.state_id = $2::bigint END
               AND ($6::text <> 'district' OR EXISTS (
                   SELECT 1 FROM public.conclave_shortlisted_candidates district_candidate
                   WHERE district_candidate.application_id = pa.id
                     AND district_candidate.scope_type = 'district'
                     AND district_candidate.state_shortlisted_at IS NOT NULL
                     AND district_candidate.district_conclave_rank IS NOT NULL))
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
                source_round = EXCLUDED.source_round,
                source_score = EXCLUDED.source_score,
                confirmed_by_user_id = EXCLUDED.confirmed_by_user_id,
                confirmed_at = now()
             RETURNING id::text`,
            [scope, scopeId, userId, applicationNumbers, cards.map((card) => card.score), sourceRound],
        );
        if (inserted.rows.length !== cards.length) throw new ConclaveResultError("Shortlist changed while it was being confirmed.");
        if (selectionChanged) {
            await client.query(
                `UPDATE public.conclave_shortlisted_candidates
                 SET ${scope === "district" ? "district_conclave_score = NULL, district_conclave_rank = NULL, state_shortlisted_at = NULL, state_shortlisted_by_user_id = NULL" : "state_conclave_score = NULL, state_conclave_rank = NULL"},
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
