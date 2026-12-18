import type { FastifyReply, FastifyRequest } from "fastify";
import { sendError, sendSuccess } from "../common/api-response.js";
import { regionConclaveCandidatesSql, regionStates } from "../conclave/conclave-region-result.service.js";
import type { AuthenticatedJuryRequest } from "./jury-auth.js";

export type Pool = {
    query: <T = Record<string, unknown>>(
        text: string,
        values?: unknown[],
    ) => Promise<{ rows: T[] }>;
};

type JuryScopeRow = {
    district_id: string | null;
    district_name: string | null;
    id: string;
    is_active: boolean;
    scope: "State" | "District" | "Region";
    state_id: string | null;
    state_name: string;
};

type CountRow = { count: string; key: string; label: string };

// District and State juries review submitted applications in their assigned
// categories. Region juries view the eligible Region Conclave roster in their
// assigned categories. District/State bind location and categories as $1-$3;
// Region binds the state names and categories as $1-$2.
export const JURY_SCOPE_SQL = `
    pa.status = 'submitted'
    AND pa.state_id = $1
    AND ($2::bigint IS NULL OR pa.district_id = $2)
    AND pa.challenge_category_id = ANY($3::bigint[])
`;

const REGION_JURY_SCOPE_SQL = `
    pa.challenge_category_id = ANY($2::bigint[])
    AND EXISTS (
        SELECT 1 FROM (${regionConclaveCandidatesSql("$1")}) region_candidate
        WHERE region_candidate.application_id = pa.id
    )
`;

export function juryApplicationScopeSql(scope: JuryScopeRow["scope"]) {
    if (scope === "Region") return REGION_JURY_SCOPE_SQL;
    if (scope !== "State") return JURY_SCOPE_SQL;
    return `${JURY_SCOPE_SQL}
        AND EXISTS (
            SELECT 1 FROM public.conclave_shortlisted_candidates shortlisted
            WHERE shortlisted.application_id = pa.id
              AND shortlisted.state_id = $1
              AND shortlisted.scope_type = 'state'
        )`;
}

// An evaluation already in progress must remain reachable if the State
// Conclave shortlist changes; the jury cannot begin another until it is closed.
export function juryApplicationDetailScopeSql(scope: JuryScopeRow["scope"]) {
    if (scope === "Region") return REGION_JURY_SCOPE_SQL;
    if (scope !== "State") return JURY_SCOPE_SQL;
    return `${JURY_SCOPE_SQL}
        AND (
            EXISTS (
                SELECT 1 FROM public.conclave_shortlisted_candidates shortlisted
                WHERE shortlisted.application_id = pa.id
                  AND shortlisted.state_id = $1
                  AND shortlisted.scope_type = 'state'
            ) OR EXISTS (
                SELECT 1 FROM public.jury_evaluations current_evaluation
                WHERE current_evaluation.application_id = pa.id
                  AND current_evaluation.jury_profile_id = $5
                  AND current_evaluation.level = 'State'
                  AND current_evaluation.status = 'in_progress'
            )
        )`;
}

export async function loadJuryScope(pg: Pool, juryId: number) {
    const juryResult = await pg.query<JuryScopeRow>(
        `SELECT jp.id::text, jp.scope, jp.is_active, jp.state_id::text, jp.district_id::text,
                COALESCE(s.name_en, 'Eastern Region') AS state_name, d.name_en AS district_name
         FROM public.jury_profiles jp
         LEFT JOIN public.states s ON s.id = jp.state_id
         LEFT JOIN public.districts d ON d.id = jp.district_id
         WHERE jp.id = $1`,
        [juryId],
    );
    const jury = juryResult.rows[0];
    if (!jury || !jury.is_active) return null;

    const categoryResult = await pg.query<{ id: string; name: string }>(
        `SELECT cc.id::text, cc.name_en AS name
         FROM public.jury_profile_categories jpc
         JOIN public.challenge_categories cc ON cc.id = jpc.challenge_category_id
         WHERE jpc.jury_profile_id = $1
         ORDER BY cc.sort_order, cc.name_en`,
        [juryId],
    );

    return {
        categories: categoryResult.rows.map((row) => row.name),
        jury,
        values: [
            jury.state_id ? Number(jury.state_id) : null,
            jury.district_id ? Number(jury.district_id) : null,
            categoryResult.rows.map((row) => Number(row.id)),
        ] as unknown[],
    };
}

