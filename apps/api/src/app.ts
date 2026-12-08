import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import postgres from "@fastify/postgres";
import Fastify from "fastify";
import type { PoolConfig } from "pg";
import { types as pgTypes } from "pg";
import { adminRoutes } from "./modules/admin/index.js";
import { adminService } from "./modules/admin/admin.service.js";
import { sendError, sendSuccess } from "./modules/common/api-response.js";
import { commonRoutes } from "./modules/common/index.js";
import { participantRoutes } from "./modules/participants/index.js";
import { participantService } from "./modules/participants/participant.service.js";
import { registrationService } from "./modules/registrations/registration.service.js";
import { registrationRoutes } from "./modules/registrations/index.js";
import { analyticsRoutes } from "./modules/analytics/index.js";
import { juryRoutes } from "./modules/jury/index.js";
import { conclaveRoutes } from "./modules/conclave/index.js";
import { autoSubmitExpiredEvaluations } from "./modules/jury/jury.evaluation.js";
import { auditService } from "./modules/audit/index.js";

// node-postgres returns NUMERIC columns (e.g. jury evaluation scores) as
// strings by default, to avoid silent precision loss on very large values.
// Every numeric column in this schema fits safely in a JS number, so parse
// them as numbers instead of leaving callers to remember to do it per query.
pgTypes.setTypeParser(1700, (value: string) => Number(value));

