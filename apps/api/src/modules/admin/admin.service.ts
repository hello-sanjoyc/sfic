import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import { isAbsolute, relative, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { PoolClient, QueryResultRow } from "pg";
import { getApiContent } from "../../content/index.js";
import { emailService } from "../email/email.service.js";
import { juryEvaluationStartDate, juryStateCode } from "../common/jury-stage.js";
import type {
    AdminApplicationDocumentDownload,
    AdminApplicationDetails,
    AdminApplicationsResult,
    AdminAccessContext,
    AdminDashboardChallengeCategoryCountsResult,
    AdminDashboardCountsResult,
    AdminDashboardDistrictCountsResult,
    AdminDashboardJuryCategoryEvaluationResult,
    AdminDashboardOrganisationTypeCountsResult,
    AdminEmailNotification,
    AdminEmailNotificationAnalyticsResult,
    AdminEmailNotificationDetailsResult,
    AdminEmailNotificationRecipient,
    AdminEmailNotificationRecipientsResult,
    AdminEmailNotificationsResult,
    AdminLanguage,
    AdminManagedUser,
    AdminManagedUsersResult,
    AdminPageViewAnalyticsResult,
    AdminRbacRule,
    AdminServerHealthResult,
    AdminSettingsChallengeCategory,
    AdminSettingsConfiguration,
    AdminSettingsConfigurationType,
    AdminSettingsDistrict,
    AdminSettingsInstituteType,
    AdminSettingsNamedItem,
    AdminSettingsParticipantCategory,
    AdminSettingsState,
    AdminSettingsUserRole,
    AdminUser,
    DeleteAdminApplicationDocumentResult,
    DeleteAdminApplicationResult,
    CreateAdminEmailNotificationInput,
    RequestAdminLoginCodeInput,
    RequestAdminLoginCodeResult,
    UpsertAdminSettingsItemInput,
    UpsertAdminManagedUserInput,
    UpdateAdminApplicationInput,
    UpdateAdminApplicationResult,
    VerifyAdminLoginInput,
    VerifyAdminLoginResult,
} from "./admin.model.js";

export type DatabaseClient = {
    query<T extends QueryResultRow = QueryResultRow>(
        text: string,
        values?: readonly unknown[],
    ): Promise<{ rows: T[] }>;
};

export type DatabasePool = DatabaseClient & {
    connect(): Promise<PoolClient>;
};

export class AdminRuleError extends Error {
    statusCode: number;

    constructor(message: string, statusCode = 400) {
        super(message);
        this.name = "AdminRuleError";
        this.statusCode = statusCode;
    }
}

const apiPackageRoot = resolve(__dirname, "../../..");

type AdminUserRow = {
    analytics_access?: string | null;
    applications_access?: string | null;
    district_id: string | null;
    email: string;
    fullname: string;
    id: string;
    is_active?: boolean;
    mobile: string;
    role: string;
    scope?: string | null;
    settings_access?: string | null;
    state_id: string | null;
    users_access?: string | null;
};

type AdminManagedUserRow = {
    created_at: Date | string;
    district_id: string | null;
    email: string;
    fullname: string;
    id: string;
    is_active: boolean;
    mobile: string;
    role: string;
    state_id: string | null;
    total_count?: string;
    updated_at: Date | string;
};

type AdminEmailNotificationRow = {
    body: string;
    created_at: Date | string;
    created_by_user_id: string;
    delivered_count: string | null;
    delivery_mode: "immediate" | "scheduled";
    failed_count: string;
    id: string;
    mode: "individual" | "bulk";
    name: string | null;
    processing_count: string;
    queued_count: string;
    reply_to_email: string;
    scheduled_for: Date | string | null;
    sender_name: string;
    sent_count: string;
    skipped_count: string;
    status: AdminEmailNotification["status"];
    subject: string;
    total_count?: string;
    total_recipients: string;
    updated_at: Date | string;
};

type AdminEmailNotificationRecipientRow = {
    attempt_count: string;
    delivery_status: AdminEmailNotificationRecipient["deliveryStatus"];
    email: string;
    failure_reason: string | null;
    id: string;
    last_attempt_at: Date | string | null;
    recipient_name: string | null;
    total_count?: string;
};

type AdminRbacRuleRow = QueryResultRow & {
    analytics_access: string;
    applications_access: string;
    created_at: Date | string;
    description: string;
    id: string | number;
    is_active: boolean;
    role: string;
    scope: string;
    scope_notes: string[];
    settings_access: string;
    updated_at: Date | string;
    users_access: string;
};

type ApplicationSummaryCountRow = {
    this_week: string;
    total: string;
};

type PageViewAnalyticsRow = {
    average_time_seconds: string;
    total_page_views: string;
    unique_visits: string;
};

type PageViewAnalyticsTrendRow = {
    analytics_date: Date | string;
    page_views: string;
    unique_visits: string;
};

type StateApplicationCountRow = {
    count: string;
    key: "bihar" | "jharkhand" | "westBengal";
    label: string;
};

type ParticipantCategoryCountRow = {
    count: string;
    key: "junior" | "open";
    label: string;
};

type ParticipationModeCountRow = {
    count: string;
    key: "single" | "team";
    label: string;
};

type OrganisationTypeCountRow = {
    count: string;
    key:
        | "juniorDiploma"
        | "juniorIti"
        | "juniorSchool"
        | "juniorUndergraduate"
        | "openCommunityGroup"
        | "openGraduate"
        | "openGovernmentFunded"
        | "openProfessional"
        | "openStartup";
    label: string;
};

type ChallengeCategoryCountRow = {
    bihar_count: string;
    count: string;
    district_count: string;
    jharkhand_count: string;
    key: string;
    label: string;
    region_count: string;
    state_count: string;
    west_bengal_count: string;
};

type DistrictApplicationCountRow = {
    count: string;
    district_id: string;
    district_name: string;
    evaluated: string;
    on_evaluation: string;
    recommended: string;
    rejected: string;
    reviewed: string;
    state_id: string;
    state_name: string;
    viewed: string;
};

type ApplicationDetailsRow = {
    application: AdminApplicationDetails;
    total_count: string;
};

type ApplicationDocumentDownloadRow = {
    file_size_bytes: string;
    mime_type: string;
    original_file_name: string;
    storage_key: string;
};

type DeletedApplicationRow = {
    application_number: string;
    id: string;
};

type DeletedApplicationDocumentRow = {
    file_size_bytes: string;
    mime_type: string;
    original_file_name: string;
    storage_key: string;
};

type AdminApplicationSortKey =
    | "createdAt"
    | "number"
    | "review"
    | "state"
    | "status"
    | "submittedAt"
    | "title";

type AdminApplicationQueryOptions = {
    access?: AdminAccessContext;
    applicationId?: number;
    includeIncomplete?: boolean;
    page?: number;
    pageSize?: number;
    search?: string;
    sortBy?: AdminApplicationSortKey;
    sortDirection?: "asc" | "desc";
    status?: string;
};

type AdminManagedUserQueryOptions = {
    access?: AdminAccessContext;
    page?: number;
    pageSize?: number;
    search?: string;
};

const languageCodes = new Set(["bn", "en", "hi"]);
const applicationSortExpressions = {
    createdAt: "pa.created_at",
    number: "pa.application_number",
    review: `(
        SELECT COUNT(*)::integer
        FROM public.application_team_members sort_atm
        WHERE sort_atm.application_id = pa.id
    )`,
    state: "COALESCE(s.name_en, '')",
    status: "pa.status",
    submittedAt: "pa.submitted_at",
    title: "COALESCE(c.title_en, cc.name_en, pa.proposed_solution, p.full_name, '')",
} satisfies Record<AdminApplicationSortKey, string>;

const applicationStatuses = new Set([
    "draft",
    "email_verification",
    "profile_completion",
    "proposal_submission",
    "submitted",
    "withdrawn",
]);
const incompleteListingStatuses = [
    "draft",
    "email_verification",
    "profile_completion",
    "proposal_submission",
    "submitted",
];
const rbacAccessValues =new Set(["Full Access", "View Only", "No Access"]);
const rbacScopeValues = new Set(["Application", "Region", "State", "District"]);
const hiddenAdminUserEmail = "sany.chowdhury@gmail.com";
const hiddenAdminUserMobile = "9830799651";

function hasScopedStateAccess(access?: AdminAccessContext) {
    const scope = access?.scope?.trim().toLowerCase();
    return (
        scope === "state" ||
        scope === "assigned state" ||
        access?.role === "ADMIN_STATE" ||
        access?.role === "JURY_STATE"
    );
}

function hasScopedDistrictAccess(access?: AdminAccessContext) {
    const scope = access?.scope?.trim().toLowerCase();
    return (
        scope === "district" ||
        scope === "assigned district" ||
        access?.role === "ADMIN_DISTRICT" ||
        access?.role === "JURY_DISTRICT"
    );
}

function hasRegionalAccess(access?: AdminAccessContext) {
    const scope = access?.scope?.trim().toLowerCase();
    return (
        scope === "region" ||
        scope === "regional" ||
        access?.role === "ADMIN_REGION"
    );
}

function isSuperAdmin(access?: AdminAccessContext) {
    return access?.role?.trim().toUpperCase().replace(/[\s-]+/g, "_") === "SUPERADMIN";
}

function assertSuperAdmin(access?: AdminAccessContext) {
    if (isSuperAdmin(access)) return;
    throw new AdminRuleError("Only SUPERADMIN can edit or delete applications.", 403);
}

type CpuSnapshot = {
    idle: number;
    total: number;
};

function roundTo(value: number, decimals = 2) {
    const factor = 10 ** decimals;
    return Math.round(value * factor) / factor;
}

function bytesToGB(value: number) {
    return roundTo(value / 1024 / 1024 / 1024);
}

function kibToGB(value: number) {
    return roundTo(value / 1024 / 1024);
}

function getCpuSnapshot(): CpuSnapshot {
    return os.cpus().reduce<CpuSnapshot>(
        (snapshot, cpu) => {
            const total = Object.values(cpu.times).reduce(
                (sum, time) => sum + time,
                0,
            );

            return {
                idle: snapshot.idle + cpu.times.idle,
                total: snapshot.total + total,
            };
        },
        { idle: 0, total: 0 },
    );
}

async function getCpuUsagePercent() {
    const start = getCpuSnapshot();
    await delay(100);
    const end = getCpuSnapshot();
    const idle = end.idle - start.idle;
    const total = end.total - start.total;

    if (total <= 0) return 0;

    return roundTo(((total - idle) / total) * 100);
}

function execFileAsync(command: string, args: string[]) {
    return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
        execFile(command, args, (error, stdout, stderr) => {
            if (error) {
                reject(error);
                return;
            }

            resolve({ stdout, stderr });
        });
    });
}

function fallbackOsInfo() {
    return {
        osName: os.type(),
        osVersion: os.release(),
    };
}

async function getMacOsInfo() {
    const [nameResult, versionResult] = await Promise.all([
        execFileAsync("sw_vers", ["-productName"]),
        execFileAsync("sw_vers", ["-productVersion"]),
    ]);

    return {
        osName: nameResult.stdout.trim() || "macOS",
        osVersion: versionResult.stdout.trim() || os.release(),
    };
}

async function getLinuxOsInfo() {
    const content = await readFile("/etc/os-release", "utf8");
    const values = new Map(
        content
            .split(/\r?\n/)
            .map((line) => line.match(/^([A-Z_]+)=(.*)$/))
            .filter((match): match is RegExpMatchArray => Boolean(match))
            .map((match) => [
                match[1],
                match[2].replace(/^"|"$/g, "").replace(/\\"/g, '"'),
            ]),
    );

    return {
        osName: values.get("NAME") || "Linux",
        osVersion: values.get("VERSION_ID") || values.get("VERSION") || os.release(),
    };
}

async function getOsInfo() {
    try {
        if (os.platform() === "darwin") return await getMacOsInfo();
        if (os.platform() === "linux") return await getLinuxOsInfo();
    } catch {
        return fallbackOsInfo();
    }

    return fallbackOsInfo();
}

async function getDiskHealth(): Promise<AdminServerHealthResult["disk"]> {
    const { stdout } = await execFileAsync("df", ["-kP", "/"]);
    const values = stdout.trim().split(/\r?\n/).at(-1)?.trim().split(/\s+/) ?? [];
    const totalKib = Number(values[1]);
    const availableKib = Number(values[3]);

    if (
        !Number.isFinite(totalKib) ||
        !Number.isFinite(availableKib) ||
        totalKib <= 0
    ) {
        throw new AdminRuleError("Server disk health could not be read.", 500);
    }

    const usedKib = totalKib - availableKib;
    const totalGB = kibToGB(totalKib);
    const usedGB = kibToGB(usedKib);
    const availableGB = kibToGB(availableKib);

    return {
        path: "/",
        totalGB,
        usedGB,
        freeGB: roundTo(totalGB - usedGB),
        availableGB,
        usagePercent: roundTo((usedKib / totalKib) * 100),
    };
}

function getUploadRoot() {
    return process.env.UPLOAD_DIR ?? process.env.LOCAL_STORAGE_DIR ?? "uploads";
}

function getUploadRootPath() {
    const configuredRoot = getUploadRoot();
    return isAbsolute(configuredRoot)
        ? configuredRoot
        : resolve(apiPackageRoot, configuredRoot);
}

function displayPathFromApiRoot(path: string) {
    const relativePath = relative(apiPackageRoot, path);

    if (!relativePath || relativePath.startsWith("..")) return path;

    return `./${relativePath}`;
}

async function getDirectoryStats(path: string): Promise<{
    fileCount: number;
    sizeBytes: number;
}> {
    let fileCount = 0;
    let sizeBytes = 0;
    const entries = await readdir(path, { withFileTypes: true });

    await Promise.all(
        entries.map(async (entry) => {
            const entryPath = resolve(path, entry.name);

            if (entry.isDirectory()) {
                const nested = await getDirectoryStats(entryPath);
                fileCount += nested.fileCount;
                sizeBytes += nested.sizeBytes;
                return;
            }

            if (!entry.isFile()) return;

            const entryStat = await stat(entryPath);
            fileCount += 1;
            sizeBytes += entryStat.size;
        }),
    );

    return { fileCount, sizeBytes };
}

async function getUploadsHealth(): Promise<AdminServerHealthResult["uploads"]> {
    const uploadRoot = getUploadRootPath();
    const displayPath = displayPathFromApiRoot(uploadRoot);

    try {
        const uploadStats = await getDirectoryStats(uploadRoot);

        return {
            path: displayPath,
            sizeBytes: uploadStats.sizeBytes,
            sizeGB: bytesToGB(uploadStats.sizeBytes),
            fileCount: uploadStats.fileCount,
        };
    } catch {
        return {
            path: displayPath,
            sizeBytes: 0,
            sizeGB: 0,
            fileCount: 0,
        };
    }
}

async function getServerHealth(
    access?: AdminAccessContext,
): Promise<AdminServerHealthResult> {
    assertSuperAdmin(access);

    const totalMemory = os.totalmem();
    const freeMemory = os.freemem();
    const usedMemory = totalMemory - freeMemory;
    const [cpuUsagePercent, disk, osInfo, uploads] = await Promise.all([
        getCpuUsagePercent(),
        getDiskHealth(),
        getOsInfo(),
        getUploadsHealth(),
    ]);

    return {
        success: true,
        timestamp: new Date().toISOString(),
        server: {
            hostname: os.hostname(),
            osName: osInfo.osName,
            osVersion: osInfo.osVersion,
            platform: os.platform(),
            architecture: os.arch(),
            release: os.release(),
            uptimeSeconds: Math.floor(os.uptime()),
        },
        cpu: {
            cores: os.cpus().length,
            usagePercent: cpuUsagePercent,
            loadAverage: os.loadavg().map((value) => roundTo(value)),
        },
        memory: {
            totalGB: bytesToGB(totalMemory),
            usedGB: bytesToGB(usedMemory),
            freeGB: bytesToGB(freeMemory),
            usagePercent: roundTo((usedMemory / totalMemory) * 100),
        },
        disk,
        uploads,
    };
}

function maskEmail(value: unknown) {
    if (typeof value !== "string" || !value.trim()) return value;
    const [local = "", domain = ""] = value.trim().split("@");
    if (!domain) return "xxx@xxx.com";
    const extensionStart = domain.lastIndexOf(".");
    const extension = extensionStart >= 0 ? domain.slice(extensionStart) : ".com";
    const prefix = local.slice(0, 3) || "xxx";
    return `${prefix}xxx@xxx${extension}`;
}

function maskPhone(value: unknown) {
    if (typeof value !== "string" || !value.trim()) return value;
    const digits = value.replace(/\D/g, "");
    if (digits.length >= 7) return `${digits.slice(0, 2)}xxx${digits.slice(5, 7)}xxx`;
    return `${digits.slice(0, 2)}xxx`;
}

function maskSensitiveApplicationData(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map((item) => maskSensitiveApplicationData(item));
    }

    if (!value || typeof value !== "object") return value;

    const masked: Record<string, unknown> = {};
    for (const [key, fieldValue] of Object.entries(value)) {
        if (key === "email") {
            masked[key] = maskEmail(fieldValue);
        } else if (key === "mobile" || key === "phone") {
            masked[key] = maskPhone(fieldValue);
        } else {
            masked[key] = maskSensitiveApplicationData(fieldValue);
        }
    }

    return masked;
}

function appendUserScopeCondition(
    conditions: string[],
    params: unknown[],
    access?: AdminAccessContext,
) {
    if (hasScopedDistrictAccess(access)) {
        params.push(access?.stateId, access?.districtId);
        conditions.push(
            `state_id = $${params.length - 1} AND district_id = $${params.length}`,
        );
        return;
    }

    if (hasScopedStateAccess(access)) {
        params.push(access?.stateId);
        conditions.push(`state_id = $${params.length}`);
        return;
    }

    if (hasRegionalAccess(access)) {
        conditions.push(`
            state_id IN (
                SELECT id
                FROM public.states
                WHERE LOWER(TRIM(name_en)) IN ('west bengal', 'bihar', 'jharkhand')
            )
        `);
    }
}

export function appendApplicationScopeCondition(
    conditions: string[],
    params: unknown[],
    access?: AdminAccessContext,
    alias = "pa",
) {
    if (hasScopedDistrictAccess(access)) {
        params.push(access?.stateId, access?.districtId);
        conditions.push(
            `${alias}.state_id = $${params.length - 1} AND ${alias}.district_id = $${params.length}`,
        );
        return;
    }

    if (hasScopedStateAccess(access)) {
        params.push(access?.stateId);
        conditions.push(`${alias}.state_id = $${params.length}`);
        return;
    }

    if (hasRegionalAccess(access)) {
        conditions.push(`
            ${alias}.state_id IN (
                SELECT id
                FROM public.states
                WHERE LOWER(TRIM(name_en)) IN ('west bengal', 'bihar', 'jharkhand')
            )
        `);
    }
}

function applicationScopeAndSql(
    access: AdminAccessContext | undefined,
    alias: string,
    filterStateId?: number,
    filterDistrictId?: number,
) {
    const values: unknown[] = [];
    const conditions: string[] = [];
    appendApplicationScopeCondition(conditions, values, access, alias);

    if (filterStateId) {
        values.push(filterStateId);
        conditions.push(`${alias}.state_id = $${values.length}`);
    }
    if (filterDistrictId) {
        values.push(filterDistrictId);
        conditions.push(`${alias}.district_id = $${values.length}`);
    }

    return {
        sql: conditions.length ? `AND ${conditions.join(" AND ")}` : "",
        values,
    };
}

function assertUserWithinScope(
    access: AdminAccessContext | undefined,
    values: { districtId?: number | null; stateId?: number | null },
) {
    if (hasScopedDistrictAccess(access)) {
        if (
            values.stateId !== access?.stateId ||
            values.districtId !== access?.districtId
        ) {
            throw new AdminRuleError("Access is not available for this district.", 403);
        }
        return;
    }

    if (hasScopedStateAccess(access) && values.stateId !== access?.stateId) {
        throw new AdminRuleError("Access is not available for this state.", 403);
    }
}

function assertCanWriteManagedUserRole(
    access: AdminAccessContext | undefined,
    role?: string,
) {
    if (!role) return;

    if (access?.role === "SUPERADMIN") return;

    if (hasRegionalAccess(access)) {
        if (role !== "ADMIN_STATE") {
            throw new AdminRuleError(
                "Region Admin can create or update State Admin users only.",
                403,
            );
        }
        return;
    }

    if (hasScopedStateAccess(access)) {
        if (role !== "ADMIN_DISTRICT") {
            throw new AdminRuleError(
                "State Admin can create or update District Admin users only.",
                403,
            );
        }
        return;
    }

    if (hasScopedDistrictAccess(access)) {
        throw new AdminRuleError("District Admin cannot manage users.", 403);
    }
}

async function assertRegionalUserScope(
    pg: DatabasePool,
    access: AdminAccessContext | undefined,
    stateId?: number | null,
) {
    if (!hasRegionalAccess(access) || stateId === undefined) return;

    if (stateId === null) {
        throw new AdminRuleError("Access is not available for this region.", 403);
    }

    const result = await pg.query<{ id: string }>(
        `
        SELECT id::text
        FROM public.states
        WHERE id = $1
          AND LOWER(TRIM(name_en)) IN ('west bengal', 'bihar', 'jharkhand')
        LIMIT 1
        `,
        [stateId],
    );

    if (!result.rows[0]) {
        throw new AdminRuleError("Access is not available for this region.", 403);
    }
}