async function getJuryDashboard(request: FastifyRequest, reply: FastifyReply) {
    if (!request.server.hasDecorator("pg")) {
        return sendError(request, reply, {
            messageKey: "databaseNotConfigured",
            statusCode: 503,
        });
    }

    const pg = (request.server as unknown as { pg: Pool }).pg;
    const juryId = Number((request as AuthenticatedJuryRequest).jury.sub);

    const loaded = await loadJuryScope(pg, juryId);

    if (!loaded) {
        return sendError(request, reply, {
            message: "Jury profile was not found.",
            statusCode: 404,
        });
    }

    const { categories, jury, values: scopeValues } = loaded;
    const dashboardScopeSql = jury.scope === "Region"
        ? `pa.challenge_category_id = ANY($1::bigint[])
           AND EXISTS (
               SELECT 1 FROM (${regionConclaveCandidatesSql("$2")}) region_candidate
               WHERE region_candidate.application_id = pa.id
           )`
        : juryApplicationScopeSql(jury.scope);
    const dashboardValues = jury.scope === "Region"
        ? [scopeValues[2], regionStates]
        : scopeValues;
    const [summary, breakdown, organisationTypes] =
        await Promise.all([
            pg.query<{ this_week: string; total: string }>(
                `SELECT COUNT(*)::text AS total,
                        COUNT(*) FILTER (
                            WHERE pa.submitted_at >= date_trunc('week', NOW())
                        )::text AS this_week
                 FROM public.participant_applications pa
                 WHERE ${dashboardScopeSql}`,
                dashboardValues,
            ),
            pg.query<{
                junior: string;
                open: string;
                single: string;
                team: string;
            }>(
                `SELECT
                    COUNT(*) FILTER (WHERE UPPER(TRIM(pc.code)) = 'JUNIOR')::text AS junior,
                    COUNT(*) FILTER (WHERE UPPER(TRIM(pc.code)) = 'OPEN')::text AS open,
                    COUNT(*) FILTER (WHERE pa.participation_mode = 'Individual')::text AS single,
                    COUNT(*) FILTER (WHERE pa.participation_mode = 'Team')::text AS team
                 FROM public.participant_applications pa
                 LEFT JOIN public.participant_categories pc
                    ON pc.id = pa.participant_category_id
                 WHERE ${dashboardScopeSql}`,
                dashboardValues,
            ),
            pg.query<CountRow>(
                `WITH target_organisation_types(key, participant_category_code, institute_type_name, label, sort_order) AS (
                    VALUES
                        ('juniorSchool', 'JUNIOR', 'School', 'School', 1),
                        ('juniorIti', 'JUNIOR', 'ITI', 'ITI', 2),
                        ('juniorDiploma', 'JUNIOR', 'Diploma', 'Diploma', 3),
                        ('juniorUndergraduate', 'JUNIOR', 'Undergraduate', 'Undergraduate', 4),
                        ('openGraduate', 'OPEN', 'Graduate', 'Graduate', 5),
                        ('openProfessional', 'OPEN', 'Professional', 'Professional', 6),
                        ('openStartup', 'OPEN', 'Startup', 'Startup', 7),
                        ('openCommunityGroup', 'OPEN', 'Community Group', 'Community Group', 8),
                        ('openGovernmentFunded', 'OPEN', 'Government / Government Funded', 'Government / Government Funded', 9)
                 )
                 SELECT t.key, t.label, COUNT(pa.id)::text AS count
                 FROM target_organisation_types t
                 LEFT JOIN public.participant_categories pc
                    ON UPPER(TRIM(pc.code)) = t.participant_category_code
                 LEFT JOIN public.institute_types it
                    ON LOWER(TRIM(it.name_en)) = LOWER(TRIM(t.institute_type_name))
                 LEFT JOIN public.participant_applications pa
                    ON pa.participant_category_id = pc.id
                    AND pa.institute_type_id = it.id
                    AND ${dashboardScopeSql}
                 GROUP BY t.key, t.label, t.sort_order
                 ORDER BY t.sort_order`,
                dashboardValues,
            ),
        ]);

    const total = Number(summary.rows[0]?.total ?? 0);
    const thisWeek = Number(summary.rows[0]?.this_week ?? 0);
    const modes = breakdown.rows[0];

    return sendSuccess(request, reply, {
        data: {
            cards: [
                {
                    count: total,
                    detail: jury.scope === "Region"
                        ? "Selected for the Region Conclave"
                        : `+${thisWeek} this week`,
                    key: "totalApplications",
                    label: jury.scope === "Region" ? "Region Conclave Participants" : "Total Applications",
                },
                {
                    count: Number(modes?.junior ?? 0),
                    detail: "Participant Category",
                    key: "junior",
                    label: "Junior",
                },
                {
                    count: Number(modes?.open ?? 0),
                    detail: "Participant Category",
                    key: "open",
                    label: "Open",
                },
                {
                    count: Number(modes?.single ?? 0),
                    detail: "Participation Mode",
                    key: "single",
                    label: "Individual",
                },
                {
                    count: Number(modes?.team ?? 0),
                    detail: "Participation Mode",
                    key: "team",
                    label: "Team",
                },
            ],
            organisationTypes: organisationTypes.rows.map((row) => ({
                count: Number(row.count),
                key: row.key,
                label: row.label,
            })),
            scope: {
                categories,
                district: jury.district_name,
                scope: jury.scope,
                state: jury.state_name,
            },
        },
        message: "Jury dashboard fetched.",
    });
}

export const juryDashboardController = { getJuryDashboard };
