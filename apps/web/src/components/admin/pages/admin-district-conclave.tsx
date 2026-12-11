"use client";

import { Pencil } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { AdminShell } from "@/components/admin/common/admin-shell";
import { AUTH_STORAGE_KEY } from "@/components/auth";
import { apiClient } from "@/lib/api-client";
import { endpoints } from "@/lib/endpoints";

type State = { id: number; name: { en: string } };
type District = { id: number; name: { en: string }; stateId: number };
type StoredAdmin = {
    actor?: string;
    admin?: {
        districtId?: number | null;
        role?: string;
        stateId?: number | null;
    };
};
type ConclaveConfiguration = {
    conclaveDate: string;
    capacity: string;
    venue: string;
    reportingTime: string;
    contactPerson: string;
    contactNumber: string;
    juryEvaluationDeadline: string;
    additionalInstructions: string;
};
type SavedConclaveConfiguration = Omit<ConclaveConfiguration, "capacity"> & {
    capacity: number;
};
type ConclaveEvaluationCounts = {
    total: number;
    evaluated: number;
    onEvaluation: number;
};
type ConclaveThemeStats = ConclaveEvaluationCounts & {
    label: string;
    pending: number;
};
type ConclaveJuryStats = {
    id: number;
    name: string;
    location: string;
    total: number;
    evaluated: number;
    onEvaluation: number;
};
type ConclaveDashboardData = {
    locationId: string;
    totalApplications: number;
    eligibleForShortlisting: number | null;
    assignedJuries: number;
    evaluations: ConclaveEvaluationCounts;
    evaluationsComplete: boolean;
    shortlistedCount: number;
    sourceRound?: "screening" | "district";
    blockReason?: string | null;
    themes: ConclaveThemeStats[];
    juries: ConclaveJuryStats[];
    juniorApplications: number;
    openApplications: number;
};

const emptyConfiguration: ConclaveConfiguration = {
    conclaveDate: "",
    capacity: "",
    venue: "",
    reportingTime: "",
    contactPerson: "",
    contactNumber: "",
    juryEvaluationDeadline: "",
    additionalInstructions: "",
};
const fieldClassName =
    "h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-700 outline-none focus:border-blue-600 disabled:bg-slate-100";

const stateLockedRoles = new Set([
    "ADMIN_STATE",
    "STATE_ADMIN",
    "ADMIN_DISTRICT",
    "DISTRICT_ADMIN",
]);
const districtLockedRoles = new Set(["ADMIN_DISTRICT", "DISTRICT_ADMIN"]);
const allowedRoles = new Set([
    "SUPERADMIN",
    "ADMIN_REGION",
    "REGION_ADMIN",
    ...stateLockedRoles,
]);
const regionStates = new Set(["west bengal", "bihar", "jharkhand"]);

function normalizedRole(role?: string) {
    return (
        role
            ?.trim()
            .toUpperCase()
            .replace(/[\s-]+/g, "_") ?? ""
    );
}

function validDate(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(year, month - 1, day);
    return (
        date.getFullYear() === year &&
        date.getMonth() === month - 1 &&
        date.getDate() === day
    );
}

function formatConclaveDate(value: string) {
    if (!validDate(value)) return value;
    const [year, month, day] = value.split("-");
    const months = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun",
        "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    return `${day} ${months[Number(month) - 1]} ${year}`;
}

