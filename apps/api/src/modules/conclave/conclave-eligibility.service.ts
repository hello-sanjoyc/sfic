import type { AdminAccessContext } from "../admin/admin.model.js";
import { appendApplicationScopeCondition, type DatabasePool } from "../admin/admin.service.js";

export async function countEligibleForShortlisting(
    pg: DatabasePool,
    access: AdminAccessContext,
    level: "District" | "State",
    stateId: number,
    districtId: number | null,
) {
    const values: unknown[] = [level, stateId];
    const conditions = [
        "pa.status = 'submitted'",
        "evaluation.level = $1",
        "pa.state_id = $2",
        "evaluation.status IN ('submitted', 'auto_submitted')",
        "evaluation.recommendation = 'Recommend'",
    ];
    if (districtId !== null) {
        values.push(districtId);
        conditions.push(`pa.district_id = $${values.length}`);
    }
    appendApplicationScopeCondition(conditions, values, access, "pa");
    const result = await pg.query<{ count: string }>(
        `SELECT COUNT(DISTINCT pa.id)::text AS count
         FROM public.participant_applications pa
         JOIN public.jury_evaluations evaluation ON evaluation.application_id = pa.id
         WHERE ${conditions.join(" AND ")}`,
        values,
    );
    return Number(result.rows[0]?.count ?? 0);
}