function hiddenAdminUserCondition(emailParamIndex: number, mobileParamIndex: number) {
    return `
    NOT (
        LOWER(email::text) = LOWER($${emailParamIndex})
        AND mobile = $${mobileParamIndex}
    )
`;
}

function isReservedAdminUserValue(input: { email?: string; mobile?: string }) {
    return (
        input.email?.toLowerCase() === hiddenAdminUserEmail ||
        input.mobile === hiddenAdminUserMobile
    );
}

type ApplicationUpdateField = {
    column: string;
    normalize: (value: unknown) => null | number | string;
    nullable: boolean;
};

const applicationUpdateFields: Record<string, ApplicationUpdateField> = {
    challengeCategoryId: {
        column: "challenge_category_id",
        normalize: normalizeNullablePositiveInteger,
        nullable: true,
    },
    challengeId: {
        column: "challenge_id",
        normalize: normalizePositiveInteger,
        nullable: false,
    },
    districtId: {
        column: "district_id",
        normalize: normalizeNullablePositiveInteger,
        nullable: true,
    },
    formLanguage: {
        column: "form_language",
        normalize: normalizeApplicationLanguage,
        nullable: false,
    },
    participationMode: {
        column: "participation_mode",
        normalize: normalizeParticipationMode,
        nullable: false,
    },
    status: {
        column: "status",
        normalize: normalizeApplicationStatus,
        nullable: false,
    },
    submittedAt: {
        column: "submitted_at",
        normalize: normalizeNullableTimestamp,
        nullable: true,
    },
    teamLeadTeamMemberId: {
        column: "team_lead_team_member_id",
        normalize: normalizeNullablePositiveInteger,
        nullable: true,
    },
};

const applicationProfileUpdateFields: Record<string, ApplicationUpdateField> = {
    address: {
        column: "address",
        normalize: normalizeNullableString,
        nullable: true,
    },
    city: {
        column: "city",
        normalize: normalizeNullableString,
        nullable: true,
    },
    districtId: applicationUpdateFields.districtId,
    highestEducationalQualification: {
        column: "highest_educational_qualification",
        normalize: normalizeNullableString,
        nullable: true,
    },
    instituteName: {
        column: "institute_name",
        normalize: normalizeNullableString,
        nullable: true,
    },
    instituteTypeId: {
        column: "institute_type_id",
        normalize: normalizeNullablePositiveInteger,
        nullable: true,
    },
    lastAttendedEducationalInstitute: {
        column: "last_attended_educational_institute",
        normalize: normalizeNullableString,
        nullable: true,
    },
    otherInstituteType: {
        column: "other_institute_type",
        normalize: normalizeNullableString,
        nullable: true,
    },
    participantCategoryId: {
        column: "participant_category_id",
        normalize: normalizePositiveInteger,
        nullable: false,
    },
    pinCode: {
        column: "pin_code",
        normalize: normalizeNullableString,
        nullable: true,
    },
    stateId: {
        column: "state_id",
        normalize: normalizeNullablePositiveInteger,
        nullable: true,
    },
    yearOfPassing: {
        column: "year_of_passing",
        normalize: normalizeNullableYear,
        nullable: true,
    },
};

const applicationProposalUpdateFields: Record<string, ApplicationUpdateField> = {
    beneficiaries: {
        column: "beneficiaries",
        normalize: normalizeNullableString,
        nullable: true,
    },
    challengeCategoryId: applicationUpdateFields.challengeCategoryId,
    costFunding: {
        column: "cost_funding",
        normalize: normalizeNullableString,
        nullable: true,
    },
    expectedImpact: {
        column: "expected_impact",
        normalize: normalizeNullableString,
        nullable: true,
    },
    implementationRoute: {
        column: "implementation_route",
        normalize: normalizeNullableString,
        nullable: true,
    },
    intellectualPropertyPublication: {
        column: "intellectual_property_publication",
        normalize: normalizeNullableString,
        nullable: true,
    },
    mentorAcknowledgeTo: {
        column: "mentor_acknowledge_to",
        normalize: normalizeNullableString,
        nullable: true,
    },
    problemLocation: {
        column: "problem_location",
        normalize: normalizeNullableString,
        nullable: true,
    },
    projectTimeline: {
        column: "project_timeline",
        normalize: normalizeNullableString,
        nullable: true,
    },
    proposedSolution: {
        column: "proposed_solution",
        normalize: normalizeNullableString,
        nullable: true,
    },
    prototypePilot: {
        column: "prototype_pilot",
        normalize: normalizeNullableString,
        nullable: true,
    },
    scalability: {
        column: "scalability",
        normalize: normalizeNullableString,
        nullable: true,
    },
    technologyMethod: {
        column: "technology_method",
        normalize: normalizeNullableString,
        nullable: true,
    },
    videoUrl: {
        column: "video_url",
        normalize: normalizeNullableString,
        nullable: true,
    },
};

const participantUpdateFields: Record<string, ApplicationUpdateField> = {
    dateOfBirth: {
        column: "date_of_birth",
        normalize: normalizeNullableDate,
        nullable: true,
    },
    email: {
        column: "email",
        normalize: normalizeEmailValue,
        nullable: false,
    },
    fullName: {
        column: "full_name",
        normalize: normalizeRequiredString,
        nullable: false,
    },
    gender: {
        column: "gender",
        normalize: normalizeNullableString,
        nullable: true,
    },
    mobile: {
        column: "mobile",
        normalize: normalizeRequiredString,
        nullable: false,
    },
};

function normalizeLanguage(language: string): AdminLanguage {
    if (language === "hn") return "hi";
    return languageCodes.has(language) ? (language as AdminLanguage) : "en";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeNullableString(value: unknown) {
    if (value === null) return null;
    if (typeof value !== "string") {
        throw new AdminRuleError("Expected a string value.");
    }

    const trimmed = value.trim();
    return trimmed.length ? trimmed : null;
}

function normalizeRequiredString(value: unknown) {
    if (typeof value !== "string") {
        throw new AdminRuleError("Expected a string value.");
    }

    const trimmed = value.trim();
    if (!trimmed) {
        throw new AdminRuleError("Value is required.");
    }

    return trimmed;
}

function normalizeEmailValue(value: unknown) {
    const email = normalizeRequiredString(value).toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new AdminRuleError("Expected a valid email address.");
    }

    return email;
}

function normalizePositiveInteger(value: unknown) {
    if (
        typeof value === "number" &&
        Number.isSafeInteger(value) &&
        value > 0
    ) {
        return value;
    }

    if (typeof value === "string" && /^\d+$/.test(value)) {
        const parsed = Number(value);
        if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
    }

    throw new AdminRuleError("Expected a positive integer value.");
}

function normalizeNullablePositiveInteger(value: unknown) {
    if (value === null || value === "") return null;
    return normalizePositiveInteger(value);
}

function normalizeApplicationLanguage(value: unknown) {
    if (typeof value === "string" && languageCodes.has(value)) return value;
    throw new AdminRuleError("Application language must be en, bn, or hi.");
}

function normalizeApplicationStatus(value: unknown) {
    if (typeof value === "string" && applicationStatuses.has(value)) {
        return value;
    }

    throw new AdminRuleError("Application status is invalid.");
}

function normalizeParticipationMode(value: unknown) {
    if (value === "Individual" || value === "Team") return value;
    throw new AdminRuleError("Participation mode must be Individual or Team.");
}

function normalizeNullableTimestamp(value: unknown) {
    if (value === null || value === "") return null;
    if (typeof value !== "string") {
        throw new AdminRuleError("Expected an ISO timestamp string.");
    }

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        throw new AdminRuleError("Expected a valid ISO timestamp string.");
    }

    return date.toISOString();
}

function normalizeNullableDate(value: unknown) {
    if (value === null || value === "") return null;
    if (typeof value !== "string") {
        throw new AdminRuleError("Expected a date string.");
    }

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        throw new AdminRuleError("Expected a valid date string.");
    }

    return value.slice(0, 10);
}

function normalizeNullableYear(value: unknown) {
    if (value === null || value === "") return null;
    if (typeof value !== "string" && typeof value !== "number") {
        throw new AdminRuleError("Expected a year value.");
    }

    const year = String(value).trim();
    if (!/^\d{4}$/.test(year)) {
        throw new AdminRuleError("Year of passing must be a 4 digit year.");
    }

    return year;
}

function hashToken(token: string) {
    return createHash("sha256").update(token).digest("hex");
}

function createVerificationCode() {
    return String(Math.floor(100000 + Math.random() * 900000));
}

function verificationTokenTtlMinutes() {
    return Number(process.env.EMAIL_VERIFICATION_TOKEN_TTL_MINUTES ?? 10);
}

function verificationResendIntervalMinutes() {
    return Number(process.env.EMAIL_VERIFICATION_RESEND_INTERVAL_MINUTES ?? 10);
}

function verificationAttemptWindowMinutes() {
    return Number(process.env.EMAIL_VERIFICATION_ATTEMPT_WINDOW_MINUTES ?? 60);
}

function verificationMaxEmailSendsPerWindow() {
    return (
        Number(process.env.EMAIL_VERIFICATION_MAX_RESENDS_PER_WINDOW ?? 3) + 1
    );
}

async function ensureAdminLoginTables(pg: DatabaseClient) {
    await pg.query(`
    CREATE OR REPLACE FUNCTION set_updated_at()
    RETURNS TRIGGER AS $$
    BEGIN
      NEW.updated_at = NOW();
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;
  `);

    await pg.query(`
    CREATE TABLE IF NOT EXISTS user_roles (
      role VARCHAR(20) PRIMARY KEY
    )
  `);

    await pg.query(`
    INSERT INTO user_roles (role)
    VALUES ('SUPERADMIN'), ('ADMIN'), ('ADMIN_STATE'), ('ADMIN_DISTRICT'), ('HELPDESK')
    ON CONFLICT (role) DO NOTHING
  `);

    await pg.query(`
    ALTER TABLE user_roles
      ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE
  `);

    await pg.query(`
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE
  `);

    await pg.query(
        `
    INSERT INTO users (
      fullname,
      email,
      mobile,
      role,
      is_active
    )
    VALUES ($1, $2, $3, $4, TRUE)
    ON CONFLICT (email)
    DO UPDATE
    SET fullname = EXCLUDED.fullname,
        mobile = EXCLUDED.mobile,
        role = EXCLUDED.role,
        is_active = TRUE,
        updated_at = NOW()
  `,
        [
            process.env.DEFAULT_ADMIN_FULLNAME ?? "Sanjoy Chowdhury",
            process.env.DEFAULT_ADMIN_EMAIL ?? "sany.chowdhury@gmail.com",
            process.env.DEFAULT_ADMIN_MOBILE ?? "9830799651",
            process.env.DEFAULT_ADMIN_ROLE ?? "SUPERADMIN",
        ],
    );

    await pg.query(`
    CREATE TABLE IF NOT EXISTS user_login_verification_attempts (
      id                 BIGSERIAL PRIMARY KEY,
      email              VARCHAR(200) NOT NULL UNIQUE,
      first_requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_sent_at       TIMESTAMPTZ,
      send_count         INTEGER NOT NULL DEFAULT 0,
      locked_until       TIMESTAMPTZ,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

    await pg.query(`
    CREATE TABLE IF NOT EXISTS user_login_verification_tokens (
      id          BIGSERIAL PRIMARY KEY,
      user_id     BIGINT NOT NULL,
      email       VARCHAR(200) NOT NULL,
      token_hash  VARCHAR(128) NOT NULL UNIQUE,
      expires_at  TIMESTAMPTZ NOT NULL,
      consumed_at TIMESTAMPTZ,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT fk_user_login_tokens_user
        FOREIGN KEY (user_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    )
  `);

    await pg.query(`
    CREATE INDEX IF NOT EXISTS idx_user_login_attempts_locked_until
      ON user_login_verification_attempts(locked_until)
  `);

    await pg.query(`
    CREATE INDEX IF NOT EXISTS idx_user_login_tokens_email
      ON user_login_verification_tokens(email)
  `);

    await pg.query(`
    CREATE INDEX IF NOT EXISTS idx_user_login_tokens_active
      ON user_login_verification_tokens(token_hash, expires_at)
      WHERE consumed_at IS NULL
  `);

    await pg.query(`
    CREATE TABLE IF NOT EXISTS admin_sessions (
      token      VARCHAR(80) PRIMARY KEY,
      user_id    BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL,
      CONSTRAINT fk_admin_sessions_user
        FOREIGN KEY (user_id) REFERENCES users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
    )
  `);

    await pg.query(`
    CREATE INDEX IF NOT EXISTS idx_admin_sessions_user_id
      ON admin_sessions(user_id)
  `);

    await pg.query(`
    CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires_at
      ON admin_sessions(expires_at)
  `);

    await pg.query(`
    DROP TRIGGER IF EXISTS trg_user_login_attempts_updated_at
      ON user_login_verification_attempts
  `);

    await pg.query(`
    CREATE TRIGGER trg_user_login_attempts_updated_at
    BEFORE UPDATE ON user_login_verification_attempts
    FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);
}

function toAdminUser(row: AdminUserRow): AdminUser {
    const normalizedRole = row.role.trim().toUpperCase().replace(/[\s-]+/g, "_");
    const isRegionAdmin =
        normalizedRole === "ADMIN_REGION" ||
        normalizedRole === "REGION_ADMIN" ||
        row.scope?.trim().toLowerCase() === "region";
    const analyticsAccess =
        isRegionAdmin &&
        (row.analytics_access ?? "No Access").trim().toLowerCase() ===
            "no access"
            ? "Full Access"
            : (row.analytics_access ?? "No Access");
    const settingsAccess = isRegionAdmin
        ? "No Access"
        : (row.settings_access ?? "No Access");

    return {
        analyticsAccess,
        applicationsAccess: row.applications_access ?? "No Access",
        districtId: row.district_id === null ? null : Number(row.district_id),
        email: row.email,
        id: Number(row.id),
        mobile: row.mobile,
        name: row.fullname,
        role: row.role,
        scope: row.scope ?? "Application",
        settingsAccess,
        stateId: row.state_id === null ? null : Number(row.state_id),
        usersAccess: row.users_access ?? "No Access",
    };
}

function toAdminManagedUser(row: AdminManagedUserRow): AdminManagedUser {
    return {
        createdAt: new Date(row.created_at).toISOString(),
        districtId: row.district_id === null ? null : Number(row.district_id),
        email: row.email,
        fullName: row.fullname,
        id: Number(row.id),
        isActive: row.is_active,
        mobile: row.mobile,
        role: row.role,
        stateId: row.state_id === null ? null : Number(row.state_id),
        updatedAt: new Date(row.updated_at).toISOString(),
    };
}

function toAdminRbacRule(row: AdminRbacRuleRow): AdminRbacRule {
    return {
        analyticsAccess: row.analytics_access,
        applicationsAccess: row.applications_access,
        createdAt: new Date(row.created_at).toISOString(),
        description: row.description,
        id: Number(row.id),
        isActive: row.is_active,
        role: row.role,
        scope: row.scope,
        scopeNotes: row.scope_notes ?? [],
        settingsAccess: row.settings_access,
        updatedAt: new Date(row.updated_at).toISOString(),
        usersAccess: row.users_access,
    };
}

function normalizeMobileValue(value: unknown) {
    const mobile = normalizeRequiredString(value).replace(/\D/g, "");

    if (!/^\d{10}$/.test(mobile)) {
        throw new AdminRuleError("Expected a valid 10-digit mobile number.");
    }

    return mobile;
}

function adminSessionTtlSeconds() {
    return Number(process.env.ADMIN_SESSION_TTL_SECONDS ?? 12 * 60 * 60);
}

function normalizeUserRole(value: unknown) {
    const role = normalizeRequiredString(value).toUpperCase();

    if (!/^[A-Z_]{2,20}$/.test(role)) {
        throw new AdminRuleError("User role is invalid.");
    }

    return role;
}

function normalizeBooleanValue(value: unknown) {
    if (typeof value === "boolean") return value;
    if (value === "true") return true;
    if (value === "false") return false;

    throw new AdminRuleError("Expected a boolean value.");
}

function normalizeOptionalIdValue(value: unknown, label: string) {
    if (value === undefined) return undefined;
    if (value === null || value === "") return null;

    const numericValue =
        typeof value === "number" ? value : Number.parseInt(String(value), 10);

    if (!Number.isInteger(numericValue) || numericValue <= 0) {
        throw new AdminRuleError(`${label} is invalid.`);
    }

    return numericValue;
}

function normalizeAdminManagedUserInput(
    input: UpsertAdminManagedUserInput,
    options: { partial?: boolean } = {},
) {
    const values: {
        email?: string;
        fullName?: string;
        isActive?: boolean;
        mobile?: string;
        role?: string;
        districtId?: number | null;
        stateId?: number | null;
    } = {};

    if ("fullName" in input || !options.partial) {
        values.fullName = normalizeRequiredString(input.fullName);
    }

    if ("email" in input || !options.partial) {
        values.email = normalizeEmailValue(input.email);
    }

    if ("mobile" in input || !options.partial) {
        values.mobile = normalizeMobileValue(input.mobile);
    }

    if ("role" in input || !options.partial) {
        values.role = normalizeUserRole(input.role);
    }

    if ("stateId" in input || "state_id" in input || !options.partial) {
        values.stateId = normalizeOptionalIdValue(
            input.stateId ?? input.state_id,
            "State",
        );
    }

    if ("districtId" in input || "district_id" in input || !options.partial) {
        values.districtId = normalizeOptionalIdValue(
            input.districtId ?? input.district_id,
            "District",
        );
    }

    if ("isActive" in input) {
        values.isActive = normalizeBooleanValue(input.isActive);
    }

    if (options.partial && !Object.keys(values).length) {
        throw new AdminRuleError("At least one user field is required.");
    }

    return values;
}

async function validateAdminManagedUserLocation(
    pg: DatabasePool,
    values: {
        districtId?: number | null;
        role?: string;
        stateId?: number | null;
    },
) {
    if (values.role === "ADMIN_STATE" && !values.stateId) {
        throw new AdminRuleError("State is required for ADMIN_STATE users.");
    }

    if (values.role === "ADMIN_DISTRICT") {
        if (!values.stateId) {
            throw new AdminRuleError("State is required for ADMIN_DISTRICT users.");
        }
        if (!values.districtId) {
            throw new AdminRuleError("District is required for ADMIN_DISTRICT users.");
        }
    }

    if (values.role !== "ADMIN_STATE" && values.role !== "ADMIN_DISTRICT") {
        return;
    }

    if (values.stateId) {
        const stateResult = await pg.query(
            "SELECT 1 FROM states WHERE id = $1 AND is_active = TRUE LIMIT 1",
            [values.stateId],
        );
        if (!stateResult.rows[0]) {
            throw new AdminRuleError("State is invalid.");
        }
    }

    if (values.districtId) {
        const districtResult = await pg.query(
            `
            SELECT 1
            FROM districts
            WHERE id = $1
              AND state_id = $2
              AND is_active = TRUE
            LIMIT 1
            `,
            [values.districtId, values.stateId],
        );
        if (!districtResult.rows[0]) {
            throw new AdminRuleError("District is invalid for the selected state.");
        }
    }
}

function toUserWriteError(error: unknown) {
    if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "23505"
    ) {
        return new AdminRuleError("A user with this email or mobile already exists.", 409);
    }

    if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "23503"
    ) {
        return new AdminRuleError("User role is invalid.", 400);
    }

    return error;
}

function getResendAvailableAt(lastSentAt = new Date()) {
    return new Date(
        lastSentAt.getTime() + verificationResendIntervalMinutes() * 60 * 1000,
    );
}

async function findUserByEmail(client: PoolClient, email: string) {
    const result = await client.query<AdminUserRow>(
        `
      SELECT id, fullname, email, mobile, role, state_id, district_id
      FROM users
      WHERE LOWER(email::text) = LOWER($1)
        AND is_active = TRUE
      LIMIT 1
    `,
        [email],
    );

    return result.rows[0] ?? null;
}

async function reserveLoginAttempt(input: {
    client: PoolClient;
    email: string;
    language: AdminLanguage;
}) {
    const result = await input.client.query<{
        locked_until: Date | null;
        last_sent_at: Date | null;
    }>(
        `
      INSERT INTO user_login_verification_attempts (
        email,
        first_requested_at,
        last_sent_at,
        send_count
      )
      VALUES ($1, NOW(), NOW(), 1)
      ON CONFLICT (email) DO UPDATE
      SET first_requested_at = CASE
            WHEN user_login_verification_attempts.first_requested_at <= NOW() - ($2 || ' minutes')::interval
              THEN NOW()
            ELSE user_login_verification_attempts.first_requested_at
          END,
          send_count = CASE
            WHEN user_login_verification_attempts.first_requested_at <= NOW() - ($2 || ' minutes')::interval
              THEN 1
            ELSE user_login_verification_attempts.send_count + 1
          END,
          last_sent_at = NOW(),
          locked_until = CASE
            WHEN user_login_verification_attempts.locked_until IS NOT NULL
             AND user_login_verification_attempts.locked_until > NOW()
              THEN user_login_verification_attempts.locked_until
            WHEN user_login_verification_attempts.first_requested_at > NOW() - ($2 || ' minutes')::interval
             AND user_login_verification_attempts.send_count + 1 > $3
              THEN user_login_verification_attempts.first_requested_at + ($2 || ' minutes')::interval
            ELSE NULL
          END,
          updated_at = NOW()
      RETURNING locked_until, last_sent_at
    `,
        [
            input.email,
            verificationAttemptWindowMinutes(),
            verificationMaxEmailSendsPerWindow(),
        ],
    );

    const attempt = result.rows[0];
    if (attempt.locked_until && attempt.locked_until.getTime() > Date.now()) {
        throw new AdminRuleError(
            getApiContent(input.language).api.verificationLimitReached,
            429,
        );
    }

    return {
        resendAvailableAt: getResendAvailableAt(
            attempt.last_sent_at ?? new Date(),
        ),
    };
}