function formatConclaveTime(value: string) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return value;
    const [hour, minute] = value.split(":").map(Number);
    const displayHour = hour % 12 || 12;
    return `${displayHour}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

function daysBeforeDate(value: string, days: number) {
    if (!validDate(value)) return "";
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    date.setUTCDate(date.getUTCDate() - days);
    return date.toISOString().slice(0, 10);
}

function validConfiguration(configuration: ConclaveConfiguration) {
    const contact = configuration.contactNumber.trim();
    const deadline = configuration.juryEvaluationDeadline;
    const deadlineDate = deadline.slice(0, 10);
    const latestDeadlineDate = daysBeforeDate(configuration.conclaveDate, 3);

    return (
        validDate(configuration.conclaveDate) &&
        /^[1-9]\d*$/.test(configuration.capacity) &&
        Number.isSafeInteger(Number(configuration.capacity)) &&
        configuration.venue.trim().length > 0 &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(configuration.reportingTime) &&
        configuration.contactPerson.trim().length > 0 &&
        /^\d{10}$/.test(contact) &&
        /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(deadline) &&
        validDate(deadlineDate) &&
        deadlineDate <= latestDeadlineDate
    );
}

export function AdminDistrictConclavePage({
    mode,
    initialStateId = "",
    initialDistrictId = "",
    scope = "district",
}: Readonly<{
    mode: "overview" | "configuration";
    initialStateId?: string;
    initialDistrictId?: string;
    scope?: "district" | "state";
}>) {
    const router = useRouter();
    const stateMode = scope === "state";
    const basePath = stateMode ? "/admin/state-conclave" : "/admin/district-conclave";
    const scopeLabel = stateMode ? "State" : "District";
    const [states, setStates] = useState<State[]>([]);
    const [districts, setDistricts] = useState<District[]>([]);
    const [role, setRole] = useState("");
    const [assignedDistrictId, setAssignedDistrictId] = useState<number | null>(
        null,
    );
    const [stateId, setStateId] = useState(initialStateId);
    const [districtId, setDistrictId] = useState(initialDistrictId);
    const [statesLoading, setStatesLoading] = useState(true);
    const [districtsLoading, setDistrictsLoading] = useState(false);
    const [error, setError] = useState("");
    const [configuration, setConfiguration] =
        useState<ConclaveConfiguration>(emptyConfiguration);
    const [configurationDistrictId, setConfigurationDistrictId] = useState("");
    const [configurationError, setConfigurationError] = useState("");
    const [configurationLoading, setConfigurationLoading] = useState(false);
    const [configurationSaving, setConfigurationSaving] = useState(false);
    const [dashboardData, setDashboardData] =
        useState<ConclaveDashboardData | null>(null);
    const [dashboardLoading, setDashboardLoading] = useState(false);
    const [dashboardError, setDashboardError] = useState("");
    const [testInvitationMode, setTestInvitationMode] = useState(false);

    useEffect(() => {
        if (mode !== "overview") return;
        let mounted = true;
        void apiClient.get<Array<{ key: string; value: string }>>(endpoints.common.appSettings)
            .then((settings) => {
                if (!mounted) return;
                const setting = settings.find((item) => item.key === "SEND_INVITATION_CONCLAVE_EMAIL");
                setTestInvitationMode(setting?.value.trim().toLowerCase() === "false");
            })
            .catch(() => {
                if (mounted) setTestInvitationMode(false);
            });
        return () => { mounted = false; };
    }, [mode]);

    useEffect(() => {
        let mounted = true;
        let session: StoredAdmin;
        try {
            session = JSON.parse(
                localStorage.getItem(AUTH_STORAGE_KEY) ?? "{}",
            ) as StoredAdmin;
        } catch {
            session = {};
        }
        if (session.actor !== "admin") return;

        const nextRole = normalizedRole(session.admin?.role);
        if (!allowedRoles.has(nextRole) || (stateMode && districtLockedRoles.has(nextRole))) {
            router.replace("/admin/dashboard");
            return;
        }
        setRole(nextRole);
        setAssignedDistrictId(session.admin?.districtId ?? null);
        if (stateLockedRoles.has(nextRole)) {
            setStateId(String(session.admin?.stateId ?? ""));
        }
        if (districtLockedRoles.has(nextRole)) {
            setDistrictId(String(session.admin?.districtId ?? ""));
        }

        void apiClient.get<{ states: Array<{ id: number; name: string }> }>(stateMode
            ? endpoints.conclave.eligibleStates
            : endpoints.conclave.eligibleDistrictStates)
            .then((result) => result.states.map((state) => ({ id: state.id, name: { en: state.name } })))
            .then((items) => {
                if (!mounted) return;
                const availableStates = items.filter((state) => {
                    if (
                        nextRole === "ADMIN_REGION" ||
                        nextRole === "REGION_ADMIN"
                    ) {
                        return regionStates.has(
                            state.name.en.trim().toLowerCase(),
                        );
                    }
                    if (stateLockedRoles.has(nextRole)) {
                        return state.id === session.admin?.stateId;
                    }
                    return true;
                });
                setStates(availableStates);
                const requestedStateId = stateLockedRoles.has(nextRole)
                    ? String(session.admin?.stateId ?? "")
                    : initialStateId;
                if (requestedStateId && !availableStates.some((state) => String(state.id) === requestedStateId)) {
                    setStateId("");
                    setDistrictId("");
                }
            })
            .catch((cause) => {
                if (mounted)
                    setError(
                        cause instanceof Error
                            ? cause.message
                            : "States could not be loaded.",
                    );
            })
            .finally(() => {
                if (mounted) setStatesLoading(false);
            });

        return () => {
            mounted = false;
        };
    }, [initialStateId, router, stateMode]);

    useEffect(() => {
        if (stateMode) {
            setDistricts([]);
            setDistrictId("");
            return;
        }
        if (!stateId || (!statesLoading && !states.some((state) => String(state.id) === stateId))) {
            setDistricts([]);
            setDistrictId("");
            return;
        }
        if (statesLoading) {
            setDistricts([]);
            return;
        }
        let mounted = true;
        setDistrictsLoading(true);
        setDistricts([]);
        setError("");

        void apiClient
            .get<District[]>(endpoints.common.districts, { query: { stateId } })
            .then((items) => {
                if (!mounted) return;
                const availableDistricts = districtLockedRoles.has(role)
                    ? items.filter(
                          (district) => district.id === assignedDistrictId,
                      )
                    : items;
                setDistricts(availableDistricts);
                setDistrictId((current) =>
                    availableDistricts.some(
                        (district) => String(district.id) === current,
                    )
                        ? current
                        : districtLockedRoles.has(role) && availableDistricts[0]
                            ? String(availableDistricts[0].id)
                            : "",
                );
            })
            .catch((cause) => {
                if (mounted)
                    setError(
                        cause instanceof Error
                            ? cause.message
                            : "Districts could not be loaded.",
                    );
            })
            .finally(() => {
                if (mounted) setDistrictsLoading(false);
            });

        return () => {
            mounted = false;
        };
    }, [assignedDistrictId, role, stateId, stateMode, states, statesLoading]);

    useEffect(() => {
        if (mode !== "overview" || !role || statesLoading) return;
        if (!stateId || !states.some((state) => String(state.id) === stateId) ||
            (!stateMode && (districtsLoading || (districtId && !districts.some((district) => String(district.id) === districtId))))
        ) {
            setDashboardData(null);
            setDashboardLoading(!stateMode && districtsLoading);
            setDashboardError("");
            return;
        }

        let mounted = true;
        setDashboardLoading(true);
        setDashboardError("");

        const loadDashboard = async () => {
            const juryQuery = {
                districtId: stateMode ? undefined : districtId || undefined,
                page: 1,
                pageSize: 100,
                scope: stateMode ? "State" : undefined,
                stateId: stateId || undefined,
            };
            const [
                countsResult,
                districtsResult,
                eligibilityResult,
                juriesResult,
                themesResult,
                districtStatusResult,
                shortlistResult,
            ] = await Promise.allSettled([
                apiClient.get<{ cards: Array<{ key: string; count: number }> }>(
                    endpoints.admin.dashboardCounts,
                    {
                        query: {
                            districtId: stateMode ? undefined : districtId || undefined,
                            stateId: stateId || undefined,
                        },
                    },
                ),
                apiClient.get<{
                    rows: Array<{
                        count: number;
                        districtId: number;
                        evaluated: number;
                        onEvaluation: number;
                        stateId: number;
                    }>;
                }>(endpoints.admin.dashboardDistrictCounts, {
                    query: { stateId: stateId || undefined },
                }),
                apiClient.get<{ count: number }>(
                    endpoints.conclave.eligibleForShortlisting,
                    { query: {
                        level: stateMode ? "State" : "District",
                        stateId,
                        districtId: stateMode ? undefined : districtId || undefined,
                    } },
                ),
                apiClient.get<{
                    juries: Array<{
                        district: string | null;
                        evaluatedCount?: number;
                        id: number;
                        name: string;
                        onEvaluationCount?: number;
                        scope: string;
                        state: string;
                        totalCount?: number;
                    }>;
                    pagination: { total: number };
                }>(endpoints.jury.adminProfiles, { query: juryQuery }),
                apiClient.get<{
                    cards: Array<{ key: string; label: string; count: number }>;
                }>(endpoints.admin.dashboardChallengeCategoryCounts),
                stateMode && stateId
                    ? apiClient.get<{
                          completed: number;
                          onEvaluation: number;
                          ready: boolean;
                          total: number;
                          sourceRound?: "screening" | "district";
                          blockReason?: string | null;
                      }>(endpoints.conclave.stateEvaluationStatus(stateId))
                    : districtId
                    ? apiClient.get<{
                          completed: number;
                          onEvaluation: number;
                          ready: boolean;
                          total: number;
                      }>(endpoints.conclave.districtEvaluationStatus(districtId))
                    : Promise.resolve(null),
                stateMode && stateId
                    ? apiClient.get<{ applicationNumbers: string[]; confirmedAt: string } | null>(
                          endpoints.conclave.stateShortlist(stateId),
                      )
                    : districtId
                    ? apiClient.get<{ applicationNumbers: string[]; confirmedAt: string } | null>(
                          endpoints.conclave.districtShortlist(districtId),
                      )
                    : Promise.resolve(null),
            ]);

            if (!mounted) return;

            const districtRows =
                districtsResult.status === "fulfilled"
                    ? districtsResult.value.rows.filter(
                          (row) =>
                              stateMode || !districtId ||
                              row.districtId === Number(districtId),
                      )
                    : [];
            const countCards =
                countsResult.status === "fulfilled"
                    ? countsResult.value.cards
                    : [];
            const dashboardTotalApplications =
                districtRows.reduce((sum, row) => sum + row.count, 0) ||
                countCards.find((card) => card.key === "totalApplications")
                    ?.count ||
                0;
            const evaluated = districtRows.reduce(
                (sum, row) => sum + row.evaluated,
                0,
            );
            const onEvaluation = districtRows.reduce(
                (sum, row) => sum + row.onEvaluation,
                0,
            );
            const districtStatus = districtStatusResult.status === "fulfilled"
                ? districtStatusResult.value
                : null;
            const totalApplications = districtStatus?.total ?? dashboardTotalApplications;
            const shortlistedCount = shortlistResult.status === "fulfilled"
                ? Array.isArray(shortlistResult.value?.applicationNumbers)
                    ? shortlistResult.value.applicationNumbers.length
                    : 0
                : 0;
            const eligibleForShortlisting = eligibilityResult.status === "fulfilled"
                ? eligibilityResult.value.count
                : null;
            const juryRows =
                juriesResult.status === "fulfilled"
                    ? juriesResult.value.juries.filter((jury) => !stateMode || jury.scope === "State")
                    : [];
            const themeCards =
                themesResult.status === "fulfilled"
                    ? themesResult.value.cards
                    : [];
            const themeStateIds = stateId
                ? [Number(stateId)]
                : states.map((state) => state.id);
            const evaluationRequests = themeCards.flatMap((theme) =>
                themeStateIds.map((themeStateId) => {
                    const params = new URLSearchParams({
                        categoryKey: theme.key,
                        stateId: String(themeStateId),
                    });
                    if (!stateMode && districtId) params.set("districtId", districtId);
                    if (stateMode) params.set("level", "State");
                    return apiClient.get<{
                        categoryLabel: string;
                        counts: ConclaveEvaluationCounts;
                    }>(
                        `${endpoints.admin.dashboardJuryCategoryEvaluation}?${params.toString()}`,
                    );
                }),
            );
            const evaluationResults =
                await Promise.allSettled(evaluationRequests);
            const themeStats = new Map<string, ConclaveThemeStats>();
            evaluationResults.forEach((result) => {
                if (result.status !== "fulfilled") return;
                const current = themeStats.get(result.value.categoryLabel) ?? {
                    evaluated: 0,
                    label: result.value.categoryLabel,
                    onEvaluation: 0,
                    pending: 0,
                    total: 0,
                };
                current.total += result.value.counts.total;
                current.evaluated += result.value.counts.evaluated;
                current.onEvaluation += result.value.counts.onEvaluation;
                current.pending = Math.max(
                    current.total - current.evaluated - current.onEvaluation,
                    0,
                );
                themeStats.set(result.value.categoryLabel, current);
            });

            setDashboardData({
                locationId: stateMode ? stateId : districtId,
                assignedJuries:
                    juriesResult.status === "fulfilled"
                        ? juriesResult.value.pagination.total
                        : 0,
                eligibleForShortlisting,
                evaluationsComplete: districtStatus?.ready === true &&
                    districtStatus.completed === totalApplications,
                evaluations: {
                    evaluated: districtStatus?.completed ?? evaluated,
                    onEvaluation: districtStatus?.onEvaluation ?? onEvaluation,
                    total: districtStatus?.total ?? totalApplications,
                },
                themes: [...themeStats.values()],
                juries: juryRows.map((jury) => ({
                    evaluated: jury.evaluatedCount ?? 0,
                    id: jury.id,
                    location: jury.district
                        ? `${jury.district}, ${jury.state}`
                        : jury.state,
                    name: jury.name,
                    onEvaluation: jury.onEvaluationCount ?? 0,
                    total: jury.totalCount ?? 0,
                })),
                juniorApplications:
                    countCards.find((card) => card.key === "junior")?.count ??
                    0,
                openApplications:
                    countCards.find((card) => card.key === "open")?.count ?? 0,
                shortlistedCount,
                sourceRound: stateMode ? (districtStatus as { sourceRound?: "screening" | "district" } | null)?.sourceRound : undefined,
                blockReason: stateMode ? (districtStatus as { blockReason?: string | null } | null)?.blockReason : null,
                totalApplications,
            });
        };

        void loadDashboard()
            .catch((cause) => {
                if (mounted) {
                    setDashboardError(
                        cause instanceof Error
                            ? cause.message
                            : "Dashboard statistics could not be loaded.",
                    );
                }
            })
            .finally(() => {
                if (mounted) setDashboardLoading(false);
            });

        return () => {
            mounted = false;
        };
    }, [districtId, districts, districtsLoading, mode, role, stateId, stateMode, states, statesLoading]);

    useEffect(() => {
        setConfiguration({ ...emptyConfiguration });
        setConfigurationDistrictId("");
        setConfigurationError("");
        const selectedId = stateMode ? stateId : districtId;
        const locationExists = stateMode
            ? states.some((item) => String(item.id) === stateId)
            : districts.some((item) => String(item.id) === districtId);
        if (!selectedId || !locationExists) {
            setConfigurationLoading(false);
            return;
        }
        let mounted = true;
        setConfigurationLoading(true);
        void apiClient.get<SavedConclaveConfiguration | null>(stateMode
            ? endpoints.conclave.stateSettings(selectedId)
            : endpoints.conclave.districtSettings(selectedId))
            .then((saved) => {
                if (!mounted) return;
                setConfiguration(saved?.conclaveDate
                    ? { ...saved, capacity: String(saved.capacity) }
                    : { ...emptyConfiguration });
                setConfigurationDistrictId(selectedId);
            })
            .catch((cause) => {
                if (mounted) setConfigurationError(cause instanceof Error ? cause.message : "Conclave settings could not be loaded.");
            })
            .finally(() => {
                if (mounted) setConfigurationLoading(false);
            });
        return () => { mounted = false; };
    }, [districtId, districts, stateId, stateMode, states]);

    const stateLocked = stateLockedRoles.has(role);
    const districtLocked = districtLockedRoles.has(role);
    const selectedDistrict = districts.find(
        (district) => String(district.id) === districtId,
    );
    const selectedState = states.find((state) => String(state.id) === stateId);
    const selectedLocation = stateMode ? selectedState : selectedDistrict;
    const selectedId = stateMode ? stateId : districtId;
    const districtBlocked = stateMode && Boolean(dashboardData?.blockReason);
    const screeningReady = !districtBlocked && (testInvitationMode || Boolean(selectedLocation && dashboardData &&
        dashboardData.locationId === selectedId && dashboardData.evaluationsComplete &&
        configurationDistrictId === selectedId && validConfiguration(configuration)));
    const conclaveRoundVisible = !districtBlocked && (testInvitationMode ||
        (screeningReady && (dashboardData?.shortlistedCount ?? 0) > 0));
    const canConfigure =
        allowedRoles.has(role) &&
        (!stateMode || !districtLockedRoles.has(role)) &&
        Boolean(selectedLocation) &&
        configurationDistrictId === selectedId;
    const canSaveConfiguration =
        canConfigure && !configurationSaving && validConfiguration(configuration);
    const visibleConfiguration = canConfigure
        ? configuration
        : emptyConfiguration;
    const latestDeadlineDate = daysBeforeDate(configuration.conclaveDate, 3);
    const overviewDetails = [
        { label: "Conclave date", value: formatConclaveDate(visibleConfiguration.conclaveDate) },
        {
            label: "Jury Evaluation Deadline",
            value: visibleConfiguration.juryEvaluationDeadline
                ? `${formatConclaveDate(visibleConfiguration.juryEvaluationDeadline.slice(0, 10))} ${formatConclaveTime(visibleConfiguration.juryEvaluationDeadline.slice(11))}`
                : "",
        },
        { label: "Reporting Time", value: formatConclaveTime(visibleConfiguration.reportingTime) },
        {
            label: "Capacity",
            value: visibleConfiguration.capacity
                ? `${visibleConfiguration.capacity} applicants`
                : "",
        },
        { label: "Venue", value: visibleConfiguration.venue },
        { label: "Contact Person", value: visibleConfiguration.contactPerson },
        { label: "Contact Number", value: visibleConfiguration.contactNumber },
    ];
    const locationQuery = new URLSearchParams();
    if (states.some((state) => String(state.id) === stateId))
        locationQuery.set("stateId", stateId);
    if (!stateMode && selectedDistrict) locationQuery.set("districtId", districtId);
    const querySuffix = locationQuery.size
        ? `?${locationQuery.toString()}`
        : "";

    function updateConfiguration(
        key: keyof ConclaveConfiguration,
        value: string,
    ) {
        setConfiguration((current) => {
            if (key === "conclaveDate") {
                const defaultDeadlineDate = daysBeforeDate(value, 3);
                return {
                    ...current,
                    conclaveDate: value,
                    juryEvaluationDeadline: defaultDeadlineDate ? `${defaultDeadlineDate}T23:59` : "",
                };
            }
            return { ...current, [key]: value };
        });
        setConfigurationError("");
    }

    async function saveConfiguration(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!canSaveConfiguration) return;
        setConfigurationSaving(true);
        try {
            await apiClient.put<SavedConclaveConfiguration>(
                stateMode ? endpoints.conclave.stateSettings(selectedId) : endpoints.conclave.districtSettings(selectedId),
                {
                    ...configuration,
                    capacity: Number(configuration.capacity),
                    venue: configuration.venue.trim(),
                    contactPerson: configuration.contactPerson.trim(),
                    contactNumber: configuration.contactNumber.trim(),
                    additionalInstructions: configuration.additionalInstructions.trim(),
                },
            );
            router.push(`${basePath}${querySuffix}`);
        } catch (cause) {
            setConfigurationError(cause instanceof Error ? cause.message : "Conclave settings could not be saved.");
        } finally {
            setConfigurationSaving(false);
        }
    }

    return (
        <AdminShell
            eyebrow=""
            title={mode === "configuration" ? `${scopeLabel} Conclave Configuration` : `${scopeLabel} Conclave`}
        >
            {mode === "configuration" && (
                <Link
                    className="w-fit text-sm font-semibold text-blue-700 hover:underline"
                    href={`${basePath}${querySuffix}`}
                >
                    ← {scopeLabel} Conclave
                </Link>
            )}
            <div className={`grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 shadow-sm sm:p-5 ${stateMode ? "" : "sm:grid-cols-2"}`}>
                <label className="grid gap-1.5 text-xs font-bold uppercase text-slate-500">
                    State
                    <select
                        className="h-11 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold normal-case text-slate-700 outline-none focus:border-blue-600 disabled:cursor-not-allowed disabled:bg-slate-100"
                        disabled={statesLoading || stateLocked || configurationSaving}
                        onChange={(event) => {
                            setStateId(event.target.value);
                            setDistrictId("");
                            setDistricts([]);
                            setDashboardData(null);
                        }}
                        value={stateId}
                    >
                        {!stateLocked && <option value="">{stateMode ? "Select state" : "All states"}</option>}
                        {states.map((state) => (
                            <option key={state.id} value={state.id}>
                                {state.name.en}
                            </option>
                        ))}
                    </select>
                </label>
                {!stateMode && <label className="grid gap-1.5 text-xs font-bold uppercase text-slate-500">
                    District
                    <select
                        className="h-11 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold normal-case text-slate-700 outline-none focus:border-blue-600 disabled:cursor-not-allowed disabled:bg-slate-100"
                        disabled={
                            statesLoading ||
                            districtsLoading ||
                            districtLocked ||
                            configurationSaving ||
                            !states.some(
                                (state) => String(state.id) === stateId,
                            )
                        }
                        onChange={(event) => {
                            setDistrictId(event.target.value);
                            setDashboardData(null);
                        }}
                        value={districtId}
                    >
                        {!districtLocked && (
                            <option value="">All districts</option>
                        )}
                        {districts.map((district) => (
                            <option key={district.id} value={district.id}>
                                {district.name.en}
                            </option>
                        ))}
                    </select>
                </label>}
                {error && (
                    <p
                        className="text-sm font-medium normal-case text-red-700 sm:col-span-2"
                        role="alert"
                    >
                        {error}
                    </p>
                )}
            </div>

            {stateMode && selectedLocation && dashboardData?.locationId === selectedId && dashboardData.blockReason && (
                <p className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm font-semibold text-amber-900" role="alert">
                    {dashboardData.blockReason}
                </p>
            )}

            {mode === "overview" ? (
                <>
                    <section className="rounded-lg border border-slate-200 bg-white shadow-sm">
                        <div className="flex items-center justify-between gap-4 border-b border-slate-200 p-5">
                            <div>
                                <h2 className="text-lg font-bold text-slate-900">
                                    {scopeLabel} Conclave
                                </h2>
                                {selectedLocation && (
                                    <p className="mt-1 text-sm text-slate-600">
                                        {selectedLocation.name.en}
                                    </p>
                                )}
                            </div>
                            <Link
                                aria-label={`Edit ${scopeLabel} Conclave configuration`}
                                className="grid size-10 shrink-0 place-items-center rounded-lg border border-slate-200 text-blue-700 hover:bg-blue-50"
                                href={`${basePath}/configuration${querySuffix}`}
                                title={`Edit ${scopeLabel} Conclave configuration`}
                            >
                                <Pencil size={18} />
                            </Link>
                        </div>
                        {selectedLocation ? (
                            <dl className="grid gap-x-6 gap-y-5 p-5 sm:grid-cols-2 lg:grid-cols-4">
                                {overviewDetails.map(({ label, value }) => (
                                    <div
                                        className={
                                            label === "Venue"
                                                ? "sm:col-span-2 lg:col-span-2"
                                                : ""
                                        }
                                        key={label}
                                    >
                                        <dt className="text-xs font-bold uppercase tracking-wide text-slate-500">
                                            {label}
                                        </dt>
                                        <dd className="mt-2 text-sm font-semibold text-slate-900">
                                            {value || "Not set"}
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                        ) : (
                            <p className="p-5 text-sm text-slate-600">
                                {stateMode ? "Select a State" : "Select a State and District"} to view Conclave details.
                            </p>
                        )}
                    </section>
                    <section className="grid gap-5">
                        <div className="flex flex-wrap items-center justify-between gap-4">
                            <div>
                                <h2 className="text-lg font-bold text-slate-900">
                                    {scopeLabel} Conclave Dashboard
                                </h2>
                                <p className="mt-1 text-sm text-slate-600">
                                    Statistics update for the selected {stateMode ? "State" : "State and District"}.
                                </p>
                            </div>
                            <div className="flex flex-wrap gap-3">
                                {screeningReady ? (
                                    <Link
                                        className="shrink-0 rounded-lg border border-blue-600 px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                                        href={`${basePath}/rank-cards${querySuffix}`}
                                    >
                                        {stateMode && dashboardData?.sourceRound === "district" ? "District qualifiers" : "Screening Round"}
                                    </Link>
                                ) : (
                                    <button
                                        className="shrink-0 cursor-not-allowed rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-400"
                                        disabled
                                        title="Complete the Conclave configuration and all evaluations to open Screening Round."
                                        type="button"
                                    >
                                        {stateMode && dashboardData?.sourceRound === "district" ? "District qualifiers" : "Screening Round"}
                                    </button>
                                )}
                                {conclaveRoundVisible && (
                                    <Link
                                        className="shrink-0 rounded-lg border border-blue-600 px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                                        href={`${basePath}/result${querySuffix}`}
                                    >
                                        {scopeLabel} Conclave Round
                                    </Link>
                                )}
                            </div>
                        </div>
                        {dashboardLoading ? (
                            <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-sm">
                                Loading dashboard statistics...
                            </div>
                        ) : dashboardError ? (
                            <p
                                className="rounded-lg border border-red-100 bg-red-50 p-5 text-sm font-medium text-red-700"
                                role="alert"
                            >
                                {dashboardError}
                            </p>
                        ) : dashboardData ? (
                            <>
                                <div className="grid gap-4 sm:grid-cols-3">
                                    {[
                                        [
                                            stateMode && dashboardData.sourceRound === "district" ? "District qualifiers" : "Total applications",
                                            dashboardData.totalApplications,
                                        ],
                                        [
                                            "Eligible for shortlisting",
                                            dashboardData.eligibleForShortlisting,
                                        ],
                                        [
                                            stateMode && dashboardData.sourceRound === "district" ? "Ranked qualifiers" : "Total assigned juries",
                                            stateMode && dashboardData.sourceRound === "district" ? dashboardData.evaluations.evaluated : dashboardData.assignedJuries,
                                        ],
                                    ].map(([label, value]) => (
                                        <div
                                            className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm"
                                            key={label as string}
                                        >
                                            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                                                {label as string}
                                            </p>
                                            <p className="mt-3 text-3xl font-black text-slate-900">
                                                {value ?? "Unavailable"}
                                            </p>
                                        </div>
                                    ))}
                                </div>

                                <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
                                    <h3 className="text-base font-bold text-slate-900">
                                        {stateMode && dashboardData.sourceRound === "district" ? "District qualifier status" : "Evaluation status"}
                                    </h3>
                                    <div className="mt-4 grid gap-4 sm:grid-cols-3">
                                        {[
                                            [
                                                stateMode && dashboardData.sourceRound === "district" ? "Ranked qualifiers" : "Completed evaluations",
                                                dashboardData.evaluations
                                                    .evaluated,
                                            ],
                                            [
                                                stateMode && dashboardData.sourceRound === "district" ? "Unranked qualifiers" : "Pending evaluations",
                                                Math.max(
                                                    dashboardData.evaluations
                                                        .total -
                                                        dashboardData
                                                            .evaluations
                                                            .evaluated -
                                                        dashboardData
                                                            .evaluations
                                                            .onEvaluation,
                                                    0,
                                                ),
                                            ],
                                            [
                                                stateMode && dashboardData.sourceRound === "district" ? "In progress" : "On evaluation",
                                                dashboardData.evaluations
                                                    .onEvaluation,
                                            ],
                                        ].map(([label, value]) => (
                                            <div
                                                className="rounded-lg bg-slate-50 p-4"
                                                key={label as string}
                                            >
                                                <p className="text-sm font-semibold text-slate-600">
                                                    {label as string}
                                                </p>
                                                <p className="mt-2 text-2xl font-black text-slate-900">
                                                    {value as number}
                                                </p>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
                                    <h3 className="text-base font-bold text-slate-900">
                                        Category-wise statistics
                                    </h3>
                                    <div className="mt-4 grid gap-4 sm:grid-cols-2">
                                        {[
                                            [
                                                "Junior",
                                                dashboardData.juniorApplications,
                                            ],
                                            [
                                                "Open",
                                                dashboardData.openApplications,
                                            ],
                                        ].map(([label, value]) => (
                                            <div
                                                className="rounded-lg bg-slate-50 p-4"
                                                key={label as string}
                                            >
                                                <p className="text-sm font-semibold text-slate-600">
                                                    {label as string}
                                                </p>
                                                <p className="mt-2 text-2xl font-black text-slate-900">
                                                    {value as number}
                                                </p>
                                                <p className="mt-1 text-xs text-slate-500">
                                                    Final submitted applications
                                                    in this category
                                                </p>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                <div className="grid gap-5 xl:grid-cols-2">
                                    <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
                                        <h3 className="text-base font-bold text-slate-900">
                                            {stateMode && dashboardData.sourceRound === "district" ? "Screening Round theme statistics" : "Challenge theme-wise evaluation statistics"}
                                        </h3>
                                        <div className="mt-4 overflow-x-auto">
                                            <table className="w-full min-w-[34rem] text-left text-sm">
                                                <thead className="border-b border-slate-200 text-xs font-bold uppercase text-slate-500">
                                                    <tr>
                                                        <th className="px-2 py-3">
                                                            Theme
                                                        </th>
                                                        <th className="px-2 py-3 text-center">
                                                            Total
                                                        </th>
                                                        <th className="px-2 py-3 text-center">
                                                            Completed
                                                        </th>
                                                        <th className="px-2 py-3 text-center">
                                                            Pending
                                                        </th>
                                                        <th className="px-2 py-3 text-center">
                                                            On evaluation
                                                        </th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-slate-100">
                                                    {dashboardData.themes.map(
                                                        (theme) => (
                                                            <tr
                                                                key={
                                                                    theme.label
                                                                }
                                                            >
                                                                <td className="px-2 py-3 font-semibold text-slate-700">
                                                                    {
                                                                        theme.label
                                                                    }
                                                                </td>
                                                                <td className="px-2 py-3 text-center">
                                                                    {
                                                                        theme.total
                                                                    }
                                                                </td>
                                                                <td className="px-2 py-3 text-center">
                                                                    {
                                                                        theme.evaluated
                                                                    }
                                                                </td>
                                                                <td className="px-2 py-3 text-center">
                                                                    {
                                                                        theme.pending
                                                                    }
                                                                </td>
                                                                <td className="px-2 py-3 text-center">
                                                                    {
                                                                        theme.onEvaluation
                                                                    }
                                                                </td>
                                                            </tr>
                                                        ),
                                                    )}
                                                    {dashboardData.themes
                                                        .length === 0 && (
                                                        <tr>
                                                            <td
                                                                className="px-2 py-4 text-slate-500"
                                                                colSpan={5}
                                                            >
                                                                No theme
                                                                evaluation data
                                                                is available.
                                                            </td>
                                                        </tr>
                                                    )}
                                                </tbody>
                                            </table>
                                        </div>
                                    </div>

                                    <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
                                        <h3 className="text-base font-bold text-slate-900">
                                            {stateMode && dashboardData.sourceRound === "district" ? "Screening Round jury statistics" : "Jury-wise evaluation statistics"}
                                        </h3>
                                        <div className="mt-4 overflow-x-auto">
                                            <table className="w-full min-w-[28rem] text-left text-sm">
                                                <thead className="border-b border-slate-200 text-xs font-bold uppercase text-slate-500">
                                                    <tr>
                                                        <th className="px-2 py-3">
                                                            Jury
                                                        </th>
                                                        <th className="px-2 py-3 text-center">
                                                            Assigned
                                                        </th>
                                                        <th className="px-2 py-3 text-center">
                                                            Completed
                                                        </th>
                                                        <th className="px-2 py-3 text-center">
                                                            On evaluation
                                                        </th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-slate-100">
                                                    {dashboardData.juries.map(
                                                        (jury) => (
                                                            <tr key={jury.id}>
                                                                <td className="px-2 py-3">
                                                                    <p className="font-semibold text-slate-700">
                                                                        {
                                                                            jury.name
                                                                        }
                                                                    </p>
                                                                    <p className="text-xs text-slate-500">
                                                                        {
                                                                            jury.location
                                                                        }
                                                                    </p>
                                                                </td>
                                                                <td className="px-2 py-3 text-center">
                                                                    {jury.total}
                                                                </td>
                                                                <td className="px-2 py-3 text-center">
                                                                    {
                                                                        jury.evaluated
                                                                    }
                                                                </td>
                                                                <td className="px-2 py-3 text-center">
                                                                    {
                                                                        jury.onEvaluation
                                                                    }
                                                                </td>
                                                            </tr>
                                                        ),
                                                    )}
                                                    {dashboardData.juries
                                                        .length === 0 && (
                                                        <tr>
                                                            <td
                                                                className="px-2 py-4 text-slate-500"
                                                                colSpan={4}
                                                            >
                                                                No assigned jury
                                                                data is
                                                                available.
                                                            </td>
                                                        </tr>
                                                    )}
                                                </tbody>
                                            </table>
                                        </div>
                                    </div>
                                </div>
                            </>
                        ) : (
                            <p className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-sm">
                                Select an eligible State to view its {stateMode ? "Conclave" : "District Conclave"} dashboard.
                            </p>
                        )}
                    </section>
                </>
            ) : (
                <section className="rounded-lg border border-slate-200 bg-white shadow-sm">
                    <div className="border-b border-slate-200 p-5">
                        <h2 className="text-lg font-bold text-slate-900">
                            Conclave details
                        </h2>
                        <p className="mt-1 text-sm text-slate-600">
                            Select a {stateMode ? "state" : "district"} to configure its Conclave.
                        </p>
                    </div>
                    <form className="p-5" onSubmit={saveConfiguration}>
                        <fieldset
                            className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4"
                            disabled={!canConfigure || configurationSaving}
                        >
                            <label className="grid gap-1.5 text-sm font-normal text-slate-700">
                                {scopeLabel} Conclave Date
                                <input
                                    className={fieldClassName}
                                    onChange={(event) =>
                                        updateConfiguration(
                                            "conclaveDate",
                                            event.target.value,
                                        )
                                    }
                                    required
                                    type="date"
                                    value={configuration.conclaveDate}
                                />
                                <span className="text-xs font-normal text-slate-500">
                                    Date when the {scopeLabel} Conclave will be held
                                </span>
                            </label>
                            <label className="grid gap-1.5 text-sm font-normal text-slate-700">
                                Jury Evaluation Deadline
                                <input
                                    className={fieldClassName}
                                    onChange={(event) =>
                                        updateConfiguration(
                                            "juryEvaluationDeadline",
                                            event.target.value,
                                        )
                                    }
                                    max={
                                        latestDeadlineDate
                                            ? `${latestDeadlineDate}T23:59`
                                            : undefined
                                    }
                                    required
                                    type="datetime-local"
                                    value={configuration.juryEvaluationDeadline}
                                />
                                <span className="text-xs font-normal text-slate-500">
                                    {stateMode
                                        ? "Defaults to 3 days before the Conclave date. You can choose an earlier date and time; this also sets the state jury submission deadline."
                                        : "Defaults to 3 days before the Conclave date. You can choose an earlier date and time."}
                                </span>
                            </label>
                            <label className="grid gap-1.5 text-sm font-normal text-slate-700">
                                Reporting Time
                                <input
                                    className={fieldClassName}
                                    onChange={(event) =>
                                        updateConfiguration(
                                            "reportingTime",
                                            event.target.value,
                                        )
                                    }
                                    required
                                    type="time"
                                    value={configuration.reportingTime}
                                />
                                <span className="text-xs font-normal text-slate-500">
                                    Time participants should report at the venue
                                </span>
                            </label>
                            <label className="grid gap-1.5 text-sm font-normal text-slate-700">
                                Conclave Capacity (Junior & Open combined)
                                <input
                                    className={fieldClassName}
                                    inputMode="numeric"
                                    onChange={(event) => {
                                        const digits = event.target.value.replace(/\D/g, "");
                                        updateConfiguration("capacity", digits);
                                    }}
                                    pattern="[1-9][0-9]*"
                                    required
                                    type="text"
                                    value={configuration.capacity}
                                />
                                <span className="text-xs font-normal text-slate-500">
                                    Enter a positive whole number of applicants
                                </span>
                            </label>
                            <label className="grid gap-1.5 text-sm font-normal text-slate-700 sm:col-span-2 lg:col-span-2">
                                Venue
                                <input
                                    className={fieldClassName}
                                    onChange={(event) =>
                                        updateConfiguration(
                                            "venue",
                                            event.target.value,
                                        )
                                    }
                                    required
                                    type="text"
                                    value={configuration.venue}
                                />
                            </label>
                            <label className="grid gap-1.5 text-sm font-normal text-slate-700">
                                Contact Person
                                <input
                                    className={fieldClassName}
                                    onChange={(event) =>
                                        updateConfiguration(
                                            "contactPerson",
                                            event.target.value,
                                        )
                                    }
                                    required
                                    type="text"
                                    value={configuration.contactPerson}
                                />
                            </label>
                            <label className="grid gap-1.5 text-sm font-normal text-slate-700">
                                Contact Number
                                <input
                                    className={fieldClassName}
                                    inputMode="numeric"
                                    onChange={(event) =>
                                        updateConfiguration(
                                            "contactNumber",
                                            event.target.value
                                                .replace(/\D/g, "")
                                                .slice(0, 10),
                                        )
                                    }
                                    maxLength={10}
                                    pattern="\d{10}"
                                    required
                                    type="text"
                                    value={configuration.contactNumber}
                                />
                                <span className="text-xs font-normal text-slate-500">
                                    Enter exactly 10 digits
                                </span>
                            </label>
                            <label className="grid gap-1.5 text-sm font-normal text-slate-700 sm:col-span-2 lg:col-span-4">
                                Additional Instructions (optional)
                                <textarea
                                    className="min-h-28 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-700 outline-none focus:border-blue-600 disabled:bg-slate-100"
                                    onChange={(event) =>
                                        updateConfiguration(
                                            "additionalInstructions",
                                            event.target.value,
                                        )
                                    }
                                    placeholder="Please be ready to present your innovative proposal to the jury and experts. Bring your model or prototype, presentation, and any supporting materials."
                                    value={configuration.additionalInstructions}
                                />
                            </label>
                            <div className="sm:col-span-2 lg:col-span-4">
                                <button
                                    className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                                    disabled={!canSaveConfiguration}
                                    type="submit"
                                >
                                    {configurationSaving ? "Saving..." : "Save Configuration"}
                                </button>
                            </div>
                        </fieldset>
                        {configurationLoading && <p className="mt-4 text-sm text-slate-600" role="status">Loading Conclave settings...</p>}
                        {configurationError && (
                            <p
                                className="mt-4 text-sm font-medium text-red-700"
                                role="alert"
                            >
                                {configurationError}
                            </p>
                        )}
                    </form>
                </section>
            )}
        </AdminShell>
    );
}