function envFlag(name: string, defaultValue = false) {
    const value = process.env[name];
    if (value === undefined) return defaultValue;

    return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

function isLocalDatabaseHost(host?: string) {
    return !host || ["localhost", "127.0.0.1", "::1"].includes(host);
}

function getCorsOrigins() {
    const configuredOrigins = process.env.CORS_ORIGINS;
    if (configuredOrigins) {
        return configuredOrigins
            .split(",")
            .map((origin) => origin.trim())
            .filter(Boolean);
    }

    return [
        "http://localhost:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3000",
        "http://127.0.0.1:3001",
    ];
}

function getAllowedHosts() {
    const configuredOrigins = process.env.CORS_ORIGINS;
    const origins = configuredOrigins
        ? configuredOrigins.split(",").map((origin) => origin.trim())
        : [];

    if (process.env.APP_URL) origins.push(process.env.APP_URL);
    if (process.env.API_BASE_URL) origins.push(process.env.API_BASE_URL);
    if (process.env.API_URL) origins.push(process.env.API_URL);

    const hosts = origins
        .filter(Boolean)
        .map((origin) => {
            try {
                return new URL(origin).host;
            } catch {
                return null;
            }
        })
        .filter((host): host is string => Boolean(host));

    // Always allow the API's own listening port, regardless of what was
    // configured above, so the server keeps accepting requests to itself.
    const port = process.env.PORT ?? "4000";
    hosts.push(`localhost:${port}`, `127.0.0.1:${port}`);

    if (hosts.length === 0) {
        hosts.push(
            "localhost:3000",
            "localhost:3001",
            "127.0.0.1:3000",
            "127.0.0.1:3001",
        );
    }

    return [...new Set(hosts)];
}

function getPostgresConfig(): PoolConfig | null {
    if (process.env.DATABASE_URL) {
        return {
            connectionString: process.env.DATABASE_URL,
            ssl: envFlag("DB_SSL", false)
                ? {
                      rejectUnauthorized: false,
                  }
                : undefined,
        };
    }

    const host = process.env.DB_HOST;
    const database = process.env.DB_NAME;
    const user = process.env.DB_USER;
    const password = process.env.DB_PASSWORD;

    if (!host || !database || !user || !password) return null;

    return {
        database,
        host,
        password,
        port: Number(process.env.DB_PORT ?? 5432),
        ssl: envFlag("DB_SSL", !isLocalDatabaseHost(host))
            ? {
                  rejectUnauthorized: false,
              }
            : undefined,
        user,
    };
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

    return 500;
}

export function buildApp() {
    const app = Fastify({ logger: true });
    const postgresConfig = getPostgresConfig();
    const corsOrigins = getCorsOrigins();
    const allowedHosts = getAllowedHosts();

    app.register(helmet, {
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'none'"],
                frameAncestors: ["'none'"],
            },
        },
        crossOriginResourcePolicy: { policy: "same-site" },
    });

    app.addHook("onRequest", (request, reply, done) => {
        if (request.url === "/health") {
            done();
            return;
        }

        const host = request.headers.host;
        if (!host || !allowedHosts.includes(host.toLowerCase())) {
            reply.code(400).send({
                statusCode: 400,
                error: true,
                message: "Invalid Host header",
                data: {},
            });
            return;
        }

        done();
    });

    app.register(cors, {
        allowedHeaders: ["Authorization", "Content-Type"],
        credentials: true,
        methods: ["DELETE", "GET", "OPTIONS", "PATCH", "POST", "PUT"],
        origin: (origin, callback) => {
            if (!origin || corsOrigins.includes(origin)) {
                callback(null, true);
                return;
            }

            callback(
                new Error(`Origin ${origin} is not allowed by CORS`),
                false,
            );
        },
    });
    app.register(multipart, {
        limits: {
            fileSize:
                Number(process.env.SUPPORTING_DOCUMENT_MAX_SIZE_MB ?? 5) *
                1024 *
                1024,
            files: Number(process.env.SUPPORTING_DOCUMENT_MAX_FILES ?? 3),
        },
    });
    if (postgresConfig) {
        app.register(postgres, postgresConfig);
        app.after(() => {
            const setupSchema = async () => {
                const schemaClient = await app.pg.connect();

                try {
                    await schemaClient.query(
                        "SELECT pg_advisory_lock(hashtext($1))",
                        ["sfic_api_schema_setup"],
                    );
                    await registrationService.ensureVerificationAttemptTable(
                        schemaClient,
                    );
                    await participantService.ensureParticipantLoginTables(
                        schemaClient,
                    );
                    await adminService.ensureAdminLoginTables(schemaClient);
                    await adminService.ensureAdminEmailNotificationTables(
                        schemaClient,
                    );
                } finally {
                    await schemaClient
                        .query("SELECT pg_advisory_unlock(hashtext($1))", [
                            "sfic_api_schema_setup",
                        ])
                        .catch((error) => app.log.error(error));
                    schemaClient.release();
                }
            };

            setupSchema().catch((error) => app.log.error(error));

            const cleanupIntervalMs = Number(
                process.env.EMAIL_VERIFICATION_CLEANUP_INTERVAL_MS ?? 60_000,
            );
            const cleanupTimer = setInterval(() => {
                registrationService
                    .cleanupExpiredVerificationDrafts(app.pg)
                    .catch((error) => app.log.error(error));
            }, cleanupIntervalMs);

            cleanupTimer.unref();
            app.addHook("onClose", async () => clearInterval(cleanupTimer));

            // Submit jury evaluations automatically once their deadline passes.
            const evaluationTimer = setInterval(() => {
                autoSubmitExpiredEvaluations(app.pg).catch((error) =>
                    app.log.error(error),
                );
            }, 60_000);

            evaluationTimer.unref();
            app.addHook("onClose", async () => clearInterval(evaluationTimer));
        });

        // Audit trail: a baseline, best-effort log entry for every mutating
        // request, for any actor type, that an explicit richer log call
        // elsewhere hasn't already claimed. Runs onResponse (after the
        // response is sent) so it can never delay or alter what the caller
        // receives, and only logs successful requests.
        app.addHook("onResponse", async (request, reply) => {
            if (!app.hasDecorator("pg")) return;
            if (reply.statusCode >= 400) return;
            if (auditService.isAuditClaimed(request)) return;
            if (!auditService.shouldAuditGenerically(request)) return;

            const actor = auditService.resolveGenericActor(request);
            const routePath = new URL(request.url, "http://localhost").pathname;
            await auditService.recordAuditEntry(app.pg, {
                ...actor,
                category: "other",
                action: `record.${auditService.genericCrudAction(request.method)}`,
                httpMethod: request.method,
                routePath,
                statusCode: reply.statusCode,
            });
        });
    }

    app.setErrorHandler((error, request, reply) => {
        app.log.error(error);

        const statusCode = getErrorStatusCode(error);
        return sendError(request, reply, {
            messageKey:
                statusCode >= 500 ? "internalServerError" : "badRequest",
            statusCode,
        });
    });

    app.get("/health", async (request, reply) => {
        if (!app.hasDecorator("pg")) {
            return sendError(request, reply, {
                data: {
                    database: "not_configured",
                },
                messageKey: "databaseNotConfigured",
                statusCode: 503,
            });
        }

        try {
            await app.pg.query("select 1");
            return sendSuccess(request, reply, {
                data: {
                    database: "connected",
                },
                messageKey: "healthOk",
            });
        } catch (error) {
            app.log.error(error);
            return sendError(request, reply, {
                data: {
                    database: "unavailable",
                },
                messageKey: "healthUnavailable",
                statusCode: 503,
            });
        }
    });

    app.get("/api/v1/challenges", async (request, reply) =>
        sendSuccess(request, reply, {
            data: [],
            messageKey: "challengesFetched",
        }),
    );
    app.register(analyticsRoutes, { prefix: "/api/v1/analytics" });
    app.register(commonRoutes, { prefix: "/api/v1/common" });
    app.register(adminRoutes, { prefix: "/api/v1/admin" });
    app.register(participantRoutes, { prefix: "/api/v1/participants" });
    app.register(juryRoutes, { prefix: "/api/v1/jury" });
    app.register(conclaveRoutes, { prefix: "/api/v1/conclave" });
    app.register(registrationRoutes, { prefix: "/api/v1/registrations" });

    app.setNotFoundHandler((request, reply) =>
        sendError(request, reply, {
            messageKey: "notFound",
            statusCode: 404,
        }),
    );

    return app;
}