async function assertCanResend(input: {
    client: PoolClient;
    email: string;
    language: AdminLanguage;
}) {
    const latestToken = await input.client.query<{ created_at: Date }>(
        `
      SELECT created_at
      FROM user_login_verification_tokens
      WHERE LOWER(email::text) = LOWER($1)
      ORDER BY created_at DESC
      LIMIT 1
    `,
        [input.email],
    );
    const lastCreatedAt = latestToken.rows[0]?.created_at;

    if (
        lastCreatedAt &&
        Date.now() - lastCreatedAt.getTime() <
            verificationResendIntervalMinutes() * 60 * 1000
    ) {
        throw new AdminRuleError(
            getApiContent(input.language).api.verificationResendTooSoon.replace(
                "{minutes}",
                String(verificationResendIntervalMinutes()),
            ),
            429,
        );
    }
}

async function createLoginToken(input: {
    client: PoolClient;
    email: string;
    userId: number;
}) {
    const token = createVerificationCode();

    await input.client.query(
        `
      UPDATE user_login_verification_tokens
      SET consumed_at = COALESCE(consumed_at, NOW())
      WHERE LOWER(email::text) = LOWER($1)
        AND consumed_at IS NULL
    `,
        [input.email],
    );

    await input.client.query(
        `
      INSERT INTO user_login_verification_tokens (
        user_id,
        email,
        token_hash,
        expires_at
      )
      VALUES ($1, $2, $3, NOW() + ($4 || ' minutes')::interval)
    `,
        [
            input.userId,
            input.email,
            hashToken(token),
            verificationTokenTtlMinutes(),
        ],
    );

    return token;
}

async function sendLoginCode(
    pg: DatabasePool,
    input: RequestAdminLoginCodeInput,
    options: { isResend?: boolean } = {},
): Promise<RequestAdminLoginCodeResult> {
    const language: AdminLanguage = "en";
    const client = await pg.connect();
    let admin: AdminUser;
    let code = "";
    let resendAvailableAt = new Date();

    try {
        await client.query("BEGIN");
        const row = await findUserByEmail(client, input.email);

        if (!row) {
            throw new AdminRuleError(
                getApiContent(language).api.userNotFound,
                404,
            );
        }

        if (options.isResend) {
            await assertCanResend({ client, email: input.email, language });
        }

        const attempt = await reserveLoginAttempt({
            client,
            email: input.email,
            language,
        });
        resendAvailableAt = attempt.resendAvailableAt;
        admin = toAdminUser(row);
        code = await createLoginToken({
            client,
            email: admin.email,
            userId: admin.id,
        });
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }

    const emailDelivery = await emailService.sendAdminLoginVerificationEmail({
        adminEmail: admin.email,
        adminName: admin.name,
        code,
        language,
    });

    if (!emailDelivery.delivered) {
        console.info(
            `Admin login verification code for ${admin.email}: ${code}`,
        );
    }

    return {
        emailDelivery,
        loginRequest: {
            email: admin.email,
            resendAvailableAt: resendAvailableAt.toISOString(),
        },
    };
}

async function requestLoginCode(
    pg: DatabasePool,
    input: RequestAdminLoginCodeInput,
) {
    return sendLoginCode(pg, input);
}

async function resendLoginCode(
    pg: DatabasePool,
    input: RequestAdminLoginCodeInput,
) {
    return sendLoginCode(pg, input, { isResend: true });
}

