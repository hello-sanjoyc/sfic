import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createReadStream } from "node:fs";
import { stat, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { getApiContent } from "../../content/index.js";
import { sendError, sendSuccess } from "../common/api-response.js";
import { generateApplicationPdf } from "./admin-application-pdf.js";
import { generateScoringCardPdf } from "./admin-scoring-card-pdf.js";
import { attachEvaluationSummaries } from "./admin.evaluations.js";
import { auditService } from "../audit/audit.service.js";
import type { AuthenticatedAdminRequest } from "./admin-auth.js";
import type { AdminLanguage } from "./admin.model.js";
import {
    AdminRuleError,
    adminService,
    type DatabasePool,
} from "./admin.service.js";

type FastifyWithDatabase = FastifyInstance & {
    pg: DatabasePool;
};

type LoginBody = {
    email?: string;
    language?: string;
};

type VerifyLoginBody = LoginBody & {
    code?: string;
};

const apiPackageRoot = resolve(__dirname, "../../..");

type ApplicationParams = {
    applicationId?: string;
};

type UpdateApplicationBody = Record<string, unknown>;

type ApplicationDocumentParams = ApplicationParams & {
    documentId?: string;
};

type ApplicationsQuery = {
    page?: string;
    pageSize?: string;
    search?: string;
    sortBy?: string;
    sortDirection?: string;
    status?: string;
    includeIncomplete?: string;
};

type UsersQuery = {
    page?: string;
    pageSize?: string;
    search?: string;
};

type EmailNotificationsQuery = {
    page?: string;
    pageSize?: string;
    sortBy?: string;
    sortDirection?: string;
};

type EmailNotificationParams = {
    notificationId?: string;
};

type CreateEmailNotificationBody = {
    action?: string;
    body?: string;
    deliveryMode?: string;
    mode?: string;
    name?: string;
    recipientEmail?: string;
    recipientEmails?: string[] | string;
    replyToEmail?: string;
    safeguards?: {
        excludeDuplicates?: boolean;
        retryTemporaryErrors?: boolean;
        skipInvalidSuppressed?: boolean;
    };
    scheduledDate?: string;
    scheduledTime?: string;
    senderName?: string;
    subject?: string;
};

type UserParams = {
    userId?: string;
};

type UpsertUserBody = Record<string, unknown>;

type SettingItemParams = {
    id?: string;
};

type SettingRoleParams = {
    role?: string;
};

type SettingConfigurationParams = {
    key?: string;
};

type RbacRuleParams = {
    id?: string;
};

type UpsertSettingBody = Record<string, unknown>;

function requireDatabase(request: FastifyRequest, reply: FastifyReply) {
    const app = request.server;
    if (app.hasDecorator("pg")) return (app as FastifyWithDatabase).pg;

    sendError(request, reply, {
        messageKey: "databaseNotConfigured",
        statusCode: 503,
    });

    return null;
}

function getAdminAccess(request: FastifyRequest) {
    return (request as AuthenticatedAdminRequest).adminAccess;
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === "string" && value.trim().length > 0;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Pulls the applicant's name/phone off an application row's nested
// `participant` object (as returned by `getApplications`/`deleteApplication`),
// so audit entries for application-scoped actions can be searched/filtered
// by applicant identity even after the application itself is gone.
function applicantIdentity(application: Record<string, unknown> | undefined) {
    const participant = application?.participant as
        | { fullName?: string | null; mobile?: string | null }
        | undefined;

    return {
        applicantFullName: participant?.fullName ?? null,
        applicantPhone: participant?.mobile ?? null,
    };
}

// The admin application update body can nest edits under `participant`,
// `profile` and `proposal` (matching how `getApplications` nests those same
// groups in its response), so a top-level key like `participant.fullName`
// needs its own before/after diff rather than comparing the whole nested
// object as one opaque value.
function applicationUpdateChanges(
    before: Record<string, unknown> | undefined,
    after: Record<string, unknown> | undefined,
    submittedBody: Record<string, unknown>,
) {
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const nestedGroups = ["participant", "profile", "proposal"];

    for (const key of Object.keys(submittedBody)) {
        if (nestedGroups.includes(key) && isPlainRecord(submittedBody[key])) {
            const nestedBefore = before?.[key];
            const nestedAfter = after?.[key];
            const nestedChanges = auditService.buildFieldChanges(
                isPlainRecord(nestedBefore) ? nestedBefore : null,
                isPlainRecord(nestedAfter) ? nestedAfter : null,
                Object.keys(submittedBody[key] as Record<string, unknown>),
            );
            for (const [field, change] of Object.entries(nestedChanges)) {
                changes[`${key}.${field}`] = change;
            }
            continue;
        }

        Object.assign(
            changes,
            auditService.buildFieldChanges(before, after, [key]),
        );
    }

    return changes;
}

function normalizeEmail(value: string) {
    return value.trim().toLowerCase();
}

function normalizeLocalizedDigits(value: string) {
    return value.replace(
        /[\u09e6-\u09ef\u0966-\u096f\u06f0-\u06f9\u0660-\u0669]/g,
        (digit) => {
            const codePoint = digit.codePointAt(0) ?? 0;

            if (codePoint >= 0x09e6 && codePoint <= 0x09ef) {
                return String(codePoint - 0x09e6);
            }

            if (codePoint >= 0x0966 && codePoint <= 0x096f) {
                return String(codePoint - 0x0966);
            }

            if (codePoint >= 0x06f0 && codePoint <= 0x06f9) {
                return String(codePoint - 0x06f0);
            }

            if (codePoint >= 0x0660 && codePoint <= 0x0669) {
                return String(codePoint - 0x0660);
            }

            return digit;
        },
    );
}

function normalizeVerificationCode(value: unknown) {
    return isNonEmptyString(value)
        ? normalizeLocalizedDigits(value).replace(/\D/g, "").slice(0, 6)
        : "";
}

function parsePositiveInteger(value: string | undefined) {
    if (!value || !/^\d+$/.test(value)) return null;

    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeSortBy(value: string | undefined) {
    if (
        value === "createdAt" ||
        value === "number" ||
        value === "review" ||
        value === "state" ||
        value === "status" ||
        value === "submittedAt" ||
        value === "title"
    ) {
        return value;
    }

    return "submittedAt";
}

function normalizeSortDirection(value: string | undefined) {
    return value === "asc" ? "asc" : "desc";
}

function normalizeEmailNotificationSortBy(value: string | undefined) {
    if (
        value === "createdAt" ||
        value === "failed" ||
        value === "name" ||
        value === "scheduledFor" ||
        value === "sent" ||
        value === "subject" ||
        value === "totalRecipients"
    ) {
        return value;
    }

    return "createdAt";
}

function normalizeRecipientSortBy(value: string | undefined) {
    if (
        value === "attemptCount" ||
        value === "deliveryStatus" ||
        value === "email" ||
        value === "lastAttempt" ||
        value === "recipientName"
    ) {
        return value;
    }

    return "recipientName";
}

function parseNotificationId(value: string | undefined) {
    const parsed = parsePositiveInteger(value);
    if (!parsed)
        throw new AdminRuleError("A valid notification id is required.");
    return parsed;
}

function normalizeRecipientEmails(value: string[] | string | undefined) {
    if (Array.isArray(value)) return value.map((item) => String(item));
    if (typeof value === "string") {
        return value
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean);
    }
    return [];
}

function getUploadRoot() {
    return process.env.UPLOAD_DIR ?? process.env.LOCAL_STORAGE_DIR ?? "uploads";
}

function getUploadRootCandidates() {
    const configuredRoot = getUploadRoot();

    return Array.from(
        new Set([
            resolve(process.cwd(), configuredRoot),
            resolve(apiPackageRoot, configuredRoot),
            resolve(process.cwd(), "apps/api", configuredRoot),
        ]),
    );
}

export function contentDispositionFileName(fileName: string) {
    const fallbackName = fileName.replace(/[^\w. -]/g, "_");
    return `attachment; filename="${fallbackName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export async function resolveStoredFilePath(storageKey: string) {
    for (const uploadRoot of getUploadRootCandidates()) {
        const candidatePath = resolve(uploadRoot, storageKey);

        if (
            !candidatePath.startsWith(`${uploadRoot}/`) &&
            candidatePath !== uploadRoot
        ) {
            continue;
        }

        try {
            await stat(candidatePath);
            return candidatePath;
        } catch {
            continue;
        }
    }

    return "";
}

function getErrorStatusCode(error: unknown) {
    if (
        error &&
        typeof error === "object" &&
        "statusCode" in error &&
        typeof error.statusCode === "number"
    ) {
        return error.statusCode;
    }

    return undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validateEmailBody(body: LoginBody = {}) {
    const language: AdminLanguage = "en";
    const email = isNonEmptyString(body.email)
        ? normalizeEmail(body.email)
        : "";
    const errors: string[] = [];

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        errors.push(getApiContent(language).apiValidation.validEmailRequired);
    }

    return {
        errors,
        value: {
            email,
            language,
        },
    };
}

async function requestLoginCode(
    request: FastifyRequest<{ Body?: LoginBody }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const validated = validateEmailBody(request.body);
    if (validated.errors.length) {
        return sendError(request, reply, {
            data: { errors: validated.errors },
            messageKey: "validationError",
            statusCode: 400,
        });
    }

    try {
        const result = await adminService.requestLoginCode(pg, validated.value);

        return sendSuccess(request, reply, {
            data: result,
            message: getApiContent("en").api.adminLoginCodeSent,
            statusCode: 201,
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : getApiContent(validated.value.language).api
                          .adminLoginUnable,
            statusCode: getErrorStatusCode(error) ?? 500,
        });
    }
}

async function resendLoginCode(
    request: FastifyRequest<{ Body?: LoginBody }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const validated = validateEmailBody(request.body);
    if (validated.errors.length) {
        return sendError(request, reply, {
            data: { errors: validated.errors },
            messageKey: "validationError",
            statusCode: 400,
        });
    }

    try {
        const result = await adminService.resendLoginCode(pg, validated.value);

        return sendSuccess(request, reply, {
            data: result,
            message: getApiContent("en").api.adminLoginCodeSent,
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : getApiContent(validated.value.language).api
                          .adminLoginUnable,
            statusCode: getErrorStatusCode(error) ?? 500,
        });
    }
}

async function verifyLoginCode(
    request: FastifyRequest<{ Body?: VerifyLoginBody }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const validated = validateEmailBody(request.body);
    const code = normalizeVerificationCode(request.body?.code);

    if (!code) {
        validated.errors.push(
            getApiContent(validated.value.language).api
                .verificationCodeRequired,
        );
    }

    if (validated.errors.length) {
        return sendError(request, reply, {
            data: { errors: validated.errors },
            messageKey: "validationError",
            statusCode: 400,
        });
    }

    try {
        const result = await adminService.verifyLoginCode(pg, {
            ...validated.value,
            code,
        });

        return sendSuccess(request, reply, {
            data: result,
            message: getApiContent("en").api.adminLoginVerified,
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : getApiContent(validated.value.language).api
                          .adminLoginUnable,
            statusCode: getErrorStatusCode(error) ?? 400,
        });
    }
}

async function getDashboardCounts(
    request: FastifyRequest,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const query = request.query as { districtId?: string; stateId?: string };
    const filterStateId = query.stateId ? Number(query.stateId) : undefined;
    const filterDistrictId = query.districtId
        ? Number(query.districtId)
        : undefined;
    const validFilterStateId =
        filterStateId !== undefined &&
        Number.isFinite(filterStateId) &&
        filterStateId > 0
            ? filterStateId
            : undefined;
    const validFilterDistrictId =
        filterDistrictId !== undefined &&
        Number.isFinite(filterDistrictId) &&
        filterDistrictId > 0
            ? filterDistrictId
            : undefined;

    try {
        const result = await adminService.getDashboardCounts(
            pg,
            getAdminAccess(request),
            validFilterStateId,
            validFilterDistrictId,
        );

        return sendSuccess(request, reply, {
            data: result,
            message: getApiContent("en").api.adminDashboardCountsFetched,
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : getApiContent("en").api.internalServerError,
            statusCode: getErrorStatusCode(error) ?? 500,
        });
    }
}

async function getServerHealth(request: FastifyRequest, reply: FastifyReply) {
    try {
        const result = await adminService.getServerHealth(
            getAdminAccess(request),
        );

        return reply.code(200).send(result);
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : getApiContent("en").api.internalServerError,
            statusCode: getErrorStatusCode(error) ?? 500,
        });
    }
}

async function getUsers(
    request: FastifyRequest<{ Querystring: UsersQuery }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const page = parsePositiveInteger(request.query.page) ?? 1;
    const pageSize = parsePositiveInteger(request.query.pageSize) ?? 20;

    try {
        const result = await adminService.getUsers(pg, {
            access: getAdminAccess(request),
            page,
            pageSize,
            search: request.query.search,
        });

        return sendSuccess(request, reply, {
            data: result,
            message: "Users fetched successfully.",
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : getApiContent("en").api.internalServerError,
            statusCode: getErrorStatusCode(error) ?? 500,
        });
    }
}

async function getUser(
    request: FastifyRequest<{ Params: UserParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const userId = parsePositiveInteger(request.params.userId);

    if (!userId) {
        return sendError(request, reply, {
            message: "A valid user id is required.",
            statusCode: 400,
        });
    }

    try {
        const user = await adminService.getUser(
            pg,
            userId,
            getAdminAccess(request),
        );

        if (!user) {
            return sendError(request, reply, {
                message: "User not found.",
                statusCode: 404,
            });
        }

        return sendSuccess(request, reply, {
            data: { user },
            message: "User fetched successfully.",
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message: getApiContent("en").api.internalServerError,
            statusCode: 500,
        });
    }
}

async function createUser(
    request: FastifyRequest<{ Body?: UpsertUserBody }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    if (!isPlainObject(request.body)) {
        return sendError(request, reply, {
            message: "A valid user body is required.",
            statusCode: 400,
        });
    }

    try {
        const result = await adminService.createUser(
            pg,
            request.body,
            getAdminAccess(request),
        );

        await auditService.recordRichAuditEntry(request, pg, {
            actorType: "admin",
            actorId: getAdminAccess(request).userId,
            category: "user",
            action: "user.created",
            statusCode: 201,
            details: { body: request.body },
        });

        return sendSuccess(request, reply, {
            data: result,
            message: "User created successfully.",
            statusCode: 201,
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : getApiContent("en").api.internalServerError,
            statusCode:
                error instanceof AdminRuleError
                    ? error.statusCode
                    : (getErrorStatusCode(error) ?? 500),
        });
    }
}

async function updateUser(
    request: FastifyRequest<{
        Body?: UpsertUserBody;
        Params: UserParams;
    }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const userId = parsePositiveInteger(request.params.userId);

    if (!userId) {
        return sendError(request, reply, {
            message: "A valid user id is required.",
            statusCode: 400,
        });
    }

    if (!isPlainObject(request.body)) {
        return sendError(request, reply, {
            message: "A valid user update body is required.",
            statusCode: 400,
        });
    }

    try {
        const before = await adminService.getUser(
            pg,
            userId,
            getAdminAccess(request),
        );

        const result = await adminService.updateUser(
            pg,
            userId,
            request.body,
            getAdminAccess(request),
        );

        if (!result) {
            return sendError(request, reply, {
                message: "User not found.",
                statusCode: 404,
            });
        }

        await auditService.recordRichAuditEntry(request, pg, {
            actorType: "admin",
            actorId: getAdminAccess(request).userId,
            category: "user",
            action: "user.updated",
            statusCode: 200,
            details: {
                changes: auditService.buildFieldChanges(
                    before as unknown as Record<string, unknown>,
                    result.user as unknown as Record<string, unknown>,
                    Object.keys(request.body),
                ),
            },
        });

        return sendSuccess(request, reply, {
            data: result,
            message: "User updated successfully.",
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : getApiContent("en").api.internalServerError,
            statusCode:
                error instanceof AdminRuleError
                    ? error.statusCode
                    : (getErrorStatusCode(error) ?? 500),
        });
    }
}

async function deleteUser(
    request: FastifyRequest<{ Params: UserParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const userId = parsePositiveInteger(request.params.userId);

    if (!userId) {
        return sendError(request, reply, {
            message: "A valid user id is required.",
            statusCode: 400,
        });
    }

    try {
        const result = await adminService.deleteUser(
            pg,
            userId,
            getAdminAccess(request),
        );

        if (!result) {
            return sendError(request, reply, {
                message: "User not found.",
                statusCode: 404,
            });
        }

        await auditService.recordRichAuditEntry(request, pg, {
            actorType: "admin",
            actorId: getAdminAccess(request).userId,
            category: "user",
            action: "user.deleted",
            statusCode: 200,
            details: { userId },
        });

        return sendSuccess(request, reply, {
            data: result,
            message: "User deactivated successfully.",
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : getApiContent("en").api.internalServerError,
            statusCode:
                error instanceof AdminRuleError
                    ? error.statusCode
                    : (getErrorStatusCode(error) ?? 500),
        });
    }
}

function handleAdminSettingsError(
    request: FastifyRequest,
    reply: FastifyReply,
    error: unknown,
) {
    request.server.log.error(error);

    return sendError(request, reply, {
        message:
            error instanceof Error
                ? error.message
                : getApiContent("en").api.internalServerError,
        statusCode:
            error instanceof AdminRuleError
                ? error.statusCode
                : (getErrorStatusCode(error) ?? 500),
    });
}

function requireSettingBody(
    request: FastifyRequest<{ Body?: UpsertSettingBody }>,
    reply: FastifyReply,
) {
    if (isPlainObject(request.body)) return request.body;

    sendError(request, reply, {
        message: "A valid settings body is required.",
        statusCode: 400,
    });

    return null;
}

async function getSettingsStates(request: FastifyRequest, reply: FastifyReply) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    try {
        return sendSuccess(request, reply, {
            data: { states: await adminService.getSettingsStates(pg) },
            message: "States fetched successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function getSettingsConfigurations(
    request: FastifyRequest,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    try {
        return sendSuccess(request, reply, {
            data: {
                configurations:
                    await adminService.getSettingsConfigurations(pg),
            },
            message: "Configurations fetched successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function getSettingsConfiguration(
    request: FastifyRequest<{ Params: SettingConfigurationParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    if (!isNonEmptyString(request.params.key)) {
        return sendError(request, reply, {
            message: "A valid configuration key is required.",
            statusCode: 400,
        });
    }

    try {
        const configuration = await adminService.getSettingsConfiguration(
            pg,
            request.params.key,
        );
        if (!configuration) {
            return sendError(request, reply, {
                message: "Configuration not found.",
                statusCode: 404,
            });
        }

        return sendSuccess(request, reply, {
            data: { configuration },
            message: "Configuration fetched successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function createSettingsConfiguration(
    request: FastifyRequest<{ Body?: UpsertSettingBody }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    const body = requireSettingBody(request, reply);
    if (!pg || !body) return reply;

    try {
        return sendSuccess(request, reply, {
            data: await adminService.createSettingsConfiguration(pg, body),
            message: "Configuration created successfully.",
            statusCode: 201,
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function updateSettingsConfiguration(
    request: FastifyRequest<{
        Body?: UpsertSettingBody;
        Params: SettingConfigurationParams;
    }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    const body = requireSettingBody(request, reply);
    if (!pg || !body) return reply;
    if (!isNonEmptyString(request.params.key)) {
        return sendError(request, reply, {
            message: "A valid configuration key is required.",
            statusCode: 400,
        });
    }

    try {
        const result = await adminService.updateSettingsConfiguration(
            pg,
            request.params.key,
            body,
        );
        if (!result) {
            return sendError(request, reply, {
                message: "Configuration not found.",
                statusCode: 404,
            });
        }

        return sendSuccess(request, reply, {
            data: result,
            message: "Configuration updated successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function deleteSettingsConfiguration(
    request: FastifyRequest<{ Params: SettingConfigurationParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    if (!isNonEmptyString(request.params.key)) {
        return sendError(request, reply, {
            message: "A valid configuration key is required.",
            statusCode: 400,
        });
    }

    try {
        const result = await adminService.deleteSettingsConfiguration(
            pg,
            request.params.key,
        );
        if (!result) {
            return sendError(request, reply, {
                message: "Configuration not found.",
                statusCode: 404,
            });
        }

        return sendSuccess(request, reply, {
            data: result,
            message: "Configuration deactivated successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function getSettingsState(
    request: FastifyRequest<{ Params: SettingItemParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    const id = parsePositiveInteger(request.params.id);
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });

    try {
        const state = await adminService.getSettingsState(pg, id);
        if (!state)
            return sendError(request, reply, {
                message: "State not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: { state },
            message: "State fetched successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function createSettingsState(
    request: FastifyRequest<{ Body?: UpsertSettingBody }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    const body = requireSettingBody(request, reply);
    if (!pg || !body) return reply;

    try {
        return sendSuccess(request, reply, {
            data: await adminService.createSettingsState(pg, body),
            message: "State created successfully.",
            statusCode: 201,
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function updateSettingsState(
    request: FastifyRequest<{
        Body?: UpsertSettingBody;
        Params: SettingItemParams;
    }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    const body = requireSettingBody(request, reply);
    const id = parsePositiveInteger(request.params.id);
    if (!pg || !body) return reply;
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });

    try {
        const result = await adminService.updateSettingsState(pg, id, body);
        if (!result)
            return sendError(request, reply, {
                message: "State not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: result,
            message: "State updated successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function deleteSettingsState(
    request: FastifyRequest<{ Params: SettingItemParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    const id = parsePositiveInteger(request.params.id);
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });

    try {
        const result = await adminService.deleteSettingsState(pg, id);
        if (!result)
            return sendError(request, reply, {
                message: "State not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: result,
            message: "State deactivated successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function getSettingsDistricts(
    request: FastifyRequest,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    try {
        return sendSuccess(request, reply, {
            data: { districts: await adminService.getSettingsDistricts(pg) },
            message: "Districts fetched successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function getSettingsDistrict(
    request: FastifyRequest<{ Params: SettingItemParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    const id = parsePositiveInteger(request.params.id);
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });
    try {
        const district = await adminService.getSettingsDistrict(pg, id);
        if (!district)
            return sendError(request, reply, {
                message: "District not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: { district },
            message: "District fetched successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function createSettingsDistrict(
    request: FastifyRequest<{ Body?: UpsertSettingBody }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    const body = requireSettingBody(request, reply);
    if (!pg || !body) return reply;
    try {
        return sendSuccess(request, reply, {
            data: await adminService.createSettingsDistrict(pg, body),
            message: "District created successfully.",
            statusCode: 201,
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function updateSettingsDistrict(
    request: FastifyRequest<{
        Body?: UpsertSettingBody;
        Params: SettingItemParams;
    }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    const body = requireSettingBody(request, reply);
    const id = parsePositiveInteger(request.params.id);
    if (!pg || !body) return reply;
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });
    try {
        const result = await adminService.updateSettingsDistrict(pg, id, body);
        if (!result)
            return sendError(request, reply, {
                message: "District not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: result,
            message: "District updated successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function deleteSettingsDistrict(
    request: FastifyRequest<{ Params: SettingItemParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    const id = parsePositiveInteger(request.params.id);
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });
    try {
        const result = await adminService.deleteSettingsDistrict(pg, id);
        if (!result)
            return sendError(request, reply, {
                message: "District not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: result,
            message: "District deactivated successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function getSettingsInstituteTypes(
    request: FastifyRequest,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    try {
        return sendSuccess(request, reply, {
            data: {
                instituteTypes:
                    await adminService.getSettingsInstituteTypes(pg),
            },
            message: "Institute types fetched successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function getSettingsInstituteType(
    request: FastifyRequest<{ Params: SettingItemParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    const id = parsePositiveInteger(request.params.id);
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });
    try {
        const instituteType = await adminService.getSettingsInstituteType(
            pg,
            id,
        );
        if (!instituteType)
            return sendError(request, reply, {
                message: "Institute type not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: { instituteType },
            message: "Institute type fetched successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function createSettingsInstituteType(
    request: FastifyRequest<{ Body?: UpsertSettingBody }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    const body = requireSettingBody(request, reply);
    if (!pg || !body) return reply;
    try {
        return sendSuccess(request, reply, {
            data: await adminService.createSettingsInstituteType(pg, body),
            message: "Institute type created successfully.",
            statusCode: 201,
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function updateSettingsInstituteType(
    request: FastifyRequest<{
        Body?: UpsertSettingBody;
        Params: SettingItemParams;
    }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    const body = requireSettingBody(request, reply);
    const id = parsePositiveInteger(request.params.id);
    if (!pg || !body) return reply;
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });
    try {
        const result = await adminService.updateSettingsInstituteType(
            pg,
            id,
            body,
        );
        if (!result)
            return sendError(request, reply, {
                message: "Institute type not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: result,
            message: "Institute type updated successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function deleteSettingsInstituteType(
    request: FastifyRequest<{ Params: SettingItemParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    const id = parsePositiveInteger(request.params.id);
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });
    try {
        const result = await adminService.deleteSettingsInstituteType(pg, id);
        if (!result)
            return sendError(request, reply, {
                message: "Institute type not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: result,
            message: "Institute type deactivated successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function getSettingsParticipantCategories(
    request: FastifyRequest,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    try {
        return sendSuccess(request, reply, {
            data: {
                participantCategories:
                    await adminService.getSettingsParticipantCategories(pg),
            },
            message: "Participant categories fetched successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function getSettingsParticipantCategory(
    request: FastifyRequest<{ Params: SettingItemParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    const id = parsePositiveInteger(request.params.id);
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });
    try {
        const participantCategory =
            await adminService.getSettingsParticipantCategory(pg, id);
        if (!participantCategory)
            return sendError(request, reply, {
                message: "Participant category not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: { participantCategory },
            message: "Participant category fetched successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function createSettingsParticipantCategory(
    request: FastifyRequest<{ Body?: UpsertSettingBody }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    const body = requireSettingBody(request, reply);
    if (!pg || !body) return reply;
    try {
        return sendSuccess(request, reply, {
            data: await adminService.createSettingsParticipantCategory(
                pg,
                body,
            ),
            message: "Participant category created successfully.",
            statusCode: 201,
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function updateSettingsParticipantCategory(
    request: FastifyRequest<{
        Body?: UpsertSettingBody;
        Params: SettingItemParams;
    }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    const body = requireSettingBody(request, reply);
    const id = parsePositiveInteger(request.params.id);
    if (!pg || !body) return reply;
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });
    try {
        const result = await adminService.updateSettingsParticipantCategory(
            pg,
            id,
            body,
        );
        if (!result)
            return sendError(request, reply, {
                message: "Participant category not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: result,
            message: "Participant category updated successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function deleteSettingsParticipantCategory(
    request: FastifyRequest<{ Params: SettingItemParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    const id = parsePositiveInteger(request.params.id);
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });
    try {
        const result = await adminService.deleteSettingsParticipantCategory(
            pg,
            id,
        );
        if (!result)
            return sendError(request, reply, {
                message: "Participant category not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: result,
            message: "Participant category deactivated successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function getSettingsChallengeCategories(
    request: FastifyRequest,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    try {
        return sendSuccess(request, reply, {
            data: {
                challengeCategories:
                    await adminService.getSettingsChallengeCategories(pg),
            },
            message: "Challenge categories fetched successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function getSettingsChallengeCategory(
    request: FastifyRequest<{ Params: SettingItemParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    const id = parsePositiveInteger(request.params.id);
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });
    try {
        const challengeCategory =
            await adminService.getSettingsChallengeCategory(pg, id);
        if (!challengeCategory)
            return sendError(request, reply, {
                message: "Challenge category not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: { challengeCategory },
            message: "Challenge category fetched successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function createSettingsChallengeCategory(
    request: FastifyRequest<{ Body?: UpsertSettingBody }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    const body = requireSettingBody(request, reply);
    if (!pg || !body) return reply;
    try {
        return sendSuccess(request, reply, {
            data: await adminService.createSettingsChallengeCategory(pg, body),
            message: "Challenge category created successfully.",
            statusCode: 201,
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function updateSettingsChallengeCategory(
    request: FastifyRequest<{
        Body?: UpsertSettingBody;
        Params: SettingItemParams;
    }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    const body = requireSettingBody(request, reply);
    const id = parsePositiveInteger(request.params.id);
    if (!pg || !body) return reply;
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });
    try {
        const result = await adminService.updateSettingsChallengeCategory(
            pg,
            id,
            body,
        );
        if (!result)
            return sendError(request, reply, {
                message: "Challenge category not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: result,
            message: "Challenge category updated successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function deleteSettingsChallengeCategory(
    request: FastifyRequest<{ Params: SettingItemParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    const id = parsePositiveInteger(request.params.id);
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });
    try {
        const result = await adminService.deleteSettingsChallengeCategory(
            pg,
            id,
        );
        if (!result)
            return sendError(request, reply, {
                message: "Challenge category not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: result,
            message: "Challenge category deactivated successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function getSettingsUserRoles(
    request: FastifyRequest,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    try {
        return sendSuccess(request, reply, {
            data: { userRoles: await adminService.getSettingsUserRoles(pg) },
            message: "User roles fetched successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function getSettingsUserRole(
    request: FastifyRequest<{ Params: SettingRoleParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    if (!isNonEmptyString(request.params.role))
        return sendError(request, reply, {
            message: "A valid role is required.",
            statusCode: 400,
        });
    try {
        const userRole = await adminService.getSettingsUserRole(
            pg,
            request.params.role,
        );
        if (!userRole)
            return sendError(request, reply, {
                message: "User role not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: { userRole },
            message: "User role fetched successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function createSettingsUserRole(
    request: FastifyRequest<{ Body?: UpsertSettingBody }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    const body = requireSettingBody(request, reply);
    if (!pg || !body) return reply;
    try {
        const data = await adminService.createSettingsUserRole(pg, body);
        await auditService.recordRichAuditEntry(request, pg, {
            actorType: "admin",
            actorId: getAdminAccess(request).userId,
            category: "settings",
            action: "settings.user_role.created",
            statusCode: 201,
            details: { body },
        });
        return sendSuccess(request, reply, {
            data,
            message: "User role created successfully.",
            statusCode: 201,
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function updateSettingsUserRole(
    request: FastifyRequest<{
        Body?: UpsertSettingBody;
        Params: SettingRoleParams;
    }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    const body = requireSettingBody(request, reply);
    if (!pg || !body) return reply;
    if (!isNonEmptyString(request.params.role))
        return sendError(request, reply, {
            message: "A valid role is required.",
            statusCode: 400,
        });
    try {
        const before = await adminService.getSettingsUserRole(
            pg,
            request.params.role,
        );
        const result = await adminService.updateSettingsUserRole(
            pg,
            request.params.role,
            body,
        );
        if (!result)
            return sendError(request, reply, {
                message: "User role not found.",
                statusCode: 404,
            });
        await auditService.recordRichAuditEntry(request, pg, {
            actorType: "admin",
            actorId: getAdminAccess(request).userId,
            category: "settings",
            action: "settings.user_role.updated",
            statusCode: 200,
            details: {
                role: request.params.role,
                changes: auditService.buildFieldChanges(
                    before as unknown as Record<string, unknown>,
                    result.userRole as unknown as Record<string, unknown>,
                    Object.keys(body),
                ),
            },
        });
        return sendSuccess(request, reply, {
            data: result,
            message: "User role updated successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function deleteSettingsUserRole(
    request: FastifyRequest<{ Params: SettingRoleParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    if (!isNonEmptyString(request.params.role))
        return sendError(request, reply, {
            message: "A valid role is required.",
            statusCode: 400,
        });
    try {
        const result = await adminService.deleteSettingsUserRole(
            pg,
            request.params.role,
        );
        if (!result)
            return sendError(request, reply, {
                message: "User role not found.",
                statusCode: 404,
            });
        await auditService.recordRichAuditEntry(request, pg, {
            actorType: "admin",
            actorId: getAdminAccess(request).userId,
            category: "settings",
            action: "settings.user_role.deleted",
            statusCode: 200,
            details: { role: request.params.role },
        });
        return sendSuccess(request, reply, {
            data: result,
            message: "User role deactivated successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function getRbacRules(request: FastifyRequest, reply: FastifyReply) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    try {
        return sendSuccess(request, reply, {
            data: await adminService.getRbacRules(pg),
            message: "RBAC rules fetched successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function getRbacRule(
    request: FastifyRequest<{ Params: RbacRuleParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;
    const id = parsePositiveInteger(request.params.id);
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });
    try {
        const result = await adminService.getRbacRule(pg, id);
        if (!result)
            return sendError(request, reply, {
                message: "RBAC rule not found.",
                statusCode: 404,
            });
        return sendSuccess(request, reply, {
            data: result,
            message: "RBAC rule fetched successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function createRbacRule(
    request: FastifyRequest<{ Body?: UpsertSettingBody }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    const body = requireSettingBody(request, reply);
    if (!pg || !body) return reply;
    try {
        const data = await adminService.createRbacRule(pg, body);
        await auditService.recordRichAuditEntry(request, pg, {
            actorType: "admin",
            actorId: getAdminAccess(request).userId,
            category: "settings",
            action: "settings.rbac_rule.created",
            statusCode: 201,
            details: { body },
        });
        return sendSuccess(request, reply, {
            data,
            message: "RBAC rule created successfully.",
            statusCode: 201,
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function updateRbacRule(
    request: FastifyRequest<{
        Body?: UpsertSettingBody;
        Params: RbacRuleParams;
    }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    const body = requireSettingBody(request, reply);
    const id = parsePositiveInteger(request.params.id);
    if (!pg || !body) return reply;
    if (!id)
        return sendError(request, reply, {
            message: "A valid id is required.",
            statusCode: 400,
        });
    try {
        const before = await adminService.getRbacRule(pg, id);
        const result = await adminService.updateRbacRule(pg, id, body);
        if (!result)
            return sendError(request, reply, {
                message: "RBAC rule not found.",
                statusCode: 404,
            });
        await auditService.recordRichAuditEntry(request, pg, {
            actorType: "admin",
            actorId: getAdminAccess(request).userId,
            category: "settings",
            action: "settings.rbac_rule.updated",
            statusCode: 200,
            details: {
                id,
                changes: auditService.buildFieldChanges(
                    before?.rbacRule as unknown as Record<string, unknown>,
                    result.rbacRule as unknown as Record<string, unknown>,
                    Object.keys(body),
                ),
            },
        });
        return sendSuccess(request, reply, {
            data: result,
            message: "RBAC rule updated successfully.",
        });
    } catch (error) {
        return handleAdminSettingsError(request, reply, error);
    }
}

async function getApplications(
    request: FastifyRequest<{ Querystring: ApplicationsQuery }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const page = parsePositiveInteger(request.query.page) ?? 1;
    const pageSize = parsePositiveInteger(request.query.pageSize) ?? 10;

    try {
        const result = await adminService.getApplications(pg, {
            access: getAdminAccess(request),
            // Honoured for SUPERADMIN only; the service ignores it otherwise.
            includeIncomplete: request.query.includeIncomplete === "true",
            page,
            pageSize,
            search: request.query.search,
            sortBy: normalizeSortBy(request.query.sortBy),
            sortDirection: normalizeSortDirection(request.query.sortDirection),
            // Only completed (submitted) applications are listed by default.
            status: "submitted",
        });

        return sendSuccess(request, reply, {
            data: {
                ...result,
                applications: await attachEvaluationSummaries(
                    pg,
                    result.applications,
                    (error) => request.server.log.error(error),
                ),
            },
            message: "Applications fetched successfully.",
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message: getApiContent("en").api.internalServerError,
            statusCode: 500,
        });
    }
}

async function getApplication(
    request: FastifyRequest<{ Params: ApplicationParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const applicationId = parsePositiveInteger(request.params.applicationId);

    if (!applicationId) {
        return sendError(request, reply, {
            message: "A valid application id is required.",
            statusCode: 400,
        });
    }

    try {
        const result = await adminService.getApplications(pg, {
            access: getAdminAccess(request),
            applicationId,
            pageSize: 1,
        });
        const found = result.applications[0];

        if (!found) {
            return sendError(request, reply, {
                message: "Application not found.",
                statusCode: 404,
            });
        }

        const [application] = await attachEvaluationSummaries(
            pg,
            [found],
            (error) => request.server.log.error(error),
        );

        return sendSuccess(request, reply, {
            data: { application },
            message: "Application fetched successfully.",
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message: getApiContent("en").api.internalServerError,
            statusCode: 500,
        });
    }
}

async function updateApplication(
    request: FastifyRequest<{
        Body?: UpdateApplicationBody;
        Params: ApplicationParams;
    }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const applicationId = parsePositiveInteger(request.params.applicationId);

    if (!applicationId) {
        return sendError(request, reply, {
            message: "A valid application id is required.",
            statusCode: 400,
        });
    }

    if (!isPlainObject(request.body)) {
        return sendError(request, reply, {
            message: "A valid application update body is required.",
            statusCode: 400,
        });
    }

    try {
        const beforeResult = await adminService.getApplications(pg, {
            access: getAdminAccess(request),
            applicationId,
            pageSize: 1,
        });
        const before = beforeResult.applications[0] as
            | Record<string, unknown>
            | undefined;

        const result = await adminService.updateApplication(
            pg,
            {
                applicationId,
                values: request.body,
            },
            getAdminAccess(request),
        );

        if (!result) {
            return sendError(request, reply, {
                message: "Application not found.",
                statusCode: 404,
            });
        }

        const after = result.application as Record<string, unknown>;
        await auditService.recordRichAuditEntry(request, pg, {
            actorType: "admin",
            actorId: getAdminAccess(request).userId,
            category: "application",
            action: "application.updated",
            applicationId,
            applicationNumber: (after.applicationNumber as string) ?? null,
            ...applicantIdentity(after),
            statusCode: 200,
            details: {
                changes: applicationUpdateChanges(before, after, request.body),
            },
        });

        return sendSuccess(request, reply, {
            data: result,
            message: "Application updated successfully.",
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : getApiContent("en").api.internalServerError,
            statusCode:
                error instanceof AdminRuleError
                    ? error.statusCode
                    : (getErrorStatusCode(error) ?? 500),
        });
    }
}

async function deleteApplication(
    request: FastifyRequest<{ Params: ApplicationParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const applicationId = parsePositiveInteger(request.params.applicationId);

    if (!applicationId) {
        return sendError(request, reply, {
            message: "A valid application id is required.",
            statusCode: 400,
        });
    }

    try {
        const beforeResult = await adminService.getApplications(pg, {
            access: getAdminAccess(request),
            applicationId,
            pageSize: 1,
        });
        const before = beforeResult.applications[0] as
            | Record<string, unknown>
            | undefined;

        const result = await adminService.deleteApplication(
            pg,
            applicationId,
            getAdminAccess(request),
        );

        if (!result) {
            return sendError(request, reply, {
                message: "Application not found.",
                statusCode: 404,
            });
        }

        const fileDeleteResults = await Promise.allSettled(
            result.documents.map(async (document) => {
                const filePath = await resolveStoredFilePath(
                    document.storageKey,
                );
                if (!filePath) return false;
                await unlink(filePath);
                return true;
            }),
        );
        const filesDeleted = fileDeleteResults.filter(
            (fileResult) =>
                fileResult.status === "fulfilled" && fileResult.value,
        ).length;
        const fileDeleteFailures = fileDeleteResults.filter(
            (fileResult) => fileResult.status === "rejected",
        ).length;

        await auditService.recordRichAuditEntry(request, pg, {
            actorType: "admin",
            actorId: getAdminAccess(request).userId,
            category: "application",
            action: "application.deleted",
            applicationId,
            applicationNumber: result.application.applicationNumber,
            ...applicantIdentity(before),
            statusCode: 200,
            details: {
                documentsDeleted: result.documents.length,
                filesDeleted,
            },
        });

        return sendSuccess(request, reply, {
            data: {
                ...result,
                fileDeleteFailures,
                filesDeleted,
            },
            message: "Application deleted successfully.",
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : getApiContent("en").api.internalServerError,
            statusCode: getErrorStatusCode(error) ?? 500,
        });
    }
}

async function downloadApplicationDocument(
    request: FastifyRequest<{ Params: ApplicationDocumentParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const applicationId = parsePositiveInteger(request.params.applicationId);
    const documentId = parsePositiveInteger(request.params.documentId);

    if (!applicationId || !documentId) {
        return sendError(request, reply, {
            message: "A valid application id and document id are required.",
            statusCode: 400,
        });
    }

    try {
        const document = await adminService.getApplicationDocumentDownload(
            pg,
            {
                applicationId,
                documentId,
            },
            getAdminAccess(request),
        );

        if (!document) {
            return sendError(request, reply, {
                message: "Document not found.",
                statusCode: 404,
            });
        }

        const filePath = await resolveStoredFilePath(document.storageKey);

        if (!filePath) {
            return sendError(request, reply, {
                message: "Document file not found on server.",
                statusCode: 404,
            });
        }

        return reply
            .header("Content-Type", document.mimeType)
            .header("Content-Length", String(document.fileSizeBytes))
            .header(
                "Content-Disposition",
                contentDispositionFileName(document.originalFileName),
            )
            .send(createReadStream(filePath));
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message: "Document could not be downloaded.",
            statusCode: 404,
        });
    }
}

async function deleteApplicationDocument(
    request: FastifyRequest<{ Params: ApplicationDocumentParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const applicationId = parsePositiveInteger(request.params.applicationId);
    const documentId = parsePositiveInteger(request.params.documentId);

    if (!applicationId || !documentId) {
        return sendError(request, reply, {
            message: "A valid application id and document id are required.",
            statusCode: 400,
        });
    }

    try {
        const result = await adminService.deleteApplicationDocument(
            pg,
            {
                applicationId,
                documentId,
            },
            getAdminAccess(request),
        );

        if (!result) {
            return sendError(request, reply, {
                message: "Document not found.",
                statusCode: 404,
            });
        }

        const filePath = await resolveStoredFilePath(
            result.document.storageKey,
        );
        let fileDeleted = false;

        if (filePath) {
            await unlink(filePath);
            fileDeleted = true;
        }

        const appRow = await pg.query<{
            application_number: string;
            full_name: string | null;
            mobile: string | null;
        }>(
            `SELECT pa.application_number, p.full_name, p.mobile
             FROM public.participant_applications pa
             LEFT JOIN public.participants p ON p.id = pa.participant_id
             WHERE pa.id = $1`,
            [applicationId],
        );
        await auditService.recordRichAuditEntry(request, pg, {
            actorType: "admin",
            actorId: getAdminAccess(request).userId,
            category: "application",
            action: "application.document_deleted",
            applicationId,
            applicationNumber: appRow.rows[0]?.application_number ?? null,
            applicantFullName: appRow.rows[0]?.full_name ?? null,
            applicantPhone: appRow.rows[0]?.mobile ?? null,
            statusCode: 200,
            details: {
                documentId,
                originalFileName: result.document.originalFileName,
            },
        });

        return sendSuccess(request, reply, {
            data: {
                ...result,
                fileDeleted,
            },
            message: "Document deleted successfully.",
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : "Document could not be deleted.",
            statusCode: getErrorStatusCode(error) ?? 500,
        });
    }
}

async function downloadApplicationPdf(
    request: FastifyRequest<{ Params: ApplicationParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const applicationId = parsePositiveInteger(request.params.applicationId);

    if (!applicationId) {
        return sendError(request, reply, {
            message: "A valid application id is required.",
            statusCode: 400,
        });
    }

    try {
        const result = await adminService.getApplications(pg, {
            access: getAdminAccess(request),
            applicationId,
            pageSize: 1,
        });
        const application = result.applications[0];

        if (!application) {
            return sendError(request, reply, {
                message: "Application not found.",
                statusCode: 404,
            });
        }

        const pdf = generateApplicationPdf(application);
        const applicationNumber =
            typeof application.applicationNumber === "string"
                ? application.applicationNumber
                : `application-${applicationId}`;

        return reply
            .header("Content-Type", "application/pdf")
            .header("Content-Length", String(pdf.length))
            .header(
                "Content-Disposition",
                contentDispositionFileName(`${applicationNumber}.pdf`),
            )
            .send(pdf);
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message: "Application PDF could not be generated.",
            statusCode: 500,
        });
    }
}

async function downloadScoringCardPdf(
    request: FastifyRequest<{ Params: ApplicationParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const applicationId = parsePositiveInteger(request.params.applicationId);
    if (!applicationId) {
        return sendError(request, reply, {
            message: "A valid application id is required.",
            statusCode: 400,
        });
    }

    try {
        const result = await adminService.getApplications(pg, {
            access: getAdminAccess(request),
            applicationId,
            pageSize: 1,
        });
        const [application] = await attachEvaluationSummaries(
            pg,
            result.applications,
            (error) => request.server.log.error(error),
        );

        if (!application || application.evaluation?.status !== "evaluated") {
            return sendError(request, reply, {
                message: "Evaluated application not found.",
                statusCode: 404,
            });
        }

        type EvalRow = {
            id: string;
            total_score: number;
            recommendation: string | null;
            comments: string | null;
            submitted_at: string | null;
            jury_name: string;
            jury_designation: string | null;
            jury_institute: string | null;
            jury_email: string | null;
            jury_phone: string | null;
        };

        const evalResult = await pg.query<EvalRow>(
            `SELECT DISTINCT ON (e.application_id)
                e.id::text, e.total_score, e.recommendation, e.comments, e.submitted_at,
                jp.full_name AS jury_name,
                jp.designation AS jury_designation,
                jp.organisation_name AS jury_institute,
                jp.email AS jury_email,
                jp.mobile AS jury_phone
             FROM public.jury_evaluations e
             JOIN public.jury_profiles jp ON jp.id = e.jury_profile_id
             WHERE e.application_id = $1
               AND e.status IN ('submitted', 'auto_submitted')
             ORDER BY e.application_id, CASE e.level WHEN 'State' THEN 0 ELSE 1 END`,
            [applicationId],
        );
        const evalRow = evalResult.rows[0];

        if (!evalRow) {
            return sendError(request, reply, {
                message: "Evaluation not found.",
                statusCode: 404,
            });
        }

        type ScoreRow = { criterion_key: string; score: number };
        const scoresResult = await pg.query<ScoreRow>(
            `SELECT criterion_key, score FROM public.jury_evaluation_scores WHERE evaluation_id = $1`,
            [evalRow.id],
        );
        const scores: Record<string, number> = {};
        for (const row of scoresResult.rows)
            scores[row.criterion_key] = row.score;

        type LocalizedName = { en?: string; bn?: string };
        type WithName = { name?: LocalizedName };

        const districtObj = (application as Record<string, unknown>).district;
        const districtName =
            typeof districtObj === "object" && districtObj !== null
                ? String(
                      (districtObj as WithName).name?.en ??
                          (districtObj as WithName).name?.bn ??
                          "-",
                  )
                : "-";

        const stateObj = (application as Record<string, unknown>).state;
        const stateName =
            typeof stateObj === "object" && stateObj !== null
                ? String(
                      (stateObj as WithName).name?.en ??
                          (stateObj as WithName).name?.bn ??
                          "-",
                  )
                : "-";

        const participantCategoryObj = (application as Record<string, unknown>)
            .participantCategory;
        const participantCategoryName =
            typeof participantCategoryObj === "object" &&
            participantCategoryObj !== null
                ? String(
                      (participantCategoryObj as WithName).name?.en ??
                          (participantCategoryObj as WithName).name?.bn ??
                          "-",
                  )
                : "-";

        const pdf = generateScoringCardPdf({
            applicationNumber: String(application.applicationNumber ?? "-"),
            city: String((application as Record<string, unknown>).city ?? "-"),
            district: districtName,
            state: stateName,
            juryName: evalRow.jury_name ?? "-",
            juryDesignation: evalRow.jury_designation,
            juryInstitute: evalRow.jury_institute,
            juryEmail: evalRow.jury_email,
            juryPhone: evalRow.jury_phone,
            participantCategory: participantCategoryName,
            participationMode: String(
                (application as Record<string, unknown>).participationMode ??
                    "-",
            ),
            recommendation: evalRow.recommendation,
            remarks: evalRow.comments,
            scores,
            submittedAt: evalRow.submitted_at,
            totalScore: evalRow.total_score,
        });

        const applicationNumber =
            typeof application.applicationNumber === "string"
                ? application.applicationNumber
                : `application-${applicationId}`;

        return reply
            .header("Content-Type", "application/pdf")
            .header("Content-Length", String(pdf.length))
            .header(
                "Content-Disposition",
                contentDispositionFileName(
                    `${applicationNumber}-scoring-card.pdf`,
                ),
            )
            .send(pdf);
    } catch (error) {
        request.server.log.error(error);
        return sendError(request, reply, {
            message: "Scoring card PDF could not be generated.",
            statusCode: 500,
        });
    }
}

async function getPageViewAnalytics(
    request: FastifyRequest,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    try {
        const result = await adminService.getPageViewAnalytics(pg);

        return sendSuccess(request, reply, {
            data: result,
            message: "Page view analytics fetched successfully.",
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message: getApiContent("en").api.internalServerError,
            statusCode: 500,
        });
    }
}

async function getDashboardOrganisationTypeCounts(
    request: FastifyRequest,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    try {
        const result = await adminService.getDashboardOrganisationTypeCounts(
            pg,
            getAdminAccess(request),
        );

        return sendSuccess(request, reply, {
            data: result,
            message: getApiContent("en").api.adminDashboardCountsFetched,
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message: getApiContent("en").api.internalServerError,
            statusCode: 500,
        });
    }
}

async function getDashboardDistrictCounts(
    request: FastifyRequest<{ Querystring: { stateId?: string } }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const filterStateId = request.query.stateId
        ? Number(request.query.stateId)
        : undefined;

    try {
        const result = await adminService.getDashboardDistrictCounts(
            pg,
            getAdminAccess(request),
            Number.isFinite(filterStateId) ? filterStateId : undefined,
        );

        return sendSuccess(request, reply, {
            data: result,
            message: getApiContent("en").api.adminDashboardCountsFetched,
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message: getApiContent("en").api.internalServerError,
            statusCode: 500,
        });
    }
}

async function getDashboardJuryCategoryEvaluation(
    request: FastifyRequest<{
        Querystring: {
            stateId?: string;
            categoryKey?: string;
            districtId?: string;
            level?: string;
        };
    }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const stateId = Number(request.query.stateId);
    const categoryKey = request.query.categoryKey ?? "";
    const districtId = request.query.districtId
        ? Number(request.query.districtId)
        : undefined;

    if (!Number.isFinite(stateId) || stateId <= 0 || !categoryKey) {
        return sendError(request, reply, {
            message: "stateId and categoryKey are required.",
            statusCode: 400,
        });
    }

    try {
        const result = await adminService.getDashboardJuryCategoryEvaluation(
            pg,
            stateId,
            categoryKey,
            getAdminAccess(request),
            Number.isFinite(districtId) && districtId! > 0
                ? districtId
                : undefined,
            request.query.level === "State" || request.query.level === "District"
                ? request.query.level
                : undefined,
        );

        if (!result) {
            return sendError(request, reply, {
                message: "Not found or access denied.",
                statusCode: 404,
            });
        }

        return sendSuccess(request, reply, {
            data: result,
            message: getApiContent("en").api.adminDashboardCountsFetched,
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message: getApiContent("en").api.internalServerError,
            statusCode: 500,
        });
    }
}

async function getDashboardChallengeCategoryCounts(
    request: FastifyRequest,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    try {
        const result = await adminService.getDashboardChallengeCategoryCounts(
            pg,
            getAdminAccess(request),
        );

        return sendSuccess(request, reply, {
            data: result,
            message: getApiContent("en").api.adminDashboardCountsFetched,
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message: getApiContent("en").api.internalServerError,
            statusCode: 500,
        });
    }
}

async function getEmailNotifications(
    request: FastifyRequest<{ Querystring: EmailNotificationsQuery }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const page = parsePositiveInteger(request.query.page) ?? 1;
    const pageSize = Math.min(
        parsePositiveInteger(request.query.pageSize) ?? 10,
        100,
    );

    try {
        const result = await adminService.getEmailNotifications(pg, {
            page,
            pageSize,
            sortBy: normalizeEmailNotificationSortBy(request.query.sortBy),
            sortDirection: normalizeSortDirection(request.query.sortDirection),
        });

        return sendSuccess(request, reply, {
            data: result,
            message: "Email notifications fetched successfully.",
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : "Unable to fetch email notifications.",
            statusCode: getErrorStatusCode(error) ?? 500,
        });
    }
}

async function createEmailNotification(
    request: FastifyRequest<{ Body?: CreateEmailNotificationBody }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const body = request.body ?? {};
    const errors: string[] = [];
    const mode = body.mode === "bulk" ? "bulk" : "individual";
    const action = body.action === "send" ? "send" : "draft";
    const deliveryMode =
        body.deliveryMode === "scheduled" ? "scheduled" : "immediate";
    const senderName = isNonEmptyString(body.senderName)
        ? body.senderName.trim()
        : "";
    const replyToEmail = isNonEmptyString(body.replyToEmail)
        ? normalizeEmail(body.replyToEmail)
        : "";
    const name = isNonEmptyString(body.name) ? body.name.trim() : "";
    const subject = isNonEmptyString(body.subject) ? body.subject.trim() : "";
    const messageBody = isNonEmptyString(body.body) ? body.body.trim() : "";

    if (!name) errors.push("Notification/Campaign Name is required.");
    if (!senderName) errors.push("Sender name is required.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyToEmail)) {
        errors.push("A valid reply-to email is required.");
    }
    if (!subject) errors.push("Subject is required.");
    if (!messageBody) errors.push("Message body is required.");
    if (
        mode === "individual" &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
            String(body.recipientEmail ?? "").trim(),
        )
    ) {
        errors.push("A valid recipient email is required.");
    }
    if (
        mode === "bulk" &&
        normalizeRecipientEmails(body.recipientEmails).length === 0
    ) {
        errors.push("At least one recipient email is required.");
    }
    if (
        deliveryMode === "scheduled" &&
        (!body.scheduledDate || !body.scheduledTime)
    ) {
        errors.push("Scheduled date and time are required.");
    }

    if (errors.length) {
        return sendError(request, reply, {
            data: { errors },
            messageKey: "validationError",
            statusCode: 400,
        });
    }

    try {
        const result = await adminService.createEmailNotification(pg, {
            action,
            body: messageBody,
            createdByUserId: getAdminAccess(request).userId,
            deliveryMode,
            mode,
            name,
            recipientEmail: isNonEmptyString(body.recipientEmail)
                ? normalizeEmail(body.recipientEmail)
                : undefined,
            recipientEmails: normalizeRecipientEmails(body.recipientEmails),
            replyToEmail,
            safeguards: body.safeguards,
            scheduledDate: body.scheduledDate,
            scheduledTime: body.scheduledTime,
            senderName,
            subject,
        });

        return sendSuccess(request, reply, {
            data: result,
            message:
                action === "send"
                    ? "Email notification send request accepted."
                    : "Email notification draft saved.",
            statusCode: 201,
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : "Unable to save email notification.",
            statusCode: getErrorStatusCode(error) ?? 500,
        });
    }
}

async function getEmailNotificationAnalytics(
    request: FastifyRequest<{ Params: EmailNotificationParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    try {
        const result = await adminService.getEmailNotificationAnalytics(
            pg,
            parseNotificationId(request.params.notificationId),
        );

        if (!result) {
            return sendError(request, reply, {
                message: "Email notification was not found.",
                statusCode: 404,
            });
        }

        return sendSuccess(request, reply, {
            data: result,
            message: "Email notification analytics fetched successfully.",
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : "Unable to fetch email notification analytics.",
            statusCode: getErrorStatusCode(error) ?? 500,
        });
    }
}

async function getEmailNotification(
    request: FastifyRequest<{ Params: EmailNotificationParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    try {
        const result = await adminService.getEmailNotification(
            pg,
            parseNotificationId(request.params.notificationId),
        );

        if (!result) {
            return sendError(request, reply, {
                message: "Email notification was not found.",
                statusCode: 404,
            });
        }

        return sendSuccess(request, reply, {
            data: result,
            message: "Email notification fetched successfully.",
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : "Unable to fetch email notification.",
            statusCode: getErrorStatusCode(error) ?? 500,
        });
    }
}

async function updateEmailNotification(
    request: FastifyRequest<{
        Body?: CreateEmailNotificationBody;
        Params: EmailNotificationParams;
    }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const body = request.body ?? {};

    try {
        const result = await adminService.updateEmailNotification(pg, {
            action: body.action === "send" ? "send" : "draft",
            body: isNonEmptyString(body.body) ? body.body.trim() : undefined,
            createdByUserId: getAdminAccess(request).userId,
            deliveryMode:
                body.deliveryMode === "scheduled" ? "scheduled" : undefined,
            mode:
                body.mode === "bulk" || body.mode === "individual"
                    ? body.mode
                    : undefined,
            notificationId: parseNotificationId(request.params.notificationId),
            name: isNonEmptyString(body.name) ? body.name.trim() : undefined,
            recipientEmail: isNonEmptyString(body.recipientEmail)
                ? normalizeEmail(body.recipientEmail)
                : undefined,
            recipientEmails: body.recipientEmails
                ? normalizeRecipientEmails(body.recipientEmails)
                : undefined,
            replyToEmail: isNonEmptyString(body.replyToEmail)
                ? normalizeEmail(body.replyToEmail)
                : undefined,
            safeguards: body.safeguards,
            scheduledDate: body.scheduledDate,
            scheduledTime: body.scheduledTime,
            senderName: isNonEmptyString(body.senderName)
                ? body.senderName.trim()
                : undefined,
            subject: isNonEmptyString(body.subject)
                ? body.subject.trim()
                : undefined,
        });

        return sendSuccess(request, reply, {
            data: result,
            message:
                body.action === "send"
                    ? "Email notification submitted successfully."
                    : "Email notification draft updated.",
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : "Unable to update email notification.",
            statusCode: getErrorStatusCode(error) ?? 500,
        });
    }
}

async function getEmailNotificationRecipients(
    request: FastifyRequest<{
        Params: EmailNotificationParams;
        Querystring: EmailNotificationsQuery;
    }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    const page = parsePositiveInteger(request.query.page) ?? 1;
    const pageSize = Math.min(
        parsePositiveInteger(request.query.pageSize) ?? 10,
        100,
    );

    try {
        const result = await adminService.getEmailNotificationRecipients(pg, {
            notificationId: parseNotificationId(request.params.notificationId),
            page,
            pageSize,
            sortBy: normalizeRecipientSortBy(request.query.sortBy),
            sortDirection: normalizeSortDirection(request.query.sortDirection),
        });

        return sendSuccess(request, reply, {
            data: result,
            message: "Email notification recipients fetched successfully.",
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : "Unable to fetch email notification recipients.",
            statusCode: getErrorStatusCode(error) ?? 500,
        });
    }
}

async function deleteEmailNotification(
    request: FastifyRequest<{ Params: EmailNotificationParams }>,
    reply: FastifyReply,
) {
    const pg = requireDatabase(request, reply);
    if (!pg) return reply;

    try {
        const result = await adminService.deleteEmailNotification(
            pg,
            parseNotificationId(request.params.notificationId),
        );

        return sendSuccess(request, reply, {
            data: result,
            message: "Email notification draft deleted successfully.",
        });
    } catch (error) {
        request.server.log.error(error);

        return sendError(request, reply, {
            message:
                error instanceof Error
                    ? error.message
                    : "Unable to delete email notification.",
            statusCode: getErrorStatusCode(error) ?? 500,
        });
    }
}

export const adminController = {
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
    downloadApplicationDocument,
    downloadApplicationPdf,
    downloadScoringCardPdf,
    getApplication,
    getApplications,
    getDashboardChallengeCategoryCounts,
    getDashboardCounts,
    getDashboardDistrictCounts,
    getDashboardJuryCategoryEvaluation,
    getDashboardOrganisationTypeCounts,
    getEmailNotificationAnalytics,
    getEmailNotification,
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
    updateApplication,
    updateEmailNotification,
    updateUser,
    verifyLoginCode,
};