async function verifyLoginCode(
    pg: DatabasePool,
    input: VerifyAdminLoginInput,
): Promise<VerifyAdminLoginResult> {
    const language: AdminLanguage = "en";
    const client = await pg.connect();

    try {
        await client.query("BEGIN");

        const result = await client.query<AdminUserRow>(
            `
        SELECT
            u.id,
            u.fullname,
            u.email,
            u.mobile,
            u.role,
            u.state_id,
            u.district_id,
            rr.scope,
            rr.applications_access,
            rr.users_access,
            rr.settings_access,
            rr.analytics_access
        FROM user_login_verification_tokens ulvt
        JOIN users u ON u.id = ulvt.user_id
        LEFT JOIN rbac_rules rr
            ON rr.role = u.role
           AND rr.is_active = TRUE
        WHERE ulvt.token_hash = $1
          AND LOWER(ulvt.email::text) = LOWER($2)
          AND ulvt.consumed_at IS NULL
          AND ulvt.expires_at > NOW()
        FOR UPDATE OF ulvt
      `,
            [hashToken(input.code), input.email],
        );
        const row = result.rows[0];

        if (!row) {
            throw new AdminRuleError(
                getApiContent(language).api.invalidToken,
                400,
            );
        }

        await client.query(
            `
        UPDATE user_login_verification_tokens
        SET consumed_at = NOW()
        WHERE token_hash = $1
      `,
            [hashToken(input.code)],
        );

        const sessionToken = randomUUID();
        await client.query(
            `
            INSERT INTO admin_sessions (token, user_id, expires_at)
            VALUES ($1, $2, NOW() + ($3::int * INTERVAL '1 second'))
            `,
            [sessionToken, row.id, adminSessionTtlSeconds()],
        );

        await client.query("COMMIT");

        return {
            admin: toAdminUser(row),
            session: {
                token: sessionToken,
            },
        };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function getUsers(
    pg: DatabasePool,
    options: AdminManagedUserQueryOptions = {},
): Promise<AdminManagedUsersResult> {
    const page = options.page && options.page > 0 ? options.page : 1;
    const pageSize =
        options.pageSize && options.pageSize > 0
            ? Math.min(options.pageSize, 100)
            : 20;
    const offset = (page - 1) * pageSize;
    const params: unknown[] = [hiddenAdminUserEmail, hiddenAdminUserMobile];
    const conditions: string[] = [hiddenAdminUserCondition(1, 2)];
    appendUserScopeCondition(conditions, params, options.access);

    if (options.search?.trim()) {
        params.push(`%${options.search.trim()}%`);
        conditions.push(`
            (
                fullname ILIKE $${params.length}
                OR email ILIKE $${params.length}
                OR mobile ILIKE $${params.length}
                OR role ILIKE $${params.length}
            )
        `);
    }

    params.push(pageSize, offset);
    const limitIndex = params.length - 1;
    const offsetIndex = params.length;
    const whereClause = conditions.length
        ? `WHERE ${conditions.join(" AND ")}`
        : "";

    const result = await pg.query<AdminManagedUserRow>(
        `
        SELECT
            id,
            fullname,
            email,
            mobile,
            role,
            state_id,
            district_id,
            is_active,
            created_at,
            updated_at,
            COUNT(*) OVER()::text AS total_count
        FROM users
        ${whereClause}
        ORDER BY created_at DESC, id DESC
        LIMIT $${limitIndex}
        OFFSET $${offsetIndex}
        `,
        params,
    );
    const total = Number(result.rows[0]?.total_count ?? 0);

    return {
        pagination: {
            page,
            pageSize,
            total,
            totalPages: Math.max(1, Math.ceil(total / pageSize)),
        },
        users: result.rows.map(toAdminManagedUser),
    };
}

async function getUser(
    pg: DatabasePool,
    userId: number,
    access?: AdminAccessContext,
): Promise<AdminManagedUser | null> {
    const params: unknown[] = [userId, hiddenAdminUserEmail, hiddenAdminUserMobile];
    const conditions = [
        "id = $1",
        hiddenAdminUserCondition(2, 3),
    ];
    appendUserScopeCondition(conditions, params, access);

    const result = await pg.query<AdminManagedUserRow>(
        `
        SELECT
            id,
            fullname,
            email,
            mobile,
            role,
            state_id,
            district_id,
            is_active,
            created_at,
            updated_at
        FROM users
        WHERE ${conditions.join(" AND ")}
        LIMIT 1
        `,
        params,
    );

    return result.rows[0] ? toAdminManagedUser(result.rows[0]) : null;
}

async function createUser(
    pg: DatabasePool,
    input: UpsertAdminManagedUserInput,
    access?: AdminAccessContext,
): Promise<{ user: AdminManagedUser }> {
    const values = normalizeAdminManagedUserInput(input);
    await validateAdminManagedUserLocation(pg, values);
    assertCanWriteManagedUserRole(access, values.role);
    assertUserWithinScope(access, values);
    await assertRegionalUserScope(pg, access, values.stateId);

    if (isReservedAdminUserValue(values)) {
        throw new AdminRuleError("This user account is reserved.", 403);
    }

    try {
        const result = await pg.query<AdminManagedUserRow>(
            `
            INSERT INTO users (
                fullname,
                email,
                mobile,
                role,
                state_id,
                district_id,
                is_active
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            RETURNING
                id,
                fullname,
                email,
                mobile,
                role,
                state_id,
                district_id,
                is_active,
                created_at,
                updated_at
            `,
            [
                values.fullName,
                values.email,
                values.mobile,
                values.role,
                values.stateId,
                values.districtId,
                values.isActive ?? true,
            ],
        );

        return { user: toAdminManagedUser(result.rows[0]) };
    } catch (error) {
        throw toUserWriteError(error);
    }
}

async function updateUser(
    pg: DatabasePool,
    userId: number,
    input: UpsertAdminManagedUserInput,
    access?: AdminAccessContext,
): Promise<{ user: AdminManagedUser } | null> {
    const values = normalizeAdminManagedUserInput(input, { partial: true });
    const existing = await getUser(pg, userId, access);
    if (!existing) return null;
    const mergedValues = {
        districtId:
            values.districtId !== undefined
                ? values.districtId
                : existing.districtId,
        role: values.role ?? existing.role,
        stateId:
            values.stateId !== undefined ? values.stateId : existing.stateId,
    };
    await validateAdminManagedUserLocation(pg, mergedValues);
    assertCanWriteManagedUserRole(access, mergedValues.role);
    assertUserWithinScope(access, mergedValues);
    await assertRegionalUserScope(pg, access, mergedValues.stateId);
    const updates: string[] = [];
    const params: unknown[] = [];

    if (isReservedAdminUserValue(values)) {
        throw new AdminRuleError("This user account is reserved.", 403);
    }

    if (values.fullName !== undefined) {
        params.push(values.fullName);
        updates.push(`fullname = $${params.length}`);
    }

    if (values.email !== undefined) {
        params.push(values.email);
        updates.push(`email = $${params.length}`);
    }

    if (values.mobile !== undefined) {
        params.push(values.mobile);
        updates.push(`mobile = $${params.length}`);
    }

    if (values.role !== undefined) {
        params.push(values.role);
        updates.push(`role = $${params.length}`);
    }

    if (values.stateId !== undefined) {
        params.push(values.stateId);
        updates.push(`state_id = $${params.length}`);
    }

    if (values.districtId !== undefined) {
        params.push(values.districtId);
        updates.push(`district_id = $${params.length}`);
    }

    if (values.isActive !== undefined) {
        params.push(values.isActive);
        updates.push(`is_active = $${params.length}`);
    }

    params.push(userId);

    try {
        const result = await pg.query<AdminManagedUserRow>(
            `
            UPDATE users
            SET ${updates.join(", ")},
                updated_at = NOW()
            WHERE id = $${params.length}
              AND ${hiddenAdminUserCondition(params.length + 1, params.length + 2)}
            RETURNING
                id,
                fullname,
                email,
                mobile,
                role,
                state_id,
                district_id,
                is_active,
                created_at,
                updated_at
            `,
            [...params, hiddenAdminUserEmail, hiddenAdminUserMobile],
        );

        return result.rows[0] ? { user: toAdminManagedUser(result.rows[0]) } : null;
    } catch (error) {
        throw toUserWriteError(error);
    }
}

async function deleteUser(
    pg: DatabasePool,
    userId: number,
    access?: AdminAccessContext,
): Promise<{ user: AdminManagedUser } | null> {
    return updateUser(pg, userId, { isActive: false }, access);
}

type AdminSettingsNamedRow = {
    code?: string;
    created_at: Date | string;
    id: string;
    is_active: boolean;
    is_registration_enabled?: boolean;
    name_bn: string;
    name_en: string;
    name_hi: string;
    sort_order?: number | string;
    state_id?: number | string;
    updated_at: Date | string;
};

type AdminSettingsUserRoleRow = {
    is_active: boolean;
    role: string;
};

type AdminSettingsConfigurationRow = {
    created_at: Date | string;
    description: string | null;
    is_active: boolean;
    setting_key: string;
    setting_type: AdminSettingsConfigurationType;
    setting_value: string;
    updated_at: Date | string;
};

function toSettingsNamedItem(row: AdminSettingsNamedRow): AdminSettingsNamedItem {
    const item: AdminSettingsNamedItem = {
        createdAt: new Date(row.created_at).toISOString(),
        id: Number(row.id),
        isActive: row.is_active,
        name: {
            bn: row.name_bn,
            en: row.name_en,
            hi: row.name_hi,
        },
        updatedAt: new Date(row.updated_at).toISOString(),
    };

    if (row.sort_order !== undefined) item.sortOrder = Number(row.sort_order);
    return item;
}

function toSettingsStateItem(row: AdminSettingsNamedRow): AdminSettingsState {
    return {
        ...toSettingsNamedItem(row),
        isRegistrationEnabled: row.is_registration_enabled ?? true,
    };
}

function normalizeSortOrder(value: unknown) {
    if (value === undefined || value === null || value === "") return 0;

    if (
        typeof value === "number" &&
        Number.isSafeInteger(value) &&
        value >= 0
    ) {
        return value;
    }

    if (typeof value === "string" && /^\d+$/.test(value)) {
        const parsed = Number(value);
        if (Number.isSafeInteger(parsed)) return parsed;
    }

    throw new AdminRuleError("Sort order must be zero or a positive integer.");
}

function normalizeOptionalBoolean(value: unknown, fallback = true) {
    if (value === undefined || value === null || value === "") return fallback;
    return normalizeBooleanValue(value);
}

function normalizeLocalizedNameInput(input: UpsertAdminSettingsItemInput) {
    return {
        nameBn: normalizeRequiredString(input.nameBn),
        nameEn: normalizeRequiredString(input.nameEn),
        nameHi: normalizeRequiredString(input.nameHi),
    };
}

function normalizeSettingsCode(value: unknown) {
    const code = normalizeRequiredString(value).toUpperCase();

    if (!/^[A-Z0-9_-]{2,30}$/.test(code)) {
        throw new AdminRuleError("Code must be 2-30 letters, numbers, underscores, or hyphens.");
    }

    return code;
}

function toSettingsConfiguration(
    row: AdminSettingsConfigurationRow,
): AdminSettingsConfiguration {
    return {
        createdAt: new Date(row.created_at).toISOString(),
        description: row.description,
        isActive: row.is_active,
        key: row.setting_key,
        type: row.setting_type,
        updatedAt: new Date(row.updated_at).toISOString(),
        value: row.setting_value,
    };
}

function normalizeSettingKey(value: unknown) {
    const key = normalizeRequiredString(value).toUpperCase();

    if (!/^[A-Z0-9_]{2,120}$/.test(key)) {
        throw new AdminRuleError("Setting key must be 2-120 uppercase letters, numbers, or underscores.");
    }

    return key;
}

function normalizeConfigurationType(value: unknown): AdminSettingsConfigurationType {
    const type = normalizeRequiredString(value).toLowerCase();

    if (
        type === "boolean" ||
        type === "integer" ||
        type === "string" ||
        type === "timestamp"
    ) {
        return type;
    }

    throw new AdminRuleError("Setting type must be boolean, integer, string, or timestamp.");
}

function normalizeConfigurationValue(
    value: unknown,
    type: AdminSettingsConfigurationType,
) {
    const stringValue =
        typeof value === "string" ? value.trim() : String(value ?? "").trim();

    if (!stringValue) {
        throw new AdminRuleError("Setting value is required.");
    }

    if (type === "boolean") {
        const normalized = stringValue.toLowerCase();
        if (normalized === "true" || normalized === "false") return normalized;
        throw new AdminRuleError("Boolean setting value must be true or false.");
    }

    if (type === "integer") {
        if (/^-?\d+$/.test(stringValue)) return String(Number(stringValue));
        throw new AdminRuleError("Integer setting value must be a whole number.");
    }

    if (type === "timestamp") {
        const time = Date.parse(stringValue);
        if (!Number.isNaN(time)) return stringValue;
        throw new AdminRuleError("Timestamp setting value must be a valid date or datetime.");
    }

    return stringValue;
}

function normalizeConfigurationInput(input: UpsertAdminSettingsItemInput) {
    const type = normalizeConfigurationType(input.type ?? input.settingType);

    return {
        description:
            input.description === undefined
                ? null
                : normalizeNullableString(input.description),
        isActive: normalizeOptionalBoolean(input.isActive),
        key: normalizeSettingKey(input.key ?? input.settingKey),
        type,
        value: normalizeConfigurationValue(
            input.value ?? input.settingValue,
            type,
        ),
    };
}

async function getSettingsConfigurations(
    pg: DatabasePool,
): Promise<AdminSettingsConfiguration[]> {
    const result = await pg.query<AdminSettingsConfigurationRow>(`
        SELECT setting_key, setting_value, setting_type, description, is_active, created_at, updated_at
        FROM app_settings
        ORDER BY setting_key
    `);

    return result.rows.map(toSettingsConfiguration);
}

async function getSettingsConfiguration(
    pg: DatabasePool,
    key: string,
): Promise<AdminSettingsConfiguration | null> {
    const settingKey = normalizeSettingKey(key);
    const result = await pg.query<AdminSettingsConfigurationRow>(
        `
        SELECT setting_key, setting_value, setting_type, description, is_active, created_at, updated_at
        FROM app_settings
        WHERE setting_key = $1
        LIMIT 1
        `,
        [settingKey],
    );

    return result.rows[0] ? toSettingsConfiguration(result.rows[0]) : null;
}

async function validateConclaveFlagChange(
    pg: DatabaseClient, key: string, next: { key: string; type: AdminSettingsConfigurationType; value: string; isActive: boolean },
    previousValue?: string,
) {
    if (key === "IS_JUNIOR_ALLOWED_FOR_REGIONAL_CONCLAVE") {
        if (next.key !== key || next.type !== "boolean" || !next.isActive) {
            throw new AdminRuleError("The Regional Conclave Junior flag must remain an active boolean setting and cannot be renamed.", 409);
        }
        if (next.value === "false") {
            const progress = await pg.query<{ exists: boolean }>(`
                SELECT EXISTS (
                    SELECT 1 FROM public.conclave_shortlisted_candidates shortlisted
                    JOIN public.participant_applications application ON application.id = shortlisted.application_id
                    JOIN public.participant_categories category ON category.id = application.participant_category_id
                    WHERE UPPER(TRIM(category.code)) = 'JUNIOR'
                      AND (shortlisted.region_shortlisted_at IS NOT NULL
                        OR shortlisted.regional_conclave_score IS NOT NULL
                        OR shortlisted.regional_conclave_rank IS NOT NULL)
                ) OR EXISTS (
                    SELECT 1 FROM public.conclave_invitation_sends sends
                    JOIN public.conclave_invitation_send_applications recipient ON recipient.send_id = sends.id
                    JOIN public.participant_applications application ON application.application_number = recipient.application_number
                    JOIN public.participant_categories category ON category.id = application.participant_category_id
                    WHERE sends.region_code IS NOT NULL AND UPPER(TRIM(category.code)) = 'JUNIOR'
                ) AS exists`);
            if (progress.rows[0]?.exists) {
                throw new AdminRuleError("Junior participants already have Regional selections or invitation history. Reconcile them before disabling Junior participation.", 409);
            }
        }
        return;
    }
    const match = /^JURY_(DISTRICT|STATE)_EVALUATION_(BI|JH|WB)$/.exec(key);
    if (!match) return;
    if (next.key !== key || next.type !== "boolean" || !next.isActive) {
        throw new AdminRuleError("Conclave flags must remain active boolean settings and cannot be renamed.", 409);
    }
    const otherKey = `JURY_${match[1] === "DISTRICT" ? "STATE" : "DISTRICT"}_EVALUATION_${match[2]}`;
    const other = await pg.query<{ setting_value: string; is_active: boolean }>(
        "SELECT setting_value, is_active FROM public.app_settings WHERE setting_key = $1", [otherKey]);
    const otherEnabled = other.rows[0]?.is_active && other.rows[0].setting_value.trim().toLowerCase() === "true";
    if (next.value !== "true" && !otherEnabled) {
        throw new AdminRuleError("Enable either the District Conclave or State Conclave for this state before advancing participants.", 409);
    }
    if (previousValue !== undefined && previousValue.trim().toLowerCase() !== next.value) {
        const stateName = { BI: "bihar", JH: "jharkhand", WB: "west bengal" }[match[2] as "BI" | "JH" | "WB"];
        // District selections and invitations are expected before a State Conclave is enabled.
        // Once anyone has advanced to Region, changing the route would hide that progress.
        const enablingStateAfterDistrict = match[1] === "STATE" && next.value === "true" && otherEnabled;
        const progress = await pg.query<{ exists: boolean }>(`
            SELECT EXISTS (
                SELECT 1 FROM public.conclave_shortlisted_candidates shortlisted
                JOIN public.states state ON state.id = shortlisted.state_id
                WHERE LOWER(TRIM(state.name_en)) = $1
                  ${enablingStateAfterDistrict ? "AND shortlisted.region_shortlisted_at IS NOT NULL" : ""}
            ) OR EXISTS (
                SELECT 1 FROM public.conclave_invitation_sends sends
                JOIN public.conclave_invitation_send_applications recipient ON recipient.send_id = sends.id
                JOIN public.participant_applications application ON application.application_number = recipient.application_number
                JOIN public.states state ON state.id = application.state_id
                WHERE LOWER(TRIM(state.name_en)) = $1
                  ${enablingStateAfterDistrict ? "AND sends.region_code IS NOT NULL" : ""}
            ) AS exists`, [stateName]);
        if (progress.rows[0]?.exists) {
            throw new AdminRuleError(enablingStateAfterDistrict
                ? "This state has Regional selections or invitation history. Reconcile those participants before enabling the State Conclave."
                : "This state has Conclave selections or invitation history. Reconcile those participants before changing round flags.", 409);
        }
        if (match[1] === "DISTRICT") {
            const screening = await pg.query<{ exists: boolean }>(`
                SELECT EXISTS (
                    SELECT 1 FROM public.jury_evaluations evaluation
                    JOIN public.participant_applications application ON application.id = evaluation.application_id
                    JOIN public.states state ON state.id = application.state_id
                    WHERE LOWER(TRIM(state.name_en)) = $1
                ) AS exists`, [stateName]);
            if (screening.rows[0]?.exists) {
                throw new AdminRuleError("District screening evaluations already exist for this state. Reconcile those evaluations before changing the District flag.", 409);
            }
        }
    }
}

async function createSettingsConfiguration(
    pg: DatabasePool,
    input: UpsertAdminSettingsItemInput,
): Promise<{ configuration: AdminSettingsConfiguration }> {
    const values = normalizeConfigurationInput(input);
    await validateConclaveFlagChange(pg, values.key, values);
    const result = await pg.query<AdminSettingsConfigurationRow>(
        `
        INSERT INTO app_settings (
            setting_key,
            setting_value,
            setting_type,
            description,
            is_active
        )
        VALUES ($1, $2, $3, $4, $5)
        RETURNING setting_key, setting_value, setting_type, description, is_active, created_at, updated_at
        `,
        [
            values.key,
            values.value,
            values.type,
            values.description,
            values.isActive,
        ],
    );

    return { configuration: toSettingsConfiguration(result.rows[0]) };
}

async function updateSettingsConfiguration(
    pg: DatabasePool,
    key: string,
    input: UpsertAdminSettingsItemInput,
): Promise<{ configuration: AdminSettingsConfiguration } | null> {
    const currentKey = normalizeSettingKey(key);
    const values = normalizeConfigurationInput({
        ...input,
        key: input.key ?? input.settingKey ?? currentKey,
    });
    if ((/^JURY_(DISTRICT|STATE)_EVALUATION_(BI|JH|WB)$/.test(values.key) ||
        values.key === "IS_JUNIOR_ALLOWED_FOR_REGIONAL_CONCLAVE") && values.key !== currentKey) {
        throw new AdminRuleError("Conclave flags cannot be created by renaming another setting.", 409);
    }
    const client = await pg.connect();
    try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(51782, hashtext('CONCLAVE_FLAGS'))");
        const current = await client.query<{ setting_value: string }>(
            "SELECT setting_value FROM public.app_settings WHERE setting_key = $1 FOR UPDATE", [currentKey]);
        if (current.rows[0]) await validateConclaveFlagChange(client, currentKey, values, current.rows[0].setting_value);
        const result = await client.query<AdminSettingsConfigurationRow>(
            `UPDATE app_settings
             SET setting_key = $1, setting_value = $2, setting_type = $3,
                 description = $4, is_active = $5, updated_at = NOW()
             WHERE setting_key = $6
             RETURNING setting_key, setting_value, setting_type, description, is_active, created_at, updated_at`,
            [values.key, values.value, values.type, values.description, values.isActive, currentKey],
        );
        await client.query("COMMIT");
        return result.rows[0] ? { configuration: toSettingsConfiguration(result.rows[0]) } : null;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function deleteSettingsConfiguration(
    pg: DatabasePool,
    key: string,
): Promise<{ configuration: AdminSettingsConfiguration } | null> {
    const configuration = await getSettingsConfiguration(pg, key);
    if (!configuration) return null;

    return updateSettingsConfiguration(pg, configuration.key, {
        description: configuration.description,
        isActive: false,
        key: configuration.key,
        type: configuration.type,
        value: configuration.value,
    });
}

async function getSettingsStates(pg: DatabasePool): Promise<AdminSettingsState[]> {
    const result = await pg.query<AdminSettingsNamedRow>(`
        SELECT id, name_en, name_bn, name_hi, is_active, is_registration_enabled, created_at, updated_at
        FROM states
        ORDER BY name_en
    `);

    return result.rows.map(toSettingsStateItem);
}

async function getSettingsState(
    pg: DatabasePool,
    id: number,
): Promise<AdminSettingsState | null> {
    const result = await pg.query<AdminSettingsNamedRow>(
        `
        SELECT id, name_en, name_bn, name_hi, is_active, is_registration_enabled, created_at, updated_at
        FROM states
        WHERE id = $1
        LIMIT 1
        `,
        [id],
    );

    return result.rows[0] ? toSettingsStateItem(result.rows[0]) : null;
}

async function createSettingsState(
    pg: DatabasePool,
    input: UpsertAdminSettingsItemInput,
): Promise<{ state: AdminSettingsState }> {
    const names = normalizeLocalizedNameInput(input);
    const isActive = normalizeOptionalBoolean(input.isActive);
    const isRegistrationEnabled = "isRegistrationEnabled" in input
        ? normalizeOptionalBoolean(input.isRegistrationEnabled as boolean | undefined)
        : true;

    const result = await pg.query<AdminSettingsNamedRow>(
        `
        INSERT INTO states (name_en, name_bn, name_hi, is_active, is_registration_enabled)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id, name_en, name_bn, name_hi, is_active, is_registration_enabled, created_at, updated_at
        `,
        [names.nameEn, names.nameBn, names.nameHi, isActive, isRegistrationEnabled],
    );

    return { state: toSettingsStateItem(result.rows[0]) };
}

async function updateSettingsState(
    pg: DatabasePool,
    id: number,
    input: UpsertAdminSettingsItemInput,
): Promise<{ state: AdminSettingsState } | null> {
    const names = normalizeLocalizedNameInput(input);
    const isActive = normalizeOptionalBoolean(input.isActive);
    const isRegistrationEnabled = "isRegistrationEnabled" in input
        ? normalizeOptionalBoolean(input.isRegistrationEnabled as boolean | undefined)
        : undefined;

    const result = await pg.query<AdminSettingsNamedRow>(
        isRegistrationEnabled !== undefined
            ? `
        UPDATE states
        SET name_en = $1,
            name_bn = $2,
            name_hi = $3,
            is_active = $4,
            is_registration_enabled = $5,
            updated_at = NOW()
        WHERE id = $6
        RETURNING id, name_en, name_bn, name_hi, is_active, is_registration_enabled, created_at, updated_at
        `
            : `
        UPDATE states
        SET name_en = $1,
            name_bn = $2,
            name_hi = $3,
            is_active = $4,
            updated_at = NOW()
        WHERE id = $5
        RETURNING id, name_en, name_bn, name_hi, is_active, is_registration_enabled, created_at, updated_at
        `,
        isRegistrationEnabled !== undefined
            ? [names.nameEn, names.nameBn, names.nameHi, isActive, isRegistrationEnabled, id]
            : [names.nameEn, names.nameBn, names.nameHi, isActive, id],
    );

    return result.rows[0] ? { state: toSettingsStateItem(result.rows[0]) } : null;
}

async function deleteSettingsState(
    pg: DatabasePool,
    id: number,
): Promise<{ state: AdminSettingsState } | null> {
    const state = await getSettingsState(pg, id);
    if (!state) return null;

    return updateSettingsState(pg, id, {
        isActive: false,
        nameBn: state.name.bn,
        nameEn: state.name.en,
        nameHi: state.name.hi,
    });
}

function toSettingsDistrict(row: AdminSettingsNamedRow): AdminSettingsDistrict {
    return {
        ...toSettingsNamedItem(row),
        stateId: Number(row.state_id),
    };
}

async function getSettingsDistricts(
    pg: DatabasePool,
): Promise<AdminSettingsDistrict[]> {
    const result = await pg.query<AdminSettingsNamedRow>(`
        SELECT id, state_id, name_en, name_bn, name_hi, is_active, created_at, updated_at
        FROM districts
        ORDER BY state_id, name_en
    `);

    return result.rows.map(toSettingsDistrict);
}

async function getSettingsDistrict(
    pg: DatabasePool,
    id: number,
): Promise<AdminSettingsDistrict | null> {
    const result = await pg.query<AdminSettingsNamedRow>(
        `
        SELECT id, state_id, name_en, name_bn, name_hi, is_active, created_at, updated_at
        FROM districts
        WHERE id = $1
        LIMIT 1
        `,
        [id],
    );

    return result.rows[0] ? toSettingsDistrict(result.rows[0]) : null;
}

async function createSettingsDistrict(
    pg: DatabasePool,
    input: UpsertAdminSettingsItemInput,
): Promise<{ district: AdminSettingsDistrict }> {
    const names = normalizeLocalizedNameInput(input);
    const stateId = normalizePositiveInteger(input.stateId);
    const isActive = normalizeOptionalBoolean(input.isActive);

    const result = await pg.query<AdminSettingsNamedRow>(
        `
        INSERT INTO districts (state_id, name_en, name_bn, name_hi, is_active)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id, state_id, name_en, name_bn, name_hi, is_active, created_at, updated_at
        `,
        [stateId, names.nameEn, names.nameBn, names.nameHi, isActive],
    );

    return { district: toSettingsDistrict(result.rows[0]) };
}

async function updateSettingsDistrict(
    pg: DatabasePool,
    id: number,
    input: UpsertAdminSettingsItemInput,
): Promise<{ district: AdminSettingsDistrict } | null> {
    const names = normalizeLocalizedNameInput(input);
    const stateId = normalizePositiveInteger(input.stateId);
    const isActive = normalizeOptionalBoolean(input.isActive);

    const result = await pg.query<AdminSettingsNamedRow>(
        `
        UPDATE districts
        SET state_id = $1,
            name_en = $2,
            name_bn = $3,
            name_hi = $4,
            is_active = $5,
            updated_at = NOW()
        WHERE id = $6
        RETURNING id, state_id, name_en, name_bn, name_hi, is_active, created_at, updated_at
        `,
        [stateId, names.nameEn, names.nameBn, names.nameHi, isActive, id],
    );

    return result.rows[0] ? { district: toSettingsDistrict(result.rows[0]) } : null;
}

async function deleteSettingsDistrict(
    pg: DatabasePool,
    id: number,
): Promise<{ district: AdminSettingsDistrict } | null> {
    const district = await getSettingsDistrict(pg, id);
    if (!district) return null;

    return updateSettingsDistrict(pg, id, {
        isActive: false,
        nameBn: district.name.bn,
        nameEn: district.name.en,
        nameHi: district.name.hi,
        stateId: district.stateId,
    });
}

type OrderedSettingsConfig<
    Item extends AdminSettingsInstituteType | AdminSettingsChallengeCategory,
> = {
    key: "challengeCategory" | "instituteType";
    table: "challenge_categories" | "institute_types";
    toResult: (item: AdminSettingsNamedItem) => Item;
};

const instituteTypeSettingsConfig = {
    key: "instituteType",
    table: "institute_types",
    toResult: (item: AdminSettingsNamedItem) => item as AdminSettingsInstituteType,
} satisfies OrderedSettingsConfig<AdminSettingsInstituteType>;

const challengeCategorySettingsConfig = {
    key: "challengeCategory",
    table: "challenge_categories",
    toResult: (item: AdminSettingsNamedItem) => item as AdminSettingsChallengeCategory,
} satisfies OrderedSettingsConfig<AdminSettingsChallengeCategory>;

async function getOrderedSettingsItems<
    Item extends AdminSettingsInstituteType | AdminSettingsChallengeCategory,
>(pg: DatabasePool, config: OrderedSettingsConfig<Item>): Promise<Item[]> {
    const result = await pg.query<AdminSettingsNamedRow>(`
        SELECT id, name_en, name_bn, name_hi, sort_order, is_active, created_at, updated_at
        FROM ${config.table}
        ORDER BY sort_order, name_en
    `);

    return result.rows.map((row) => config.toResult(toSettingsNamedItem(row)));
}

async function getOrderedSettingsItem<
    Item extends AdminSettingsInstituteType | AdminSettingsChallengeCategory,
>(
    pg: DatabasePool,
    config: OrderedSettingsConfig<Item>,
    id: number,
): Promise<Item | null> {
    const result = await pg.query<AdminSettingsNamedRow>(
        `
        SELECT id, name_en, name_bn, name_hi, sort_order, is_active, created_at, updated_at
        FROM ${config.table}
        WHERE id = $1
        LIMIT 1
        `,
        [id],
    );

    return result.rows[0]
        ? config.toResult(toSettingsNamedItem(result.rows[0]))
        : null;
}

async function createOrderedSettingsItem<
    Item extends AdminSettingsInstituteType | AdminSettingsChallengeCategory,
>(
    pg: DatabasePool,
    config: OrderedSettingsConfig<Item>,
    input: UpsertAdminSettingsItemInput,
): Promise<Record<typeof config.key, Item>> {
    const names = normalizeLocalizedNameInput(input);
    const sortOrder = normalizeSortOrder(input.sortOrder);
    const isActive = normalizeOptionalBoolean(input.isActive);

    const result = await pg.query<AdminSettingsNamedRow>(
        `
        INSERT INTO ${config.table} (name_en, name_bn, name_hi, sort_order, is_active)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id, name_en, name_bn, name_hi, sort_order, is_active, created_at, updated_at
        `,
        [names.nameEn, names.nameBn, names.nameHi, sortOrder, isActive],
    );

    return {
        [config.key]: config.toResult(toSettingsNamedItem(result.rows[0])),
    } as Record<typeof config.key, Item>;
}

async function updateOrderedSettingsItem<
    Item extends AdminSettingsInstituteType | AdminSettingsChallengeCategory,
>(
    pg: DatabasePool,
    config: OrderedSettingsConfig<Item>,
    id: number,
    input: UpsertAdminSettingsItemInput,
): Promise<Record<typeof config.key, Item> | null> {
    const names = normalizeLocalizedNameInput(input);
    const sortOrder = normalizeSortOrder(input.sortOrder);
    const isActive = normalizeOptionalBoolean(input.isActive);

    const result = await pg.query<AdminSettingsNamedRow>(
        `
        UPDATE ${config.table}
        SET name_en = $1,
            name_bn = $2,
            name_hi = $3,
            sort_order = $4,
            is_active = $5,
            updated_at = NOW()
        WHERE id = $6
        RETURNING id, name_en, name_bn, name_hi, sort_order, is_active, created_at, updated_at
        `,
        [names.nameEn, names.nameBn, names.nameHi, sortOrder, isActive, id],
    );

    if (!result.rows[0]) return null;

    return {
        [config.key]: config.toResult(toSettingsNamedItem(result.rows[0])),
    } as Record<typeof config.key, Item>;
}

async function deleteOrderedSettingsItem<
    Item extends AdminSettingsInstituteType | AdminSettingsChallengeCategory,
>(
    pg: DatabasePool,
    config: OrderedSettingsConfig<Item>,
    id: number,
): Promise<Record<typeof config.key, Item> | null> {
    const item = await getOrderedSettingsItem(pg, config, id);
    if (!item) return null;

    return updateOrderedSettingsItem(pg, config, id, {
        isActive: false,
        nameBn: item.name.bn,
        nameEn: item.name.en,
        nameHi: item.name.hi,
        sortOrder: item.sortOrder ?? 0,
    });
}

async function getSettingsInstituteTypes(pg: DatabasePool) {
    return getOrderedSettingsItems(pg, instituteTypeSettingsConfig);
}

async function getSettingsInstituteType(pg: DatabasePool, id: number) {
    return getOrderedSettingsItem(pg, instituteTypeSettingsConfig, id);
}

async function createSettingsInstituteType(
    pg: DatabasePool,
    input: UpsertAdminSettingsItemInput,
) {
    return createOrderedSettingsItem(pg, instituteTypeSettingsConfig, input);
}

async function updateSettingsInstituteType(
    pg: DatabasePool,
    id: number,
    input: UpsertAdminSettingsItemInput,
) {
    return updateOrderedSettingsItem(pg, instituteTypeSettingsConfig, id, input);
}

async function deleteSettingsInstituteType(pg: DatabasePool, id: number) {
    return deleteOrderedSettingsItem(pg, instituteTypeSettingsConfig, id);
}

function toSettingsParticipantCategory(
    row: AdminSettingsNamedRow,
): AdminSettingsParticipantCategory {
    return {
        ...toSettingsNamedItem(row),
        code: row.code ?? "",
        sortOrder: Number(row.sort_order ?? 0),
    };
}

async function getSettingsParticipantCategories(
    pg: DatabasePool,
): Promise<AdminSettingsParticipantCategory[]> {
    const result = await pg.query<AdminSettingsNamedRow>(`
        SELECT id, code, name_en, name_bn, name_hi, sort_order, is_active, created_at, updated_at
        FROM participant_categories
        ORDER BY sort_order, name_en
    `);

    return result.rows.map(toSettingsParticipantCategory);
}

async function getSettingsParticipantCategory(
    pg: DatabasePool,
    id: number,
): Promise<AdminSettingsParticipantCategory | null> {
    const result = await pg.query<AdminSettingsNamedRow>(
        `
        SELECT id, code, name_en, name_bn, name_hi, sort_order, is_active, created_at, updated_at
        FROM participant_categories
        WHERE id = $1
        LIMIT 1
        `,
        [id],
    );

    return result.rows[0] ? toSettingsParticipantCategory(result.rows[0]) : null;
}

async function createSettingsParticipantCategory(
    pg: DatabasePool,
    input: UpsertAdminSettingsItemInput,
): Promise<{ participantCategory: AdminSettingsParticipantCategory }> {
    const names = normalizeLocalizedNameInput(input);
    const code = normalizeSettingsCode(input.code);
    const sortOrder = normalizeSortOrder(input.sortOrder);
    const isActive = normalizeOptionalBoolean(input.isActive);

    const result = await pg.query<AdminSettingsNamedRow>(
        `
        INSERT INTO participant_categories (code, name_en, name_bn, name_hi, sort_order, is_active)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id, code, name_en, name_bn, name_hi, sort_order, is_active, created_at, updated_at
        `,
        [code, names.nameEn, names.nameBn, names.nameHi, sortOrder, isActive],
    );

    return { participantCategory: toSettingsParticipantCategory(result.rows[0]) };
}

async function updateSettingsParticipantCategory(
    pg: DatabasePool,
    id: number,
    input: UpsertAdminSettingsItemInput,
): Promise<{ participantCategory: AdminSettingsParticipantCategory } | null> {
    const names = normalizeLocalizedNameInput(input);
    const code = normalizeSettingsCode(input.code);
    const sortOrder = normalizeSortOrder(input.sortOrder);
    const isActive = normalizeOptionalBoolean(input.isActive);

    const result = await pg.query<AdminSettingsNamedRow>(
        `
        UPDATE participant_categories
        SET code = $1,
            name_en = $2,
            name_bn = $3,
            name_hi = $4,
            sort_order = $5,
            is_active = $6,
            updated_at = NOW()
        WHERE id = $7
        RETURNING id, code, name_en, name_bn, name_hi, sort_order, is_active, created_at, updated_at
        `,
        [code, names.nameEn, names.nameBn, names.nameHi, sortOrder, isActive, id],
    );

    return result.rows[0]
        ? { participantCategory: toSettingsParticipantCategory(result.rows[0]) }
        : null;
}

async function deleteSettingsParticipantCategory(
    pg: DatabasePool,
    id: number,
): Promise<{ participantCategory: AdminSettingsParticipantCategory } | null> {
    const category = await getSettingsParticipantCategory(pg, id);
    if (!category) return null;

    return updateSettingsParticipantCategory(pg, id, {
        code: category.code,
        isActive: false,
        nameBn: category.name.bn,
        nameEn: category.name.en,
        nameHi: category.name.hi,
        sortOrder: category.sortOrder,
    });
}

async function getSettingsChallengeCategories(pg: DatabasePool) {
    return getOrderedSettingsItems(pg, challengeCategorySettingsConfig);
}

async function getSettingsChallengeCategory(pg: DatabasePool, id: number) {
    return getOrderedSettingsItem(pg, challengeCategorySettingsConfig, id);
}

async function createSettingsChallengeCategory(
    pg: DatabasePool,
    input: UpsertAdminSettingsItemInput,
) {
    return createOrderedSettingsItem(pg, challengeCategorySettingsConfig, input);
}

async function updateSettingsChallengeCategory(
    pg: DatabasePool,
    id: number,
    input: UpsertAdminSettingsItemInput,
) {
    return updateOrderedSettingsItem(pg, challengeCategorySettingsConfig, id, input);
}

async function deleteSettingsChallengeCategory(pg: DatabasePool, id: number) {
    return deleteOrderedSettingsItem(pg, challengeCategorySettingsConfig, id);
}

function normalizeUserRoleValue(value: unknown) {
    return normalizeUserRole(value);
}

function normalizeScopeNotes(value: unknown) {
    if (value === undefined || value === null || value === "") return [];

    if (Array.isArray(value)) {
        return value
            .map((item) => normalizeRequiredString(item))
            .filter(Boolean);
    }

    return String(value)
        .split("\n")
        .map((item) => item.trim())
        .filter(Boolean);
}

function normalizeRbacScope(value: unknown) {
    const scope = normalizeRequiredString(value);
    const match = [...rbacScopeValues].find(
        (item) => item.toLowerCase() === scope.toLowerCase(),
    );

    if (!match) {
        throw new AdminRuleError("Scope is invalid.");
    }

    return match;
}

function normalizeRbacAccessValue(value: unknown, label: string) {
    const access = normalizeRequiredString(value);
    const match = [...rbacAccessValues].find(
        (item) => item.toLowerCase() === access.toLowerCase(),
    );

    if (!match) {
        throw new AdminRuleError(`${label} is invalid.`);
    }

    return match;
}

function normalizeRbacRuleInput(input: UpsertAdminSettingsItemInput) {
    return {
        analyticsAccess: normalizeRbacAccessValue(
            input.analyticsAccess,
            "Reports & Analytics Access",
        ),
        applicationsAccess: normalizeRbacAccessValue(
            input.applicationsAccess,
            "Applications Access",
        ),
        description: normalizeRequiredString(input.description),
        isActive: normalizeOptionalBoolean(input.isActive),
        role: normalizeUserRoleValue(input.role),
        scope: normalizeRbacScope(input.scope),
        scopeNotes: normalizeScopeNotes(input.scopeNotes),
        settingsAccess: normalizeRbacAccessValue(
            input.settingsAccess,
            "Settings Access",
        ),
        usersAccess: normalizeRbacAccessValue(input.usersAccess, "Users Access"),
    };
}

async function assertActiveRbacRole(pg: DatabasePool, role: string) {
    const result = await pg.query<{ role: string }>(
        `
        SELECT role
        FROM user_roles
        WHERE role = $1
          AND is_active = TRUE
        LIMIT 1
        `,
        [role],
    );

    if (!result.rows[0]) {
        throw new AdminRuleError("Role must be an active user role.");
    }
}

async function getRbacRules(
    pg: DatabasePool,
): Promise<{ rbacRules: AdminRbacRule[] }> {
    const result = await pg.query<AdminRbacRuleRow>(`
        SELECT
            id,
            role,
            scope,
            description,
            applications_access,
            users_access,
            settings_access,
            analytics_access,
            scope_notes,
            is_active,
            created_at,
            updated_at
        FROM rbac_rules
        ORDER BY role
    `);

    return { rbacRules: result.rows.map(toAdminRbacRule) };
}

async function getRbacRule(
    pg: DatabasePool,
    id: number,
): Promise<{ rbacRule: AdminRbacRule } | null> {
    const result = await pg.query<AdminRbacRuleRow>(
        `
        SELECT
            id,
            role,
            scope,
            description,
            applications_access,
            users_access,
            settings_access,
            analytics_access,
            scope_notes,
            is_active,
            created_at,
            updated_at
        FROM rbac_rules
        WHERE id = $1
        LIMIT 1
        `,
        [id],
    );

    return result.rows[0] ? { rbacRule: toAdminRbacRule(result.rows[0]) } : null;
}

async function createRbacRule(
    pg: DatabasePool,
    input: UpsertAdminSettingsItemInput,
): Promise<{ rbacRule: AdminRbacRule }> {
    const values = normalizeRbacRuleInput(input);
    await assertActiveRbacRole(pg, values.role);
    const result = await pg.query<AdminRbacRuleRow>(
        `
        INSERT INTO rbac_rules (
            role,
            scope,
            description,
            applications_access,
            users_access,
            settings_access,
            analytics_access,
            scope_notes,
            is_active
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING
            id,
            role,
            scope,
            description,
            applications_access,
            users_access,
            settings_access,
            analytics_access,
            scope_notes,
            is_active,
            created_at,
            updated_at
        `,
        [
            values.role,
            values.scope,
            values.description,
            values.applicationsAccess,
            values.usersAccess,
            values.settingsAccess,
            values.analyticsAccess,
            values.scopeNotes,
            values.isActive,
        ],
    );

    return { rbacRule: toAdminRbacRule(result.rows[0]) };
}

async function updateRbacRule(
    pg: DatabasePool,
    id: number,
    input: UpsertAdminSettingsItemInput,
): Promise<{ rbacRule: AdminRbacRule } | null> {
    const values = normalizeRbacRuleInput(input);
    await assertActiveRbacRole(pg, values.role);
    const result = await pg.query<AdminRbacRuleRow>(
        `
        UPDATE rbac_rules
        SET role = $1,
            scope = $2,
            description = $3,
            applications_access = $4,
            users_access = $5,
            settings_access = $6,
            analytics_access = $7,
            scope_notes = $8,
            is_active = $9,
            updated_at = NOW()
        WHERE id = $10
        RETURNING
            id,
            role,
            scope,
            description,
            applications_access,
            users_access,
            settings_access,
            analytics_access,
            scope_notes,
            is_active,
            created_at,
            updated_at
        `,
        [
            values.role,
            values.scope,
            values.description,
            values.applicationsAccess,
            values.usersAccess,
            values.settingsAccess,
            values.analyticsAccess,
            values.scopeNotes,
            values.isActive,
            id,
        ],
    );

    return result.rows[0] ? { rbacRule: toAdminRbacRule(result.rows[0]) } : null;
}

const lockedSettingsUserRoles = new Set(["JURY_L1", "JURY_L2"]);

function assertSettingsUserRoleEditable(role: string) {
    if (lockedSettingsUserRoles.has(role)) {
        throw new AdminRuleError(`${role} cannot be edited.`);
    }
}

async function getSettingsUserRoles(
    pg: DatabasePool,
): Promise<AdminSettingsUserRole[]> {
    const result = await pg.query<AdminSettingsUserRoleRow>(`
        SELECT role, is_active
        FROM user_roles
        WHERE role NOT IN ('JURY_L1', 'JURY_L2')
        ORDER BY role
    `);

    return result.rows.map((row) => ({
        isActive: row.is_active,
        role: row.role,
    }));
}

async function getSettingsUserRole(
    pg: DatabasePool,
    role: string,
): Promise<AdminSettingsUserRole | null> {
    const normalizedRole = normalizeUserRoleValue(role);
    const result = await pg.query<AdminSettingsUserRoleRow>(
        `
        SELECT role, is_active
        FROM user_roles
        WHERE role = $1
        LIMIT 1
        `,
        [normalizedRole],
    );

    return result.rows[0]
        ? { isActive: result.rows[0].is_active, role: result.rows[0].role }
        : null;
}

async function createSettingsUserRole(
    pg: DatabasePool,
    input: UpsertAdminSettingsItemInput,
): Promise<{ userRole: AdminSettingsUserRole }> {
    const role = normalizeUserRoleValue(input.role);
    const isActive = normalizeOptionalBoolean(input.isActive);

    const result = await pg.query<AdminSettingsUserRoleRow>(
        `
        INSERT INTO user_roles (role, is_active)
        VALUES ($1, $2)
        RETURNING role, is_active
        `,
        [role, isActive],
    );

    return { userRole: { isActive: result.rows[0].is_active, role: result.rows[0].role } };
}

async function updateSettingsUserRole(
    pg: DatabasePool,
    role: string,
    input: UpsertAdminSettingsItemInput,
): Promise<{ userRole: AdminSettingsUserRole } | null> {
    const currentRole = normalizeUserRoleValue(role);
    assertSettingsUserRoleEditable(currentRole);
    const nextRole =
        input.role === undefined ? currentRole : normalizeUserRoleValue(input.role);
    assertSettingsUserRoleEditable(nextRole);
    const isActive = normalizeOptionalBoolean(input.isActive);

    const result = await pg.query<AdminSettingsUserRoleRow>(
        `
        UPDATE user_roles
        SET role = $1,
            is_active = $2
        WHERE role = $3
        RETURNING role, is_active
        `,
        [nextRole, isActive, currentRole],
    );

    return result.rows[0]
        ? { userRole: { isActive: result.rows[0].is_active, role: result.rows[0].role } }
        : null;
}

async function deleteSettingsUserRole(
    pg: DatabasePool,
    role: string,
): Promise<{ userRole: AdminSettingsUserRole } | null> {
    return updateSettingsUserRole(pg, role, { isActive: false });
}

async function getPageViewAnalytics(
    pg: DatabasePool,
): Promise<AdminPageViewAnalyticsResult> {
    const [summaryResult, trendResult] = await Promise.all([
        pg.query<PageViewAnalyticsRow>(`
            SELECT
                COUNT(*)::text AS total_page_views,
                COUNT(DISTINCT visitor_id)::text AS unique_visits,
                COALESCE(
                    ROUND(
                        AVG(duration_seconds) FILTER (
                            WHERE duration_seconds IS NOT NULL
                        )
                    ),
                    0
                )::text AS average_time_seconds
            FROM public.page_visits
        `),
        pg.query<PageViewAnalyticsTrendRow>(`
            WITH days AS (
                SELECT generate_series(
                    CURRENT_DATE - INTERVAL '29 days',
                    CURRENT_DATE,
                    INTERVAL '1 day'
                )::date AS analytics_date
            )

            SELECT
                days.analytics_date,
                COUNT(page_visits.id)::text AS page_views,
                COUNT(DISTINCT page_visits.visitor_id)::text AS unique_visits

            FROM days

            LEFT JOIN public.page_visits
                ON page_visits.created_at >= days.analytics_date
                AND page_visits.created_at < days.analytics_date + INTERVAL '1 day'

            GROUP BY days.analytics_date
            ORDER BY days.analytics_date
        `),
    ]);
    const row = summaryResult.rows[0];

    return {
        averageTimeSeconds: Number(row?.average_time_seconds ?? 0),
        totalPageViews: Number(row?.total_page_views ?? 0),
        trend: trendResult.rows.map((trendRow) => ({
            date:
                trendRow.analytics_date instanceof Date
                    ? trendRow.analytics_date.toISOString().slice(0, 10)
                    : String(trendRow.analytics_date).slice(0, 10),
            pageViews: Number(trendRow.page_views),
            uniqueVisits: Number(trendRow.unique_visits),
        })),
        uniqueVisits: Number(row?.unique_visits ?? 0),
    };
}

async function getDashboardCounts(
    pg: DatabasePool,
    access?: AdminAccessContext,
    filterStateId?: number,
    filterDistrictId?: number,
): Promise<AdminDashboardCountsResult> {
    const topRowUsesRegionalContext =
        hasScopedStateAccess(access) || hasScopedDistrictAccess(access);
    const summaryScope = topRowUsesRegionalContext
        ? {
              sql: `
                AND pa.state_id IN (
                    SELECT id
                    FROM public.states
                    WHERE LOWER(TRIM(name_en)) IN ('west bengal', 'bihar', 'jharkhand')
                )
              `,
              values: [],
          }
        : applicationScopeAndSql(access, "pa");
    const stateScope = topRowUsesRegionalContext
        ? { sql: "", values: [] }
        : applicationScopeAndSql(access, "pa");
    const categoryScope = applicationScopeAndSql(
        access,
        "pa",
        filterStateId,
        filterDistrictId,
    );
    const modeScope = applicationScopeAndSql(
        access,
        "pa",
        filterStateId,
        filterDistrictId,
    );
    const [
        summaryResult,
        stateResult,
        participantCategoryResult,
        participationModeResult,
        scopedStateResult,
        scopedDistrictResult,
    ] = await Promise.all([
        // =========================================================
        // 1. TOTAL APPLICATIONS + THIS WEEK
        // =========================================================
        pg.query<ApplicationSummaryCountRow>(
            `
            SELECT
                COUNT(*)::text AS total,

                COUNT(*) FILTER (
                    WHERE submitted_at >= date_trunc('week', NOW())
                )::text AS this_week

            FROM public.participant_applications pa

            WHERE pa.status = 'submitted'
              ${summaryScope.sql}
        `,
            summaryScope.values,
        ),

        // =========================================================
        // 2. STATE-WISE APPLICATION COUNTS
        // =========================================================
        pg.query<StateApplicationCountRow>(
            `
            WITH target_states(key, label, sort_order) AS (
                VALUES
                    ('bihar', 'Bihar', 1),
                    ('jharkhand', 'Jharkhand', 2),
                    ('westBengal', 'West Bengal', 3)
            )

            SELECT
                ts.key,
                ts.label,
                COUNT(pa.id)::text AS count

            FROM target_states ts

            LEFT JOIN public.states s
                ON LOWER(TRIM(s.name_en)) = LOWER(TRIM(ts.label))

            LEFT JOIN public.participant_applications pa
                ON pa.state_id = s.id
                AND pa.status = 'submitted'
                ${stateScope.sql}

            GROUP BY
                ts.key,
                ts.label,
                ts.sort_order

            ORDER BY ts.sort_order
        `,
            stateScope.values,
        ),

        // =========================================================
        // 3. PARTICIPANT CATEGORY COUNTS
        //    Junior / Open
        // =========================================================
        pg.query<ParticipantCategoryCountRow>(
            `
            WITH target_categories(key, code, label, sort_order) AS (
                VALUES
                    ('junior', 'JUNIOR', 'Junior', 1),
                    ('open', 'OPEN', 'Open', 2)
            )

            SELECT
                tc.key,
                tc.label,
                COUNT(pa.id)::text AS count

            FROM target_categories tc

            LEFT JOIN public.participant_categories pc
                ON UPPER(TRIM(pc.code)) = tc.code

            LEFT JOIN public.participant_applications pa
                ON pa.participant_category_id = pc.id
                AND pa.status = 'submitted'
                ${categoryScope.sql}

            GROUP BY
                tc.key,
                tc.label,
                tc.sort_order

            ORDER BY tc.sort_order
        `,
            categoryScope.values,
        ),

        // =========================================================
        // 4. PARTICIPATION MODE COUNTS
        //    Participation mode counts
        // =========================================================
        pg.query<ParticipationModeCountRow>(
            `
            WITH target_modes(key, db_value, label, sort_order) AS (
                VALUES
                    ('single', 'Individual', 'Individual', 1),
                    ('team', 'Team', 'Team', 2)
            )

            SELECT
                tm.key,
                tm.label,
                COUNT(pa.id)::text AS count

            FROM target_modes tm

            LEFT JOIN public.participant_applications pa
                ON pa.participation_mode = tm.db_value
                AND pa.status = 'submitted'
                ${modeScope.sql}

            GROUP BY
                tm.key,
                tm.label,
                tm.sort_order

            ORDER BY tm.sort_order
        `,
            modeScope.values,
        ),
        pg.query<ApplicationSummaryCountRow>(
            `
            SELECT
                COUNT(*)::text AS total,
                COUNT(*) FILTER (
                    WHERE submitted_at >= date_trunc('week', NOW())
                )::text AS this_week
            FROM public.participant_applications pa
            WHERE pa.status = 'submitted'
              AND pa.state_id = $1
        `,
            [access?.stateId ?? 0],
        ),
        pg.query<ApplicationSummaryCountRow>(
            `
            SELECT
                COUNT(*)::text AS total,
                COUNT(*) FILTER (
                    WHERE submitted_at >= date_trunc('week', NOW())
                )::text AS this_week
            FROM public.participant_applications pa
            WHERE pa.status = 'submitted'
              AND pa.state_id = $1
              AND pa.district_id = $2
        `,
            [access?.stateId ?? 0, access?.districtId ?? 0],
        ),
    ]);

    // =============================================================
    // DEFAULT SUMMARY
    // =============================================================

    const summary = summaryResult.rows[0] ?? {
        total: "0",
        this_week: "0",
    };

    // =============================================================
    // RESPONSE
    // =============================================================

    const topCards: AdminDashboardCountsResult["cards"] = hasScopedDistrictAccess(access)
        ? [
              {
                  key: "totalApplications" as const,
                  label: "Total (Region)",
                  count: Number(summary.total),
                  detail: `+${Number(summary.this_week)} this week`,
              },
              {
                  key: "stateApplications" as const,
                  label: "State Count",
                  count: Number(scopedStateResult.rows[0]?.total ?? 0),
                  detail: "State wise count",
              },
              {
                  key: "districtApplications" as const,
                  label: "District Count",
                  count: Number(scopedDistrictResult.rows[0]?.total ?? 0),
                  detail: "District wise count",
              },
          ]
        : [
            // -----------------------------------------------------
            // Total Applications
            // -----------------------------------------------------
            {
                key: "totalApplications",
                label: topRowUsesRegionalContext
                    ? "Total (Region)"
                    : "Total Applications",
                count: Number(summary.total),
                detail: `+${Number(summary.this_week)} this week`,
            },

            // -----------------------------------------------------
            // State-wise Counts
            // -----------------------------------------------------
            ...stateResult.rows.map((row) => ({
                key: row.key,
                label: row.label,
                count: Number(row.count),
                detail: "State wise count",
            })),
          ];

    return {
        cards: [
            ...topCards,

            // -----------------------------------------------------
            // Participant Categories
            // -----------------------------------------------------
            ...participantCategoryResult.rows.map((row) => ({
                key: row.key,
                label: row.label,
                count: Number(row.count),
                detail: "Participant Category",
            })),

            // -----------------------------------------------------
            // Participation Modes
            // -----------------------------------------------------
            ...participationModeResult.rows.map((row) => ({
                key: row.key,
                label: row.label,
                count: Number(row.count),
                detail: "Participation Mode",
            })),
        ],
    };
}

async function getApplications(
    pg: DatabasePool,
    options: AdminApplicationQueryOptions = {},
): Promise<AdminApplicationsResult> {
    const page = Math.max(1, Math.floor(options.page ?? 1));
    const pageSize = Math.min(200, Math.max(1, Math.floor(options.pageSize ?? 10)));
    const offset = (page - 1) * pageSize;
    const sortBy = options.sortBy ?? "status";
    const sortDirection = options.sortDirection === "desc" ? "DESC" : "ASC";
    const status =
        options.status && applicationStatuses.has(options.status)
            ? options.status
            : undefined;
    const search = options.search?.trim();
    const canViewSensitiveContact = isSuperAdmin(options.access);
    const values: unknown[] = [];
    const where: string[] = [];

    if (options.applicationId) {
        values.push(options.applicationId);
        where.push(`pa.id = $${values.length}`);
    } else if (options.includeIncomplete && isSuperAdmin(options.access)) {
        // SUPERADMIN only: list submitted and in-progress applications
        // together. Withdrawn applications stay excluded.
        values.push(incompleteListingStatuses);
        where.push(`pa.status = ANY($${values.length}::text[])`);
    } else if (status) {
        values.push(status);
        where.push(`pa.status = $${values.length}`);
    }

    appendApplicationScopeCondition(where, values, options.access);

    if (search) {
        values.push(`%${search.toLowerCase()}%`);
        // Keep the searchable set to what admins actually look applications up
        // by. Every extra column (or subquery) is scanned with a leading-wildcard
        // LIKE for each application, which cannot use an index.
        const applicantSensitiveSearchFields = canViewSensitiveContact
            ? `
                    p.email,
                    p.mobile,
            `
            : "";
        const teamSensitiveSearchFields = canViewSensitiveContact
            ? `
                        , search_atm.email
                        , search_atm.mobile
                        , search_member_participant.email
                        , search_member_participant.mobile
            `
            : "";
        where.push(`
            (
                LOWER(CONCAT_WS(
                    ' ',
                    pa.application_number,
                    pa.city,
                    pa.institute_name,
                    p.full_name,
                    ${applicantSensitiveSearchFields}
                    s.name_en,
                    s.name_bn,
                    s.name_hi,
                    d.name_en,
                    d.name_bn,
                    d.name_hi,
                    pc.name_en,
                    pc.name_bn,
                    pc.name_hi,
                    cc.name_en,
                    cc.name_bn,
                    cc.name_hi,
                    c.title_en,
                    c.title_bn,
                    c.title_hi
                )) LIKE $${values.length}
                OR EXISTS (
                    SELECT 1
                    FROM public.application_team_members search_atm
                    LEFT JOIN public.participants search_member_participant
                        ON search_member_participant.id = search_atm.participant_id
                    WHERE search_atm.application_id = pa.id
                      AND LOWER(CONCAT_WS(
                        ' ',
                        search_atm.full_name,
                        search_member_participant.full_name
                        ${teamSensitiveSearchFields}
                      )) LIKE $${values.length}
                )
            )
        `);
    }

    values.push(pageSize);
    const limitParameter = `$${values.length}`;
    values.push(offset);
    const offsetParameter = `$${values.length}`;
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const orderBySql = `${applicationSortExpressions[sortBy]} ${sortDirection} NULLS LAST, pa.id DESC`;

    const result = await pg.query<ApplicationDetailsRow>(
        `
        SELECT
        COUNT(*) OVER()::text AS total_count,
        jsonb_build_object(
            'id', pa.id,
            'applicationNumber', pa.application_number,
            'status', pa.status,
            'formLanguage', pa.form_language,
            'participationMode', pa.participation_mode,
            'teamLeadTeamMemberId', pa.team_lead_team_member_id,
            'submittedAt', pa.submitted_at,
            'createdAt', pa.created_at,
            'updatedAt', pa.updated_at,
            'profile', jsonb_build_object(
                'stateId', pa.state_id,
                'districtId', pa.district_id,
                'city', pa.city,
                'pinCode', pa.pin_code,
                'address', pa.address,
                'participantCategoryId', pa.participant_category_id,
                'instituteTypeId', pa.institute_type_id,
                'instituteName', pa.institute_name,
                'otherInstituteType', pa.other_institute_type,
                'highestEducationalQualification', pa.highest_educational_qualification,
                'lastAttendedEducationalInstitute', pa.last_attended_educational_institute,
                'yearOfPassing', pa.year_of_passing
            ),
            'proposal', jsonb_build_object(
                'challengeCategoryId', pa.challenge_category_id,
                'problemLocation', pa.problem_location,
                'proposedSolution', pa.proposed_solution,
                'technologyMethod', pa.technology_method,
                'implementationRoute', pa.implementation_route,
                'costFunding', pa.cost_funding,
                'beneficiaries', pa.beneficiaries,
                'projectTimeline', pa.project_timeline,
                'expectedImpact', pa.expected_impact,
                'scalability', pa.scalability,
                'prototypePilot', pa.prototype_pilot,
                'mentorAcknowledgeTo', pa.mentor_acknowledge_to,
                'intellectualPropertyPublication', pa.intellectual_property_publication,
                'videoUrl', pa.video_url
            ),
            'participant', jsonb_build_object(
                'id', p.id,
                'fullName', p.full_name,
                'email', p.email,
                'mobile', p.mobile,
                'dateOfBirth', p.date_of_birth,
                'gender', p.gender,
                'emailVerified', p.email_verified,
                'emailVerifiedAt', p.email_verified_at,
                'createdAt', p.created_at,
                'updatedAt', p.updated_at
            ),
            'challenge', CASE
                WHEN c.id IS NULL THEN NULL
                ELSE jsonb_build_object(
                    'id', c.id,
                    'code', c.code,
                    'title', jsonb_build_object(
                        'en', c.title_en,
                        'bn', c.title_bn,
                        'hi', c.title_hi
                    ),
                    'description', jsonb_build_object(
                        'en', c.description_en,
                        'bn', c.description_bn,
                        'hi', c.description_hi
                    ),
                    'startsAt', c.starts_at,
                    'endsAt', c.ends_at,
                    'status', c.status,
                    'isActive', c.is_active
                )
            END,
            'state', CASE
                WHEN s.id IS NULL THEN NULL
                ELSE jsonb_build_object(
                    'id', s.id,
                    'name', jsonb_build_object(
                        'en', s.name_en,
                        'bn', s.name_bn,
                        'hi', s.name_hi
                    )
                )
            END,
            'district', CASE
                WHEN d.id IS NULL THEN NULL
                ELSE jsonb_build_object(
                    'id', d.id,
                    'stateId', d.state_id,
                    'name', jsonb_build_object(
                        'en', d.name_en,
                        'bn', d.name_bn,
                        'hi', d.name_hi
                    )
                )
            END,
            'participantCategory', CASE
                WHEN pc.id IS NULL THEN NULL
                ELSE jsonb_build_object(
                    'id', pc.id,
                    'code', pc.code,
                    'name', jsonb_build_object(
                        'en', pc.name_en,
                        'bn', pc.name_bn,
                        'hi', pc.name_hi
                    )
                )
            END,
            'instituteType', CASE
                WHEN it.id IS NULL THEN NULL
                ELSE jsonb_build_object(
                    'id', it.id,
                    'name', jsonb_build_object(
                        'en', it.name_en,
                        'bn', it.name_bn,
                        'hi', it.name_hi
                    )
                )
            END,
            'challengeCategory', CASE
                WHEN cc.id IS NULL THEN NULL
                ELSE jsonb_build_object(
                    'id', cc.id,
                    'name', jsonb_build_object(
                        'en', cc.name_en,
                        'bn', cc.name_bn,
                        'hi', cc.name_hi
                    )
                )
            END,
            'teamMembers', COALESCE((
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'id', atm.id,
                        'applicationId', atm.application_id,
                        'participantId', atm.participant_id,
                        'fullName', atm.full_name,
                        'email', atm.email,
                        'mobile', atm.mobile,
                        'isApplicant', atm.is_applicant,
                        'sortOrder', atm.sort_order,
                        'createdAt', atm.created_at,
                        'updatedAt', atm.updated_at,
                        'participant', CASE
                            WHEN member_participant.id IS NULL THEN NULL
                            ELSE jsonb_build_object(
                                'id', member_participant.id,
                                'fullName', member_participant.full_name,
                                'email', member_participant.email,
                                'mobile', member_participant.mobile,
                                'emailVerified', member_participant.email_verified,
                                'emailVerifiedAt', member_participant.email_verified_at
                            )
                        END
                    )
                    ORDER BY atm.sort_order, atm.id
                )
                FROM public.application_team_members atm
                LEFT JOIN public.participants member_participant
                    ON member_participant.id = atm.participant_id
                WHERE atm.application_id = pa.id
            ), '[]'::jsonb),
            'documents', COALESCE((
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'id', ad.id,
                        'applicationId', ad.application_id,
                        'uploadedByMemberId', ad.uploaded_by_member_id,
                        'documentType', ad.document_type,
                        'languageCode', ad.language_code,
                        'originalFileName', ad.original_file_name,
                        'storageKey', ad.storage_key,
                        'publicUrl', ad.public_url,
                        'mimeType', ad.mime_type,
                        'fileSizeBytes', ad.file_size_bytes,
                        'checksumSha256', ad.checksum_sha256,
                        'sortOrder', ad.sort_order,
                        'createdAt', ad.created_at,
                        'updatedAt', ad.updated_at
                    )
                    ORDER BY ad.sort_order, ad.id
                )
                FROM public.application_documents ad
                WHERE ad.application_id = pa.id
            ), '[]'::jsonb),
            'formSaves', COALESCE((
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'id', afs.id,
                        'applicationId', afs.application_id,
                        'savedByMemberId', afs.saved_by_member_id,
                        'languageCode', afs.language_code,
                        'formData', afs.form_data,
                        'isCurrent', afs.is_current,
                        'createdAt', afs.created_at
                    )
                    ORDER BY afs.created_at DESC, afs.id DESC
                )
                FROM public.application_form_saves afs
                WHERE afs.application_id = pa.id
            ), '[]'::jsonb),
            'isLocked', EXISTS (
                SELECT 1 FROM public.jury_evaluations je
                WHERE je.application_id = pa.id
            ) OR EXISTS (
                SELECT 1
                FROM public.app_settings aps
                JOIN public.states st_lock ON st_lock.id = pa.state_id
                WHERE aps.is_active = TRUE
                  AND EXISTS (
                      SELECT 1 FROM public.app_settings flag
                      WHERE flag.is_active = TRUE
                        AND flag.setting_key = 'JURY_DISTRICT_EVALUATION_' || CASE
                            WHEN LOWER(TRIM(st_lock.name_en)) = 'bihar' THEN 'BI'
                            WHEN LOWER(TRIM(st_lock.name_en)) = 'jharkhand' THEN 'JH'
                            WHEN LOWER(TRIM(st_lock.name_en)) = 'west bengal' THEN 'WB'
                        END
                        AND LOWER(TRIM(flag.setting_value)) = 'true'
                  )
                  AND aps.setting_key = 'JURY_DISTRICT_EVALUATION_START_DATE_' || CASE
                      WHEN LOWER(TRIM(st_lock.name_en)) = 'bihar' THEN 'BI'
                      WHEN LOWER(TRIM(st_lock.name_en)) = 'jharkhand' THEN 'JH'
                      WHEN LOWER(TRIM(st_lock.name_en)) = 'west bengal' THEN 'WB'
                      ELSE NULL
                  END
                  AND CASE
                      WHEN LOWER(TRIM(st_lock.name_en)) IN ('bihar', 'jharkhand', 'west bengal') THEN TRUE
                      ELSE FALSE
                  END
                  AND aps.setting_value ~ '^\s*\S'
                  AND aps.setting_value::timestamptz <= NOW()
            ),
            'verification', jsonb_build_object(
                'emailTokens', COALESCE((
                    SELECT jsonb_agg(
                        jsonb_build_object(
                            'id', pet.id,
                            'participantId', pet.participant_id,
                            'applicationId', pet.application_id,
                            'expiresAt', pet.expires_at,
                            'consumedAt', pet.consumed_at,
                            'createdAt', pet.created_at
                        )
                        ORDER BY pet.created_at DESC, pet.id DESC
                    )
                    FROM public.participant_email_verification_tokens pet
                    WHERE pet.application_id = pa.id
                       OR pet.participant_id = pa.participant_id
                ), '[]'::jsonb),
                'loginTokens', COALESCE((
                    SELECT jsonb_agg(
                        jsonb_build_object(
                            'id', plt.id,
                            'applicationId', plt.application_id,
                            'memberId', plt.member_id,
                            'email', plt.email,
                            'expiresAt', plt.expires_at,
                            'consumedAt', plt.consumed_at,
                            'createdAt', plt.created_at
                        )
                        ORDER BY plt.created_at DESC, plt.id DESC
                    )
                    FROM public.participant_login_verification_tokens plt
                    WHERE plt.application_id = pa.id
                ), '[]'::jsonb),
                'emailAttempts', COALESCE((
                    SELECT jsonb_agg(
                        jsonb_build_object(
                            'id', pea.id,
                            'email', pea.email,
                            'mobile', pea.mobile,
                            'firstRequestedAt', pea.first_requested_at,
                            'lastSentAt', pea.last_sent_at,
                            'sendCount', pea.send_count,
                            'lockedUntil', pea.locked_until,
                            'createdAt', pea.created_at,
                            'updatedAt', pea.updated_at
                        )
                        ORDER BY pea.updated_at DESC, pea.id DESC
                    )
                    FROM public.participant_email_verification_attempts pea
                    WHERE LOWER(pea.email::text) = LOWER(p.email::text)
                       OR pea.mobile = p.mobile
                ), '[]'::jsonb),
                'loginAttempts', COALESCE((
                    SELECT jsonb_agg(
                        jsonb_build_object(
                            'id', pla.id,
                            'email', pla.email,
                            'firstRequestedAt', pla.first_requested_at,
                            'lastSentAt', pla.last_sent_at,
                            'sendCount', pla.send_count,
                            'lockedUntil', pla.locked_until,
                            'createdAt', pla.created_at,
                            'updatedAt', pla.updated_at
                        )
                        ORDER BY pla.updated_at DESC, pla.id DESC
                    )
                    FROM public.participant_login_verification_attempts pla
                    WHERE LOWER(pla.email::text) = LOWER(p.email::text)
                ), '[]'::jsonb)
            )
        ) AS application
        FROM public.participant_applications pa
        JOIN public.participants p
            ON p.id = pa.participant_id
        LEFT JOIN public.challenges c
            ON c.id = pa.challenge_id
        LEFT JOIN public.states s
            ON s.id = pa.state_id
        LEFT JOIN public.districts d
            ON d.id = pa.district_id
        LEFT JOIN public.participant_categories pc
            ON pc.id = pa.participant_category_id
        LEFT JOIN public.institute_types it
            ON it.id = pa.institute_type_id
        LEFT JOIN public.challenge_categories cc
            ON cc.id = pa.challenge_category_id
        ${whereSql}
        ORDER BY ${orderBySql}
        LIMIT ${limitParameter}
        OFFSET ${offsetParameter}
        `,
        values,
    );
    const total = Number(result.rows[0]?.total_count ?? 0);

    return {
        applications: result.rows.map((row) =>
            canViewSensitiveContact
                ? row.application
                : (maskSensitiveApplicationData(
                      row.application,
                  ) as AdminApplicationDetails),
        ),
        pagination: {
            page,
            pageSize,
            total,
            totalPages: Math.max(1, Math.ceil(total / pageSize)),
        },
    };
}

function addApplicationUpdateValue(
    updates: Map<string, unknown>,
    fieldName: string,
    field: ApplicationUpdateField,
    value: unknown,
) {
    let normalized: null | number | string;

    try {
        normalized = field.normalize(value);
    } catch (error) {
        if (error instanceof AdminRuleError) {
            throw new AdminRuleError(`${fieldName}: ${error.message}`);
        }

        throw error;
    }

    if (normalized === null && !field.nullable) {
        throw new AdminRuleError(`${fieldName} cannot be null.`);
    }

    updates.set(field.column, normalized);
}

function collectApplicationUpdateValues(values: Record<string, unknown>) {
    const applicationUpdates = new Map<string, unknown>();
    const participantUpdates = new Map<string, unknown>();
    const allowedTopLevelFields = new Set([
        ...Object.keys(applicationUpdateFields),
        "participant",
        "profile",
        "proposal",
    ]);

    for (const key of Object.keys(values)) {
        if (!allowedTopLevelFields.has(key)) {
            throw new AdminRuleError(`${key} is not an editable field.`);
        }
    }

    for (const [key, field] of Object.entries(applicationUpdateFields)) {
        if (Object.hasOwn(values, key)) {
            addApplicationUpdateValue(applicationUpdates, key, field, values[key]);
        }
    }

    if (Object.hasOwn(values, "participant")) {
        if (!isPlainObject(values.participant)) {
            throw new AdminRuleError("participant must be an object.");
        }

        for (const [key, value] of Object.entries(values.participant)) {
            const field = participantUpdateFields[key];

            if (!field) {
                throw new AdminRuleError(
                    `participant.${key} is not an editable field.`,
                );
            }

            addApplicationUpdateValue(
                participantUpdates,
                `participant.${key}`,
                field,
                value,
            );
        }
    }

    if (Object.hasOwn(values, "profile")) {
        if (!isPlainObject(values.profile)) {
            throw new AdminRuleError("profile must be an object.");
        }

        for (const [key, value] of Object.entries(values.profile)) {
            const field = applicationProfileUpdateFields[key];

            if (!field) {
                throw new AdminRuleError(
                    `profile.${key} is not an editable field.`,
                );
            }

            addApplicationUpdateValue(
                applicationUpdates,
                `profile.${key}`,
                field,
                value,
            );
        }
    }

    if (Object.hasOwn(values, "proposal")) {
        if (!isPlainObject(values.proposal)) {
            throw new AdminRuleError("proposal must be an object.");
        }

        for (const [key, value] of Object.entries(values.proposal)) {
            const field = applicationProposalUpdateFields[key];

            if (!field) {
                throw new AdminRuleError(
                    `proposal.${key} is not an editable field.`,
                );
            }

            addApplicationUpdateValue(
                applicationUpdates,
                `proposal.${key}`,
                field,
                value,
            );
        }
    }

    return {
        applicationUpdates,
        participantUpdates,
    };
}

async function updateApplication(
    pg: DatabasePool,
    input: UpdateAdminApplicationInput,
    access?: AdminAccessContext,
): Promise<UpdateAdminApplicationResult | null> {
    assertSuperAdmin(access);

    const { applicationUpdates, participantUpdates } =
        collectApplicationUpdateValues(input.values);

    if (!applicationUpdates.size && !participantUpdates.size) {
        throw new AdminRuleError("At least one editable field is required.");
    }

    const client = await pg.connect();

    try {
        await client.query("BEGIN");

        const existsValues: unknown[] = [input.applicationId];
        const existsWhere = ["pa.id = $1"];
        appendApplicationScopeCondition(existsWhere, existsValues, access, "pa");
        const exists = await client.query<{ id: string; participant_id: string }>(
            `
            SELECT pa.id, pa.participant_id
            FROM public.participant_applications pa
            WHERE ${existsWhere.join(" AND ")}
            LIMIT 1
            `,
            existsValues,
        );

        if (!exists.rows[0]) {
            await client.query("ROLLBACK");
            return null;
        }

        // Block editing once the enabled jury evaluation window has opened.
        const stateRow = await client.query<{ state_name: string }>(
            `SELECT LOWER(TRIM(st.name_en)) AS state_name
             FROM public.participant_applications pa
             JOIN public.states st ON st.id = pa.state_id
             WHERE pa.id = $1 LIMIT 1`,
            [input.applicationId],
        );
        const stateName = stateRow.rows[0]?.state_name;
        if (stateName) {
            const code = juryStateCode(stateName);
            if (code) {
                const settingRows = await client.query<{ setting_key: string; setting_value: string }>(
                    `SELECT setting_key, setting_value FROM public.app_settings
                     WHERE is_active = TRUE AND setting_key = ANY($1::text[])`,
                    [[`JURY_DISTRICT_EVALUATION_${code}`, `JURY_DISTRICT_EVALUATION_START_DATE_${code}`]],
                );
                const startDate = juryEvaluationStartDate(Object.fromEntries(settingRows.rows.map((row) => [row.setting_key, row.setting_value])), code);
                if (startDate && startDate.getTime() <= Date.now()) {
                    throw new AdminRuleError(
                        "This application is under jury evaluation and can no longer be edited.",
                        403,
                    );
                }
            }
        }

        const evaluationStarted = await client.query<{ started: boolean }>(
            `SELECT EXISTS (SELECT 1 FROM public.jury_evaluations WHERE application_id = $1) AS started`,
            [input.applicationId],
        );
        if (evaluationStarted.rows[0]?.started) {
            throw new AdminRuleError("This application is under jury evaluation and can no longer be edited.", 403);
        }

        if (applicationUpdates.size) {
            const setClauses: string[] = [];
            const values: unknown[] = [];

            for (const [column, value] of applicationUpdates) {
                values.push(value);
                setClauses.push(`${column} = $${values.length}`);
            }

            values.push(input.applicationId);

            await client.query(
                `
                UPDATE public.participant_applications
                SET ${setClauses.join(", ")}
                WHERE id = $${values.length}
                `,
                values,
            );
        }

        if (participantUpdates.size) {
            const setClauses: string[] = [];
            const values: unknown[] = [];

            for (const [column, value] of participantUpdates) {
                values.push(value);
                setClauses.push(`${column} = $${values.length}`);
            }

            values.push(exists.rows[0].participant_id);

            await client.query(
                `
                UPDATE public.participants
                SET ${setClauses.join(", ")}
                WHERE id = $${values.length}
                `,
                values,
            );
        }

        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }

    const result = await getApplications(pg, {
        access,
        applicationId: input.applicationId,
        pageSize: 1,
    });
    const application = result.applications[0];

    return application ? { application } : null;
}

async function deleteApplication(
    pg: DatabasePool,
    applicationId: number,
    access?: AdminAccessContext,
): Promise<DeleteAdminApplicationResult | null> {
    assertSuperAdmin(access);

    const client = await pg.connect();

    try {
        await client.query("BEGIN");

        const values: unknown[] = [applicationId];
        const where = ["pa.id = $1"];
        appendApplicationScopeCondition(where, values, access, "pa");
        const applicationResult = await client.query<DeletedApplicationRow>(
            `
            SELECT pa.id::text, pa.application_number
            FROM public.participant_applications pa
            WHERE ${where.join(" AND ")}
            LIMIT 1
            `,
            values,
        );
        const application = applicationResult.rows[0];

        if (!application) {
            await client.query("ROLLBACK");
            return null;
        }

        // Block deletion once the enabled jury evaluation window has opened.
        const stateRow = await client.query<{ state_name: string }>(
            `SELECT LOWER(TRIM(st.name_en)) AS state_name
             FROM public.participant_applications pa
             JOIN public.states st ON st.id = pa.state_id
             WHERE pa.id = $1 LIMIT 1`,
            [applicationId],
        );
        const stateName = stateRow.rows[0]?.state_name;
        if (stateName) {
            const code = juryStateCode(stateName);
            if (code) {
                const settingRows = await client.query<{ setting_key: string; setting_value: string }>(
                    `SELECT setting_key, setting_value FROM public.app_settings
                     WHERE is_active = TRUE AND setting_key = ANY($1::text[])`,
                    [[`JURY_DISTRICT_EVALUATION_${code}`, `JURY_DISTRICT_EVALUATION_START_DATE_${code}`]],
                );
                const startDate = juryEvaluationStartDate(Object.fromEntries(settingRows.rows.map((row) => [row.setting_key, row.setting_value])), code);
                if (startDate && startDate.getTime() <= Date.now()) {
                    throw new AdminRuleError(
                        "This application is under jury evaluation and can no longer be deleted.",
                        403,
                    );
                }
            }
        }

        const evaluationStarted = await client.query<{ started: boolean }>(
            `SELECT EXISTS (SELECT 1 FROM public.jury_evaluations WHERE application_id = $1) AS started`,
            [applicationId],
        );
        if (evaluationStarted.rows[0]?.started) {
            throw new AdminRuleError("This application is under jury evaluation and can no longer be deleted.", 403);
        }

        const documentsResult =
            await client.query<DeletedApplicationDocumentRow>(
                `
                SELECT
                    file_size_bytes::text,
                    mime_type,
                    original_file_name,
                    storage_key
                FROM public.application_documents
                WHERE application_id = $1
                `,
                [applicationId],
            );

        await client.query(
            `
            DELETE FROM public.participant_applications
            WHERE id = $1
            `,
            [applicationId],
        );

        await client.query("COMMIT");

        return {
            application: {
                applicationNumber: application.application_number,
                id: Number(application.id),
            },
            documents: documentsResult.rows.map((row) => ({
                fileSizeBytes: Number(row.file_size_bytes),
                mimeType: row.mime_type,
                originalFileName: row.original_file_name,
                storageKey: row.storage_key,
            })),
        };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function getApplicationDocumentDownload(
    pg: DatabasePool,
    input: {
        applicationId: number;
        documentId: number;
    },
    access?: AdminAccessContext,
): Promise<AdminApplicationDocumentDownload | null> {
    const values: unknown[] = [input.documentId, input.applicationId];
    const where = ["ad.id = $1", "ad.application_id = $2"];
    appendApplicationScopeCondition(where, values, access, "pa");
    const result = await pg.query<ApplicationDocumentDownloadRow>(
        `
        SELECT
            ad.file_size_bytes::text,
            ad.mime_type,
            ad.original_file_name,
            ad.storage_key
        FROM public.application_documents ad
        JOIN public.participant_applications pa
            ON pa.id = ad.application_id
        WHERE ${where.join(" AND ")}
        LIMIT 1
        `,
        values,
    );
    const row = result.rows[0];

    if (!row) return null;

    return {
        fileSizeBytes: Number(row.file_size_bytes),
        mimeType: row.mime_type,
        originalFileName: row.original_file_name,
        storageKey: row.storage_key,
    };
}

async function deleteApplicationDocument(
    pg: DatabasePool,
    input: {
        applicationId: number;
        documentId: number;
    },
    access?: AdminAccessContext,
): Promise<DeleteAdminApplicationDocumentResult | null> {
    assertSuperAdmin(access);

    const values: unknown[] = [input.documentId, input.applicationId];
    const where = ["ad.id = $1", "ad.application_id = $2"];
    appendApplicationScopeCondition(where, values, access, "pa");
    const result = await pg.query<
        ApplicationDocumentDownloadRow & {
            id: string;
        }
    >(
        `
        DELETE FROM public.application_documents ad
        USING public.participant_applications pa
        WHERE pa.id = ad.application_id
          AND ${where.join(" AND ")}
        RETURNING
            ad.id::text,
            ad.file_size_bytes::text,
            ad.mime_type,
            ad.original_file_name,
            ad.storage_key
        `,
        values,
    );
    const row = result.rows[0];

    if (!row) return null;

    return {
        document: {
            fileSizeBytes: Number(row.file_size_bytes),
            id: Number(row.id),
            mimeType: row.mime_type,
            originalFileName: row.original_file_name,
            storageKey: row.storage_key,
        },
    };
}

async function getDashboardOrganisationTypeCounts(
    pg: DatabasePool,
    access?: AdminAccessContext,
): Promise<AdminDashboardOrganisationTypeCountsResult> {
    const scope = applicationScopeAndSql(access, "pa");
    const result = await pg.query<OrganisationTypeCountRow>(
        `
        WITH target_organisation_types(
            key,
            participant_category_code,
            institute_type_name,
            label,
            sort_order
        ) AS (
            VALUES
                ('juniorSchool', 'JUNIOR', 'School', 'School', 1),
                ('juniorIti', 'JUNIOR', 'ITI', 'ITI', 2),
                ('juniorDiploma', 'JUNIOR', 'Diploma', 'Diploma', 3),
                (
                    'juniorUndergraduate',
                    'JUNIOR',
                    'Undergraduate',
                    'Undergraduate',
                    4
                ),
                ('openGraduate', 'OPEN', 'Graduate', 'Graduate', 5),
                (
                    'openProfessional',
                    'OPEN',
                    'Professional',
                    'Professional',
                    6
                ),
                ('openStartup', 'OPEN', 'Startup', 'Startup', 7),
                (
                    'openCommunityGroup',
                    'OPEN',
                    'Community Group',
                    'Community Group',
                    8
                ),
                (
                    'openGovernmentFunded',
                    'OPEN',
                    'Government / Government Funded',
                    'Government / Government Funded',
                    9
                )
        )

        SELECT
            target_organisation_types.key,
            target_organisation_types.label,
            COUNT(pa.id)::text AS count

        FROM target_organisation_types

        LEFT JOIN public.participant_categories
            ON UPPER(TRIM(participant_categories.code)) =
                target_organisation_types.participant_category_code

        LEFT JOIN public.institute_types
            ON LOWER(TRIM(institute_types.name_en)) =
                LOWER(TRIM(target_organisation_types.institute_type_name))

        LEFT JOIN public.participant_applications pa
            ON pa.participant_category_id =
                participant_categories.id
            AND pa.institute_type_id = institute_types.id
            AND pa.status = 'submitted'
            ${scope.sql}

        GROUP BY
            target_organisation_types.key,
            target_organisation_types.label,
            target_organisation_types.sort_order

        ORDER BY target_organisation_types.sort_order
    `,
        scope.values,
    );

    return {
        cards: result.rows.map((row) => ({
            count: Number(row.count),
            detail: "Organisation Type",
            key: row.key,
            label: row.label,
        })),
    };
}

async function getDashboardDistrictCounts(
    pg: DatabasePool,
    access?: AdminAccessContext,
    filterStateId?: number,
): Promise<AdminDashboardDistrictCountsResult> {
    const values: unknown[] = [];
    const districtConditions = ["d.is_active = TRUE"];

    if (hasScopedDistrictAccess(access)) {
        values.push(access?.stateId, access?.districtId);
        districtConditions.push(
            `d.state_id = $${values.length - 1} AND d.id = $${values.length}`,
        );
    } else if (hasScopedStateAccess(access)) {
        values.push(access?.stateId);
        districtConditions.push(`d.state_id = $${values.length}`);
    } else if (hasRegionalAccess(access)) {
        if (filterStateId) {
            values.push(filterStateId);
            districtConditions.push(`d.state_id = $${values.length}`);
        } else {
            districtConditions.push(`
                d.state_id IN (
                    SELECT id
                    FROM public.states
                    WHERE LOWER(TRIM(name_en)) IN ('west bengal', 'bihar', 'jharkhand')
                )
            `);
        }
    } else if (filterStateId) {
        // SuperAdmin with a selected state filter
        values.push(filterStateId);
        districtConditions.push(`d.state_id = $${values.length}`);
    }

    const result = await pg.query<DistrictApplicationCountRow>(
        `
        SELECT
            d.id::text AS district_id,
            d.name_en AS district_name,
            s.id::text AS state_id,
            s.name_en AS state_name,
            COUNT(pa.id)::text AS count,
            COUNT(pa.id) FILTER (WHERE EXISTS (
                SELECT 1 FROM public.jury_application_views jv WHERE jv.application_id = pa.id
            ) AND NOT EXISTS (
                SELECT 1 FROM public.jury_evaluations je WHERE je.application_id = pa.id
            ))::text AS viewed,
            COUNT(pa.id) FILTER (WHERE EXISTS (
                SELECT 1 FROM public.jury_evaluations je WHERE je.application_id = pa.id AND je.status = 'in_progress'
            ))::text AS on_evaluation,
            COUNT(pa.id) FILTER (WHERE EXISTS (
                SELECT 1 FROM public.jury_evaluations je WHERE je.application_id = pa.id AND je.status IN ('submitted', 'auto_submitted')
            ))::text AS evaluated,
            COUNT(pa.id) FILTER (WHERE EXISTS (
                SELECT 1 FROM public.jury_evaluations je WHERE je.application_id = pa.id AND je.status IN ('submitted', 'auto_submitted') AND je.recommendation = 'Recommend'
            ))::text AS recommended,
            COUNT(pa.id) FILTER (WHERE EXISTS (
                SELECT 1 FROM public.jury_evaluations je WHERE je.application_id = pa.id AND je.status IN ('submitted', 'auto_submitted') AND je.recommendation = 'Review'
            ))::text AS reviewed,
            COUNT(pa.id) FILTER (WHERE EXISTS (
                SELECT 1 FROM public.jury_evaluations je WHERE je.application_id = pa.id AND je.status IN ('submitted', 'auto_submitted') AND je.recommendation = 'Reject'
            ))::text AS rejected
        FROM public.districts d
        JOIN public.states s
            ON s.id = d.state_id
        LEFT JOIN public.participant_applications pa
            ON pa.district_id = d.id
           AND pa.state_id = d.state_id
           AND pa.status = 'submitted'
        WHERE ${districtConditions.join(" AND ")}
        GROUP BY d.id, d.name_en, s.id, s.name_en
        ORDER BY s.name_en, d.name_en
        `,
        values,
    );

    return {
        rows: result.rows.map((row) => ({
            count: Number(row.count),
            districtId: Number(row.district_id),
            districtName: row.district_name,
            evaluated: Number(row.evaluated),
            onEvaluation: Number(row.on_evaluation),
            recommended: Number(row.recommended),
            rejected: Number(row.rejected),
            reviewed: Number(row.reviewed),
            stateId: Number(row.state_id),
            stateName: row.state_name,
            viewed: Number(row.viewed),
        })),
    };
}

async function getDashboardChallengeCategoryCounts(
    pg: DatabasePool,
    access?: AdminAccessContext,
): Promise<AdminDashboardChallengeCategoryCountsResult> {
    const result = await pg.query<ChallengeCategoryCountRow>(
        `
        WITH target_states(key, label, sort_order) AS (
            VALUES
                ('bihar', 'Bihar', 1),
                ('jharkhand', 'Jharkhand', 2),
                ('westBengal', 'West Bengal', 3)
        ),
        category_state_counts AS (
            SELECT
                challenge_categories.id AS category_id,
                challenge_categories.name_en AS category_label,
                challenge_categories.sort_order AS category_sort_order,
                target_states.key AS state_key,
                COUNT(pa.id)::int AS count

            FROM public.challenge_categories

            CROSS JOIN target_states

            LEFT JOIN public.states
                ON LOWER(TRIM(states.name_en)) = LOWER(TRIM(target_states.label))

            LEFT JOIN public.participant_applications pa
                ON pa.challenge_category_id =
                    challenge_categories.id
                AND pa.state_id = states.id
                AND pa.status = 'submitted'

            WHERE challenge_categories.is_active = TRUE

            GROUP BY
                challenge_categories.id,
                challenge_categories.name_en,
                challenge_categories.sort_order,
                target_states.key,
                target_states.sort_order
        )

        SELECT
            CONCAT('challengeCategory', category_id)::text AS key,
            category_label AS label,
            COALESCE(SUM(count) FILTER (WHERE state_key = 'bihar'), 0)::text AS bihar_count,
            COALESCE(SUM(count) FILTER (WHERE state_key = 'jharkhand'), 0)::text AS jharkhand_count,
            COALESCE(SUM(count) FILTER (WHERE state_key = 'westBengal'), 0)::text AS west_bengal_count,
            COALESCE(SUM(count), 0)::text AS region_count,
            COALESCE(SUM(count) FILTER (WHERE $1::int IS NOT NULL AND state_key IN (
                SELECT ts_state.key
                FROM target_states ts_state
                JOIN public.states scoped_state
                    ON LOWER(TRIM(scoped_state.name_en)) = LOWER(TRIM(ts_state.label))
                WHERE scoped_state.id = $1
            )), 0)::text AS state_count,
            COALESCE((
                SELECT COUNT(district_pa.id)
                FROM public.participant_applications district_pa
                WHERE district_pa.challenge_category_id = category_id
                  AND district_pa.status = 'submitted'
                  AND $1::int IS NOT NULL
                  AND $2::int IS NOT NULL
                  AND district_pa.state_id = $1
                  AND district_pa.district_id = $2
            ), 0)::text AS district_count,
            COALESCE(SUM(count), 0)::text AS count

        FROM category_state_counts

        GROUP BY
            category_id,
            category_label,
            category_sort_order

        ORDER BY
            category_sort_order,
            category_label
    `,
        [access?.stateId ?? null, access?.districtId ?? null],
    );

    return {
        cards: result.rows.map((row) => {
            const biharCount = Number(row.bihar_count);
            const jharkhandCount = Number(row.jharkhand_count);
            const westBengalCount = Number(row.west_bengal_count);

            return {
                biharCount,
                count: Number(row.count),
                districtCount: hasScopedDistrictAccess(access)
                    ? Number(row.district_count)
                    : undefined,
                detail: "Challenge Category",
                jharkhandCount,
                key: row.key,
                label: row.label,
                regionCount: Number(row.region_count),
                stateCount:
                    hasScopedStateAccess(access) || hasScopedDistrictAccess(access)
                        ? Number(row.state_count)
                        : undefined,
                stateCounts: {
                    bihar: biharCount,
                    jharkhand: jharkhandCount,
                    westBengal: westBengalCount,
                },
                westBengalCount,
            };
        }),
    };
}

async function getDashboardJuryCategoryEvaluation(
    pg: DatabasePool,
    stateId: number,
    categoryKey: string,
    access?: AdminAccessContext,
    districtId?: number,
    level?: "District" | "State",
): Promise<AdminDashboardJuryCategoryEvaluationResult | null> {
    const categoryId = Number(categoryKey.replace("challengeCategory", ""));
    if (!Number.isFinite(categoryId) || categoryId <= 0) return null;

    if (hasRegionalAccess(access)) {
        // Region Admin must pick one of the 3 region states
        const stateCheck = await pg.query<{ id: string }>(
            `SELECT id::text FROM public.states
             WHERE id = $1 AND LOWER(TRIM(name_en)) IN ('bihar', 'jharkhand', 'west bengal') LIMIT 1`,
            [stateId],
        );
        if (!stateCheck.rows[0]) return null;
    } else if (hasScopedStateAccess(access) && access?.stateId !== stateId) {
        return null;
    } else if (hasScopedDistrictAccess(access) && access?.stateId !== stateId) {
        return null;
    } else if (!hasRegionalAccess(access) && !hasScopedStateAccess(access) && !hasScopedDistrictAccess(access) && !isSuperAdmin(access)) {
        return null;
    }

    const meta = await pg.query<{ state_label: string; category_label: string }>(
        `SELECT s.name_en AS state_label, cc.name_en AS category_label
         FROM public.states s, public.challenge_categories cc
         WHERE s.id = $1 AND cc.id = $2 LIMIT 1`,
        [stateId, categoryId],
    );
    if (!meta.rows[0]) return null;

    type CountRow = {
        total: string;
        viewed: string;
        on_evaluation: string;
        evaluated: string;
        recommended: string;
        reviewed: string;
        rejected: string;
    };

    const levelFilter = level ? ` AND je.level = $${districtId ? 4 : 3}` : "";
    const result = await pg.query<CountRow>(
        `SELECT
            COUNT(pa.id)::text AS total,
            COUNT(pa.id) FILTER (WHERE EXISTS (
                SELECT 1 FROM public.jury_application_views jv WHERE jv.application_id = pa.id
            ) AND NOT EXISTS (
                SELECT 1 FROM public.jury_evaluations je WHERE je.application_id = pa.id${levelFilter}
            ))::text AS viewed,
            COUNT(pa.id) FILTER (WHERE EXISTS (
                SELECT 1 FROM public.jury_evaluations je WHERE je.application_id = pa.id AND je.status = 'in_progress'${levelFilter}
            ))::text AS on_evaluation,
            COUNT(pa.id) FILTER (WHERE EXISTS (
                SELECT 1 FROM public.jury_evaluations je WHERE je.application_id = pa.id AND je.status IN ('submitted', 'auto_submitted')${levelFilter}
            ))::text AS evaluated,
            COUNT(pa.id) FILTER (WHERE EXISTS (
                SELECT 1 FROM public.jury_evaluations je WHERE je.application_id = pa.id AND je.status IN ('submitted', 'auto_submitted') AND je.recommendation = 'Recommend'${levelFilter}
            ))::text AS recommended,
            COUNT(pa.id) FILTER (WHERE EXISTS (
                SELECT 1 FROM public.jury_evaluations je WHERE je.application_id = pa.id AND je.status IN ('submitted', 'auto_submitted') AND je.recommendation = 'Review'${levelFilter}
            ))::text AS reviewed,
            COUNT(pa.id) FILTER (WHERE EXISTS (
                SELECT 1 FROM public.jury_evaluations je WHERE je.application_id = pa.id AND je.status IN ('submitted', 'auto_submitted') AND je.recommendation = 'Reject'${levelFilter}
            ))::text AS rejected
         FROM public.participant_applications pa
         WHERE pa.status = 'submitted'
           AND pa.state_id = $1
           AND pa.challenge_category_id = $2${districtId ? " AND pa.district_id = $3" : ""}`,
        [...(districtId ? [stateId, categoryId, districtId] : [stateId, categoryId]), ...(level ? [level] : [])],
    );

    let scopeLabel = meta.rows[0].state_label;
    if (districtId) {
        const districtMeta = await pg.query<{ name: string }>(
            `SELECT name_en AS name FROM public.districts WHERE id = $1 LIMIT 1`,
            [districtId],
        );
        if (districtMeta.rows[0]) scopeLabel = districtMeta.rows[0].name;
    }

    const row = result.rows[0];
    return {
        categoryLabel: meta.rows[0].category_label,
        counts: {
            evaluated: Number(row?.evaluated ?? 0),
            onEvaluation: Number(row?.on_evaluation ?? 0),
            recommended: Number(row?.recommended ?? 0),
            rejected: Number(row?.rejected ?? 0),
            reviewed: Number(row?.reviewed ?? 0),
            total: Number(row?.total ?? 0),
            viewed: Number(row?.viewed ?? 0),
        },
        stateLabel: scopeLabel,
    };
}

async function ensureAdminEmailNotificationTables(pg: DatabaseClient) {
    await pg.query(`
        CREATE TABLE IF NOT EXISTS admin_email_notifications (
            id BIGSERIAL PRIMARY KEY,
            mode VARCHAR(20) NOT NULL,
            name VARCHAR(255),
            sender_name VARCHAR(255) NOT NULL,
            reply_to_email VARCHAR(255) NOT NULL,
            subject VARCHAR(500) NOT NULL,
            body TEXT NOT NULL,
            delivery_mode VARCHAR(20) NOT NULL,
            scheduled_for TIMESTAMPTZ,
            status VARCHAR(30) NOT NULL DEFAULT 'draft',
            total_recipients INTEGER NOT NULL DEFAULT 0,
            queued_count INTEGER NOT NULL DEFAULT 0,
            processing_count INTEGER NOT NULL DEFAULT 0,
            sent_count INTEGER NOT NULL DEFAULT 0,
            delivered_count INTEGER,
            failed_count INTEGER NOT NULL DEFAULT 0,
            skipped_count INTEGER NOT NULL DEFAULT 0,
            created_by_user_id BIGINT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            sent_at TIMESTAMPTZ,
            CONSTRAINT fk_admin_email_notifications_created_by
                FOREIGN KEY (created_by_user_id) REFERENCES users(id)
                ON UPDATE CASCADE ON DELETE RESTRICT
        )
    `);
    await pg.query(`
        CREATE TABLE IF NOT EXISTS admin_email_notification_recipients (
            id BIGSERIAL PRIMARY KEY,
            notification_id BIGINT NOT NULL,
            recipient_name VARCHAR(255),
            email VARCHAR(255) NOT NULL,
            delivery_status VARCHAR(30) NOT NULL DEFAULT 'Queued',
            attempt_count INTEGER NOT NULL DEFAULT 0,
            last_attempt_at TIMESTAMPTZ,
            failure_reason TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            CONSTRAINT fk_admin_email_notification_recipients_notification
                FOREIGN KEY (notification_id) REFERENCES admin_email_notifications(id)
                ON UPDATE CASCADE ON DELETE CASCADE
        )
    `);
    await pg.query(`
        CREATE INDEX IF NOT EXISTS idx_admin_email_notifications_created_at
            ON admin_email_notifications(created_at DESC)
    `);
    await pg.query(`
        CREATE INDEX IF NOT EXISTS idx_admin_email_recipients_notification
            ON admin_email_notification_recipients(notification_id)
    `);
}

function dateToIso(value: Date | string | null) {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toAdminEmailNotification(
    row: AdminEmailNotificationRow,
): AdminEmailNotification {
    return {
        body: row.body,
        createdAt: dateToIso(row.created_at) ?? "",
        createdByUserId: Number(row.created_by_user_id),
        delivered: row.delivered_count === null ? null : Number(row.delivered_count),
        deliveryMode: row.delivery_mode,
        failed: Number(row.failed_count),
        id: Number(row.id),
        mode: row.mode,
        name: row.name ?? row.subject,
        processing: Number(row.processing_count),
        queued: Number(row.queued_count),
        replyToEmail: row.reply_to_email,
        scheduledFor: dateToIso(row.scheduled_for),
        senderName: row.sender_name,
        sent: Number(row.sent_count),
        skipped: Number(row.skipped_count),
        status: row.status,
        subject: row.subject,
        totalRecipients: Number(row.total_recipients),
        updatedAt: dateToIso(row.updated_at) ?? "",
    };
}

function toAdminEmailNotificationRecipient(
    row: AdminEmailNotificationRecipientRow,
): AdminEmailNotificationRecipient {
    return {
        attemptCount: Number(row.attempt_count),
        deliveryStatus: row.delivery_status,
        email: row.email,
        failureReason: row.failure_reason,
        id: Number(row.id),
        lastAttempt: dateToIso(row.last_attempt_at),
        recipientName: row.recipient_name,
    };
}

function normalizeEmailList(input: CreateAdminEmailNotificationInput) {
    const rawEmails =
        input.mode === "individual"
            ? [input.recipientEmail ?? ""]
            : input.recipientEmails ?? [];
    const skipInvalid = input.safeguards?.skipInvalidSuppressed !== false;
    const excludeDuplicates = input.safeguards?.excludeDuplicates !== false;
    const seen = new Set<string>();
    const recipients: Array<{
        email: string;
        failureReason: string | null;
        status: AdminEmailNotificationRecipient["deliveryStatus"];
    }> = [];

    rawEmails.forEach((emailValue) => {
        const email = String(emailValue).trim().toLowerCase();
        if (!email) return;

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            if (skipInvalid) {
                recipients.push({
                    email,
                    failureReason: "Invalid email address",
                    status: "Skipped",
                });
            }
            return;
        }

        if (seen.has(email)) {
            if (excludeDuplicates) {
                recipients.push({
                    email,
                    failureReason: "Duplicate recipient",
                    status: "Skipped",
                });
                return;
            }
        }

        seen.add(email);
        recipients.push({
            email,
            failureReason: null,
            status: "Queued",
        });
    });

    return recipients;
}

function scheduledFor(input: CreateAdminEmailNotificationInput) {
    if (input.deliveryMode !== "scheduled") return null;
    if (!input.scheduledDate || !input.scheduledTime) {
        throw new AdminRuleError("Scheduled date and time are required.");
    }

    const date = new Date(`${input.scheduledDate}T${input.scheduledTime}:00+05:30`);
    if (Number.isNaN(date.getTime())) {
        throw new AdminRuleError("Scheduled date and time are invalid.");
    }

    return date;
}

function emailNotificationRecipientSignature(
    recipients: ReturnType<typeof normalizeEmailList>,
) {
    return recipients
        .map((recipient) =>
            [
                recipient.email,
                recipient.status,
                recipient.failureReason ?? "",
            ].join("|"),
        )
        .sort()
        .join("\n");
}

async function assertUniqueEmailNotification(input: {
    body: string;
    client: DatabaseClient;
    deliveryMode: "immediate" | "scheduled";
    excludeNotificationId?: number;
    mode: "individual" | "bulk";
    name: string;
    recipients: ReturnType<typeof normalizeEmailList>;
    replyToEmail: string;
    scheduledFor: Date | null;
    senderName: string;
    subject: string;
}) {
    const recipientSignature = emailNotificationRecipientSignature(
        input.recipients,
    );
    const result = await input.client.query<{ id: string }>(
        `
        SELECT n.id::text
        FROM admin_email_notifications n
        JOIN LATERAL (
            SELECT string_agg(
                r.email || '|' || r.delivery_status || '|' || COALESCE(r.failure_reason, ''),
                E'\n'
                ORDER BY r.email, r.delivery_status, COALESCE(r.failure_reason, '')
            ) AS recipient_signature
            FROM admin_email_notification_recipients r
            WHERE r.notification_id = n.id
        ) recipients ON TRUE
        WHERE n.mode = $1
          AND n.name = $2
          AND n.sender_name = $3
          AND n.reply_to_email = $4
          AND n.subject = $5
          AND n.body = $6
          AND n.delivery_mode = $7
          AND (
            (n.scheduled_for IS NULL AND $8::timestamptz IS NULL)
            OR n.scheduled_for = $8::timestamptz
          )
          AND recipients.recipient_signature = $9
          AND ($10::bigint IS NULL OR n.id <> $10::bigint)
        LIMIT 1
    `,
        [
            input.mode,
            input.name.trim(),
            input.senderName.trim(),
            input.replyToEmail.trim().toLowerCase(),
            input.subject.trim(),
            input.body,
            input.deliveryMode,
            input.scheduledFor,
            recipientSignature,
            input.excludeNotificationId ?? null,
        ],
    );

    if (result.rows[0]) {
        throw new AdminRuleError(
            "This email notification already exists. Change at least one field before saving.",
            409,
        );
    }
}

async function recalculateNotificationCounts(
    pg: DatabaseClient,
    notificationId: number,
) {
    await pg.query(
        `
        UPDATE admin_email_notifications n
        SET total_recipients = counts.total_count,
            queued_count = counts.queued_count,
            processing_count = counts.processing_count,
            sent_count = counts.sent_count,
            failed_count = counts.failed_count,
            skipped_count = counts.skipped_count,
            delivered_count = counts.delivered_count,
            updated_at = NOW()
        FROM (
            SELECT
                COUNT(*)::integer AS total_count,
                COUNT(*) FILTER (WHERE delivery_status = 'Queued')::integer AS queued_count,
                COUNT(*) FILTER (WHERE delivery_status = 'Processing')::integer AS processing_count,
                COUNT(*) FILTER (WHERE delivery_status = 'Sent')::integer AS sent_count,
                COUNT(*) FILTER (WHERE delivery_status = 'Failed')::integer AS failed_count,
                COUNT(*) FILTER (WHERE delivery_status = 'Skipped')::integer AS skipped_count,
                COUNT(*) FILTER (WHERE delivery_status = 'Delivered')::integer AS delivered_count
            FROM admin_email_notification_recipients
            WHERE notification_id = $1
        ) counts
        WHERE n.id = $1
    `,
        [notificationId],
    );
}

async function getEmailNotifications(
    pg: DatabasePool,
    input: {
        page: number;
        pageSize: number;
        sortBy: string;
        sortDirection: "asc" | "desc";
    },
): Promise<AdminEmailNotificationsResult> {
    const sortColumns: Record<string, string> = {
        createdAt: "created_at",
        failed: "failed_count",
        name: "name",
        scheduledFor: "scheduled_for",
        sent: "sent_count",
        subject: "subject",
        totalRecipients: "total_recipients",
    };
    const sortColumn = sortColumns[input.sortBy] ?? "created_at";
    const offset = (input.page - 1) * input.pageSize;
    const result = await pg.query<AdminEmailNotificationRow>(
        `
        SELECT *, COUNT(*) OVER()::text AS total_count
        FROM admin_email_notifications
        ORDER BY ${sortColumn} ${input.sortDirection === "asc" ? "ASC" : "DESC"} NULLS LAST
        LIMIT $1 OFFSET $2
    `,
        [input.pageSize, offset],
    );
    const total = Number(result.rows[0]?.total_count ?? 0);

    return {
        notifications: result.rows.map(toAdminEmailNotification),
        pagination: {
            page: input.page,
            pageSize: input.pageSize,
            total,
            totalPages: Math.max(1, Math.ceil(total / input.pageSize)),
        },
    };
}

async function getEmailNotificationAnalytics(
    pg: DatabasePool,
    notificationId: number,
): Promise<AdminEmailNotificationAnalyticsResult | null> {
    const result = await pg.query<AdminEmailNotificationRow>(
        `SELECT * FROM admin_email_notifications WHERE id = $1`,
        [notificationId],
    );
    const row = result.rows[0];
    if (!row) return null;

    return { notification: toAdminEmailNotification(row) };
}

async function getEmailNotification(
    pg: DatabasePool,
    notificationId: number,
): Promise<AdminEmailNotificationDetailsResult | null> {
    const notificationResult = await pg.query<AdminEmailNotificationRow>(
        `SELECT * FROM admin_email_notifications WHERE id = $1`,
        [notificationId],
    );
    const notificationRow = notificationResult.rows[0];
    if (!notificationRow) return null;

    const recipientResult = await pg.query<AdminEmailNotificationRecipientRow>(
        `
        SELECT *
        FROM admin_email_notification_recipients
        WHERE notification_id = $1
        ORDER BY id ASC
    `,
        [notificationId],
    );

    return {
        notification: toAdminEmailNotification(notificationRow),
        recipients: recipientResult.rows.map(toAdminEmailNotificationRecipient),
    };
}

async function getEmailNotificationRecipients(
    pg: DatabasePool,
    input: {
        notificationId: number;
        page: number;
        pageSize: number;
        sortBy: string;
        sortDirection: "asc" | "desc";
    },
): Promise<AdminEmailNotificationRecipientsResult> {
    const sortColumns: Record<string, string> = {
        attemptCount: "attempt_count",
        deliveryStatus: "delivery_status",
        email: "email",
        lastAttempt: "last_attempt_at",
        recipientName: "recipient_name",
    };
    const sortColumn = sortColumns[input.sortBy] ?? "recipient_name";
    const offset = (input.page - 1) * input.pageSize;
    const result = await pg.query<AdminEmailNotificationRecipientRow>(
        `
        SELECT *, COUNT(*) OVER()::text AS total_count
        FROM admin_email_notification_recipients
        WHERE notification_id = $1
        ORDER BY ${sortColumn} ${input.sortDirection === "asc" ? "ASC" : "DESC"} NULLS LAST
        LIMIT $2 OFFSET $3
    `,
        [input.notificationId, input.pageSize, offset],
    );
    const total = Number(result.rows[0]?.total_count ?? 0);

    return {
        pagination: {
            page: input.page,
            pageSize: input.pageSize,
            total,
            totalPages: Math.max(1, Math.ceil(total / input.pageSize)),
        },
        recipients: result.rows.map(toAdminEmailNotificationRecipient),
    };
}

async function sendNotificationRecipients(
    pg: DatabasePool,
    notificationId: number,
) {
    const notificationResult = await pg.query<AdminEmailNotificationRow>(
        `SELECT * FROM admin_email_notifications WHERE id = $1`,
        [notificationId],
    );
    const notification = notificationResult.rows[0];
    if (!notification) return;

    const recipientResult = await pg.query<AdminEmailNotificationRecipientRow>(
        `
        SELECT *
        FROM admin_email_notification_recipients
        WHERE notification_id = $1
          AND delivery_status = 'Queued'
    `,
        [notificationId],
    );

    await pg.query(
        `UPDATE admin_email_notifications SET status = 'processing', updated_at = NOW() WHERE id = $1`,
        [notificationId],
    );

    for (const recipient of recipientResult.rows) {
        await pg.query(
            `
            UPDATE admin_email_notification_recipients
            SET delivery_status = 'Processing',
                attempt_count = attempt_count + 1,
                last_attempt_at = NOW(),
                updated_at = NOW()
            WHERE id = $1
        `,
            [recipient.id],
        );

        try {
            const delivery = await emailService.sendAdminNotificationEmail({
                body: notification.body,
                recipientEmail: recipient.email,
                replyToEmail: notification.reply_to_email,
                senderName: notification.sender_name,
                subject: notification.subject,
            });

            await pg.query(
                `
                UPDATE admin_email_notification_recipients
                SET delivery_status = $2,
                    failure_reason = $3,
                    updated_at = NOW()
                WHERE id = $1
            `,
                [
                    recipient.id,
                    delivery.delivered ? "Sent" : "Failed",
                    delivery.delivered ? null : delivery.reason ?? "Email was not delivered.",
                ],
            );
        } catch (error) {
            await pg.query(
                `
                UPDATE admin_email_notification_recipients
                SET delivery_status = 'Failed',
                    failure_reason = $2,
                    updated_at = NOW()
                WHERE id = $1
            `,
                [
                    recipient.id,
                    error instanceof Error ? error.message : "Email sending failed.",
                ],
            );
        }
    }

    await recalculateNotificationCounts(pg, notificationId);
    await pg.query(
        `
        UPDATE admin_email_notifications
        SET status = CASE WHEN failed_count > 0 THEN 'failed' ELSE 'sent' END,
            sent_at = NOW(),
            updated_at = NOW()
        WHERE id = $1
    `,
        [notificationId],
    );
}

async function createEmailNotification(
    pg: DatabasePool,
    input: CreateAdminEmailNotificationInput & { createdByUserId: number },
): Promise<AdminEmailNotificationAnalyticsResult> {
    const recipients = normalizeEmailList(input);
    const queuedCount = recipients.filter((recipient) => recipient.status === "Queued").length;
    const skippedCount = recipients.filter((recipient) => recipient.status === "Skipped").length;
    const sendNow = input.action === "send" && input.deliveryMode === "immediate";
    const scheduleDate = scheduledFor(input);
    const client = await pg.connect();
    let notificationId = 0;

    if (!input.subject.trim()) throw new AdminRuleError("Subject is required.");
    if (!input.name.trim()) {
        throw new AdminRuleError("Notification/Campaign Name is required.");
    }
    if (!input.body.trim()) throw new AdminRuleError("Message body is required.");
    if (!input.senderName.trim()) throw new AdminRuleError("Sender name is required.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.replyToEmail.trim())) {
        throw new AdminRuleError("A valid reply-to email is required.");
    }
    if (recipients.length === 0) {
        throw new AdminRuleError("At least one recipient email is required.");
    }

    try {
        await client.query("BEGIN");
        await assertUniqueEmailNotification({
            body: input.body,
            client,
            deliveryMode: input.deliveryMode,
            mode: input.mode,
            name: input.name,
            recipients,
            replyToEmail: input.replyToEmail,
            scheduledFor: scheduleDate,
            senderName: input.senderName,
            subject: input.subject,
        });
        const created = await client.query<{ id: string }>(
            `
            INSERT INTO admin_email_notifications (
                mode,
                name,
                sender_name,
                reply_to_email,
                subject,
                body,
                delivery_mode,
                scheduled_for,
                status,
                total_recipients,
                queued_count,
                skipped_count,
                created_by_user_id
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
            RETURNING id::text
        `,
            [
                input.mode,
                input.name.trim(),
                input.senderName.trim(),
                input.replyToEmail.trim().toLowerCase(),
                input.subject.trim(),
                input.body,
                input.deliveryMode,
                scheduleDate,
                input.action === "draft" ? "draft" : "queued",
                recipients.length,
                queuedCount,
                skippedCount,
                input.createdByUserId,
            ],
        );
        notificationId = Number(created.rows[0].id);

        for (const recipient of recipients) {
            await client.query(
                `
                INSERT INTO admin_email_notification_recipients (
                    notification_id,
                    email,
                    delivery_status,
                    failure_reason
                )
                VALUES ($1, $2, $3, $4)
            `,
                [
                    notificationId,
                    recipient.email,
                    recipient.status,
                    recipient.failureReason,
                ],
            );
        }

        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }

    if (sendNow) {
        await sendNotificationRecipients(pg, notificationId);
    }

    const result = await getEmailNotificationAnalytics(pg, notificationId);
    if (!result) throw new AdminRuleError("Notification could not be created.", 500);
    return result;
}

async function updateEmailNotification(
    pg: DatabasePool,
    input: Partial<CreateAdminEmailNotificationInput> & {
        createdByUserId: number;
        notificationId: number;
    },
): Promise<AdminEmailNotificationAnalyticsResult> {
    const existing = await getEmailNotification(pg, input.notificationId);
    if (!existing) {
        throw new AdminRuleError("Email notification was not found.", 404);
    }
    if (existing.notification.status !== "draft") {
        throw new AdminRuleError("Only draft notifications can be modified.", 409);
    }

    const merged: CreateAdminEmailNotificationInput = {
        action: input.action === "send" ? "send" : "draft",
        body: input.body ?? existing.notification.body,
        deliveryMode: input.deliveryMode ?? existing.notification.deliveryMode,
        mode: input.mode ?? existing.notification.mode,
        name: input.name ?? existing.notification.name,
        recipientEmail:
            input.recipientEmail ??
            existing.recipients.find((recipient) => recipient.deliveryStatus !== "Skipped")?.email,
        recipientEmails:
            input.recipientEmails ??
            existing.recipients.map((recipient) => recipient.email),
        replyToEmail: input.replyToEmail ?? existing.notification.replyToEmail,
        safeguards: input.safeguards ?? {
            excludeDuplicates: true,
            retryTemporaryErrors: true,
            skipInvalidSuppressed: true,
        },
        scheduledDate: input.scheduledDate,
        scheduledTime: input.scheduledTime,
        senderName: input.senderName ?? existing.notification.senderName,
        subject: input.subject ?? existing.notification.subject,
    };
    const scheduleDate =
        merged.deliveryMode === "scheduled"
            ? input.scheduledDate || input.scheduledTime
                ? scheduledFor(merged)
                : existing.notification.scheduledFor
                  ? new Date(existing.notification.scheduledFor)
                  : null
            : null;
    const recipients = normalizeEmailList(merged);
    const queuedCount = recipients.filter((recipient) => recipient.status === "Queued").length;
    const skippedCount = recipients.filter((recipient) => recipient.status === "Skipped").length;
    const sendNow = merged.action === "send" && merged.deliveryMode === "immediate";
    const client = await pg.connect();

    if (!merged.subject.trim()) throw new AdminRuleError("Subject is required.");
    if (!merged.name.trim()) {
        throw new AdminRuleError("Notification/Campaign Name is required.");
    }
    if (!merged.body.trim()) throw new AdminRuleError("Message body is required.");
    if (!merged.senderName.trim()) throw new AdminRuleError("Sender name is required.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(merged.replyToEmail.trim())) {
        throw new AdminRuleError("A valid reply-to email is required.");
    }
    if (recipients.length === 0) {
        throw new AdminRuleError("At least one recipient email is required.");
    }

    try {
        await client.query("BEGIN");
        await assertUniqueEmailNotification({
            body: merged.body,
            client,
            deliveryMode: merged.deliveryMode,
            excludeNotificationId: input.notificationId,
            mode: merged.mode,
            name: merged.name,
            recipients,
            replyToEmail: merged.replyToEmail,
            scheduledFor: scheduleDate,
            senderName: merged.senderName,
            subject: merged.subject,
        });
        await client.query(
            `
            UPDATE admin_email_notifications
            SET mode = $2,
                name = $3,
                sender_name = $4,
                reply_to_email = $5,
                subject = $6,
                body = $7,
                delivery_mode = $8,
                scheduled_for = $9,
                status = $10,
                total_recipients = $11,
                queued_count = $12,
                processing_count = 0,
                sent_count = 0,
                delivered_count = NULL,
                failed_count = 0,
                skipped_count = $13,
                updated_at = NOW()
            WHERE id = $1
        `,
            [
                input.notificationId,
                merged.mode,
                merged.name.trim(),
                merged.senderName.trim(),
                merged.replyToEmail.trim().toLowerCase(),
                merged.subject.trim(),
                merged.body,
                merged.deliveryMode,
                scheduleDate,
                merged.action === "draft" ? "draft" : "queued",
                recipients.length,
                queuedCount,
                skippedCount,
            ],
        );
        await client.query(
            `DELETE FROM admin_email_notification_recipients WHERE notification_id = $1`,
            [input.notificationId],
        );

        for (const recipient of recipients) {
            await client.query(
                `
                INSERT INTO admin_email_notification_recipients (
                    notification_id,
                    email,
                    delivery_status,
                    failure_reason
                )
                VALUES ($1, $2, $3, $4)
            `,
                [
                    input.notificationId,
                    recipient.email,
                    recipient.status,
                    recipient.failureReason,
                ],
            );
        }

        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }

    if (sendNow) {
        await sendNotificationRecipients(pg, input.notificationId);
    }

    const result = await getEmailNotificationAnalytics(pg, input.notificationId);
    if (!result) throw new AdminRuleError("Notification could not be updated.", 500);
    return result;
}

async function deleteEmailNotification(
    pg: DatabasePool,
    notificationId: number,
): Promise<AdminEmailNotificationAnalyticsResult> {
    const existing = await getEmailNotificationAnalytics(pg, notificationId);
    if (!existing) {
        throw new AdminRuleError("Email notification was not found.", 404);
    }
    if (existing.notification.status !== "draft") {
        throw new AdminRuleError("Only draft notifications can be deleted.", 409);
    }

    await pg.query(
        `DELETE FROM admin_email_notifications WHERE id = $1`,
        [notificationId],
    );

    return existing;
}

export const adminService = {
    createSettingsChallengeCategory,
    createSettingsConfiguration,
    createSettingsDistrict,
    createRbacRule,
    createSettingsInstituteType,
    createSettingsParticipantCategory,
    createSettingsState,
    createSettingsUserRole,
    createEmailNotification,
    createUser,
    deleteApplication,
    deleteApplicationDocument,
    deleteEmailNotification,
    deleteSettingsChallengeCategory,
    deleteSettingsConfiguration,
    deleteSettingsDistrict,
    deleteSettingsInstituteType,
    deleteSettingsParticipantCategory,
    deleteSettingsState,
    deleteSettingsUserRole,
    deleteUser,
    ensureAdminLoginTables,
    ensureAdminEmailNotificationTables,
    getApplicationDocumentDownload,
    getApplications,
    getDashboardChallengeCategoryCounts,
    getDashboardCounts,
    getDashboardDistrictCounts,
    getDashboardJuryCategoryEvaluation,
    getDashboardOrganisationTypeCounts,
    getEmailNotification,
    getEmailNotificationAnalytics,
    getEmailNotificationRecipients,
    getEmailNotifications,
    getPageViewAnalytics,
    getRbacRule,
    getRbacRules,
    getSettingsChallengeCategories,
    getSettingsChallengeCategory,
    getSettingsConfiguration,
    getSettingsConfigurations,
    getSettingsDistrict,
    getSettingsDistricts,
    getSettingsInstituteType,
    getSettingsInstituteTypes,
    getSettingsParticipantCategories,
    getSettingsParticipantCategory,
    getSettingsState,
    getSettingsStates,
    getSettingsUserRole,
    getSettingsUserRoles,
    getServerHealth,
    getUser,
    getUsers,
    normalizeLanguage,
    requestLoginCode,
    resendLoginCode,
    updateSettingsChallengeCategory,
    updateSettingsConfiguration,
    updateSettingsDistrict,
    updateRbacRule,
    updateSettingsInstituteType,
    updateSettingsParticipantCategory,
    updateSettingsState,
    updateSettingsUserRole,
    updateEmailNotification,
    updateApplication,
    updateUser,
    verifyLoginCode,
};
