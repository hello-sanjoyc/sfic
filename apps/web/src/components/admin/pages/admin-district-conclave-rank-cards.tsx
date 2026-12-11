"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AdminShell } from "@/components/admin/common/admin-shell";
import { AUTH_STORAGE_KEY } from "@/components/auth";
import { apiClient } from "@/lib/api-client";
import { appConfig } from "@/lib/app-config";
import { endpoints } from "@/lib/endpoints";

type RankCard = {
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

type RankCardsResponse = {
    cards: RankCard[];
    blockReason?: string | null;
    sourceRound?: "screening" | "district";
    completed: number;
    districtName?: string;
    invitation: ConclaveInvitationStatus | null;
    invitationMode: "test" | "real";
    onEvaluation: number;
    pending: number;
    ready: boolean;
    stateName: string;
    total: number;
};
type ConclaveInvitationStatus = {
    applicationNumbers: string[];
    deliveryMode: "test" | "real";
    deliveredCount: number;
    notDeliveredCount: number;
    recipient: string | null;
    selectedCount: number;
    sentAt: string;
};
type ConclaveSettings = {
    conclaveDate: string;
    capacity: number;
    venue: string;
    reportingTime: string;
    contactPerson: string;
    contactNumber: string;
    additionalInstructions?: string;
};
type InvitationDraft = { subject: string; body: string };
type ConclaveShortlist = { applicationNumbers: string[]; confirmedAt: string };
type State = { id: number; name: { en: string } };
type District = { id: number; name: { en: string }; stateId: number };
type StoredAdmin = { actor?: string; admin?: { districtId?: number | null; role?: string; stateId?: number | null } };
const stateLockedRoles = new Set(["ADMIN_STATE", "STATE_ADMIN", "ADMIN_DISTRICT", "DISTRICT_ADMIN"]);
const districtLockedRoles = new Set(["ADMIN_DISTRICT", "DISTRICT_ADMIN"]);
const regionStates = new Set(["west bengal", "bihar", "jharkhand"]);
const invitationRoles = new Set(["SUPERADMIN", "ADMIN_REGION", "REGION_ADMIN", ...stateLockedRoles]);
const testInvitationRecipient = "sany.chowdhury@gmail.com";

function hasRequiredSettings(value: Partial<ConclaveSettings> | null | undefined): value is ConclaveSettings {
    if (!value || typeof value.conclaveDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.conclaveDate)) return false;
    const date = new Date(`${value.conclaveDate}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value.conclaveDate &&
        typeof value.capacity === "number" && Number.isInteger(value.capacity) && value.capacity > 0 &&
        typeof value.reportingTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.reportingTime) &&
        typeof value.venue === "string" && Boolean(value.venue.trim()) &&
        typeof value.contactPerson === "string" && Boolean(value.contactPerson.trim()) &&
        typeof value.contactNumber === "string" && Boolean(value.contactNumber.trim()) &&
        (value.additionalInstructions == null || typeof value.additionalInstructions === "string");
}

function formatConclaveDate(value: string) {
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(date);
}

function formatReportingTime(value: string) {
    const [hour, minute] = value.split(":").map(Number);
    return `${String(hour % 12 || 12).padStart(2, "0")}:${String(minute).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
}

function invitationMatchesShortlist(
    invitation: ConclaveInvitationStatus | null,
    mode: "test" | "real",
    shortlist: ConclaveShortlist | null,
) {
    if (!invitation || !shortlist || invitation.deliveryMode !== mode) return false;
    const sentAt = Date.parse(invitation.sentAt);
    const confirmedAt = Date.parse(shortlist.confirmedAt);
    return Number.isFinite(sentAt) && Number.isFinite(confirmedAt) && sentAt >= confirmedAt &&
        shortlist.applicationNumbers.length === invitation.applicationNumbers.length &&
        shortlist.applicationNumbers.every((number) => invitation.applicationNumbers.includes(number));
}

function createInvitationDraft(settings: ConclaveSettings, districtName: string, stateName: string, scope: "district" | "state", mode: "test" | "real"): InvitationDraft {
    const location = districtName ? `${districtName}, ${stateName}` : stateName;
    const scopeLabel = scope === "state" ? "State" : "District";
    const lines = [
        "Dear Applicant,",
        "",
        `You are invited to participate in the ${scopeLabel} Conclave for ${location}.`,
        "",
        `Date: ${formatConclaveDate(settings.conclaveDate)}`,
        `Reporting time: ${formatReportingTime(settings.reportingTime)}`,
        `Venue: ${settings.venue}`,
        "",
        "Please be ready to present your innovative proposal to the jury and experts. Bring your model or prototype, presentation, and any supporting materials.",
    ];
    if (settings.additionalInstructions?.trim()) {
        lines.push("", "Additional instructions:", settings.additionalInstructions.trim());
    }
    lines.push("", `For assistance, contact ${settings.contactPerson} at ${settings.contactNumber}.`, "", "Regards,", "Seva First Innovation Challenge");
    return {
        subject: `${mode === "test" ? "[TEST] " : ""}Invitation to ${scopeLabel} Conclave - ${location}`,
        body: lines.join("\n"),
    };
}

export function AdminDistrictConclaveRankCardsPage({
    districtId,
    stateId,
    scope = "district",
    view = "rank-cards",
    edit = false,
}: Readonly<{ districtId: string; stateId: string; scope?: "district" | "state"; view?: "rank-cards" | "invitation"; edit?: boolean }>) {
    const router = useRouter();
    const stateMode = scope === "state";
    const invitationView = view === "invitation";
    const basePath = stateMode ? "/admin/state-conclave" : "/admin/district-conclave";
    const scopeLabel = stateMode ? "State" : "District";
    const [data, setData] = useState<RankCardsResponse | null>(null);
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(Boolean(stateMode ? stateId : districtId));
    const [downloading, setDownloading] = useState<"junior" | "open" | null>(null);
    const [downloadError, setDownloadError] = useState("");
    const [expanded, setExpanded] = useState({ JUNIOR: false, OPEN: false });
    const [settings, setSettings] = useState<Partial<ConclaveSettings> | null>(null);
    const [settingsDistrictId, setSettingsDistrictId] = useState("");
    const [settingsLoading, setSettingsLoading] = useState(false);
    const [settingsError, setSettingsError] = useState("");
    const [selectedApplications, setSelectedApplications] = useState<string[]>([]);
    const [shortlist, setShortlist] = useState<ConclaveShortlist | null>(null);
    const [editingShortlist, setEditingShortlist] = useState(false);
    const [confirmingShortlist, setConfirmingShortlist] = useState(false);
    const [shortlistError, setShortlistError] = useState("");
    const [invitationDraft, setInvitationDraft] = useState<InvitationDraft | null>(null);
    const [sendingInvitation, setSendingInvitation] = useState(false);
    const [invitationError, setInvitationError] = useState("");
    const [states, setStates] = useState<State[]>([]);
    const [districts, setDistricts] = useState<District[]>([]);
    const [selectedStateId, setSelectedStateId] = useState(stateId);
    const [selectedDistrictId, setSelectedDistrictId] = useState(districtId);
    const selectedScopeId = stateMode ? selectedStateId : selectedDistrictId;
    const [role, setRole] = useState("");
    const [assignedStateId, setAssignedStateId] = useState<number | null>(null);
    const [assignedDistrictId, setAssignedDistrictId] = useState<number | null>(null);
    const query = new URLSearchParams();
    if (selectedStateId) query.set("stateId", selectedStateId);
    if (!stateMode && selectedDistrictId) query.set("districtId", selectedDistrictId);
    const backHref = `${basePath}?${query.toString()}`;
    const configurationHref = `${basePath}/configuration?${query.toString()}`;
    const invitationHref = `${basePath}/invitation?${query.toString()}`;
    const rankCardsHref = `${basePath}/rank-cards?${query.toString()}`;
    const activeSettings = settingsDistrictId === selectedScopeId ? settings : null;
    const configuredSettings = hasRequiredSettings(activeSettings) ? activeSettings : null;
    const invitationMode = data?.invitationMode ?? "test";
    const currentInvitation = data?.invitation && invitationMatchesShortlist(data.invitation, invitationMode, shortlist)
        ? data.invitation : null;
    const currentDraft = invitationDraft ?? (configuredSettings && data
        ? createInvitationDraft(configuredSettings, data.districtName ?? "", data.stateName, scope, invitationMode)
        : null);
    const capacity = configuredSettings?.capacity ?? 0;
    const selectedSet = new Set(selectedApplications);
    const selectedCards = data?.cards.filter((card) => selectedSet.has(card.applicationNumber)) ?? [];
    const recipientEmails = [...new Set(selectedCards.map((card) => card.email.trim()).filter(Boolean))];
    const canPrepareInvitation = invitationRoles.has(role) && Boolean(configuredSettings) &&
        selectedCards.length > 0 && selectedCards.length <= capacity &&
        (invitationMode === "test" || selectedCards.every((card) => card.email.trim())) &&
        Boolean(shortlist);

    async function confirmSelection() {
        if (!selectedScopeId || selectedApplications.length === 0 ||
            selectedApplications.length > capacity || confirmingShortlist) return;
        setConfirmingShortlist(true);
        setShortlistError("");
        try {
            const result = await apiClient.put<ConclaveShortlist>(stateMode
                ? endpoints.conclave.stateShortlist(selectedScopeId)
                : endpoints.conclave.districtShortlist(selectedScopeId), {
                applicationNumbers: selectedApplications,
            });
            setShortlist(result);
            setEditingShortlist(false);
            router.push(invitationHref);
        } catch (cause) {
            setShortlistError(cause instanceof Error ? cause.message : "Shortlist could not be confirmed.");
        } finally {
            setConfirmingShortlist(false);
        }
    }

    function selectApplication(applicationNumber: string) {
        setShortlistError("");
        setInvitationError("");
        if (selectedSet.has(applicationNumber)) {
            setSelectedApplications((current) => current.filter((item) => item !== applicationNumber));
            return;
        }
        if (selectedApplications.length >= capacity) return;
        setSelectedApplications((current) => [...current, applicationNumber]);
    }

    async function sendInvitation() {
        if (!canPrepareInvitation || !currentDraft?.subject.trim() || !currentDraft.body.trim() ||
            !selectedScopeId ||
            sendingInvitation) return;
        setSendingInvitation(true);
        setInvitationError("");
        try {
            const result = await apiClient.post<ConclaveInvitationStatus>(
                stateMode ? endpoints.conclave.stateSendInvitation(selectedScopeId) : endpoints.conclave.districtSendInvitation(selectedScopeId),
                {
                    applicationNumbers: selectedCards.map((card) => card.applicationNumber),
                    subject: currentDraft.subject.trim(),
                    message: currentDraft.body.trim(),
                    expectedMode: invitationMode,
                },
            );
            if (result.deliveryMode !== invitationMode || invitationMode === "test" && result.recipient !== testInvitationRecipient)
                throw new Error("Invitation delivery mode changed. Reload the page before sending again.");
            setData((current) => current ? { ...current, invitation: result } : current);
        } catch (cause) {
            setInvitationError(cause instanceof Error ? cause.message : "Invitation could not be sent.");
        } finally {
            setSendingInvitation(false);
        }
    }

    async function downloadRankList(category: "junior" | "open") {
        if (!selectedScopeId || downloading) return;
        setDownloading(category);
        setDownloadError("");
        try {
            const session = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? "{}") as {
                session?: { token?: string };
            };
            if (!session.session?.token) throw new Error("Admin session has expired. Please sign in again.");
            const response = await fetch(
                `${appConfig.apiUrl}${stateMode ? endpoints.conclave.stateRankListPdf(selectedScopeId, category) : endpoints.conclave.districtRankListPdf(selectedScopeId, category)}`,
                { headers: { Authorization: `Bearer ${session.session.token}` } },
            );
            if (!response.ok) throw new Error("Rank list PDF could not be downloaded.");
            const url = URL.createObjectURL(await response.blob());
            const link = document.createElement("a");
            link.href = url;
            link.download = `${scope}-${selectedScopeId}-${category}-rank-list.pdf`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (cause) {
            setDownloadError(cause instanceof Error ? cause.message : "Rank list PDF could not be downloaded.");
        } finally {
            setDownloading(null);
        }
    }

    useEffect(() => {
        let session: StoredAdmin;
        try {
            session = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? "{}") as StoredAdmin;
        } catch {
            session = {};
        }
        if (session.actor !== "admin") return;
        const nextRole = session.admin?.role?.trim().toUpperCase().replace(/[\s-]+/g, "_") ?? "";
        setRole(nextRole);
        setAssignedStateId(session.admin?.stateId ?? null);
        setAssignedDistrictId(session.admin?.districtId ?? null);
        if (stateLockedRoles.has(nextRole)) setSelectedStateId(String(session.admin?.stateId ?? ""));
        if (districtLockedRoles.has(nextRole)) setSelectedDistrictId(String(session.admin?.districtId ?? ""));
    }, []);

    useEffect(() => {
        if (!role) return;
        let mounted = true;
        void apiClient.get<{ states: Array<{ id: number; name: string }> }>(stateMode
            ? endpoints.conclave.eligibleStates
            : endpoints.conclave.eligibleDistrictStates)
            .then((result) => result.states.map((state) => ({ id: state.id, name: { en: state.name } })))
            .then((items) => {
            if (!mounted) return;
            const allowed = items.filter((item) =>
                stateLockedRoles.has(role)
                    ? item.id === assignedStateId
                    : role === "ADMIN_REGION" || role === "REGION_ADMIN"
                        ? regionStates.has(item.name.en.trim().toLowerCase())
                        : true,
            );
            setStates(allowed);
            if (selectedStateId && !allowed.some((item) => String(item.id) === selectedStateId)) {
                setSelectedStateId("");
                setSelectedDistrictId("");
            }
        }).catch((cause) => {
            if (mounted) setError(cause instanceof Error ? cause.message : "States could not be loaded.");
        });
        return () => { mounted = false; };
    }, [assignedStateId, role, selectedStateId, stateMode]);

    useEffect(() => {
        if (stateMode) {
            setDistricts([]);
            setSelectedDistrictId("");
            return;
        }
        if (!selectedStateId || !states.some((item) => String(item.id) === selectedStateId)) {
            setDistricts([]);
            return;
        }
        let mounted = true;
        void apiClient.get<District[]>(endpoints.common.districts, { query: { stateId: selectedStateId } })
            .then((items) => {
                if (!mounted) return;
                const allowed = districtLockedRoles.has(role)
                    ? items.filter((item) => item.id === assignedDistrictId)
                    : items;
                setDistricts(allowed);
                setSelectedDistrictId((current) => allowed.some((item) => String(item.id) === current) ? current : "");
            })
            .catch((cause) => {
                if (mounted) setError(cause instanceof Error ? cause.message : "Districts could not be loaded.");
            });
        return () => { mounted = false; };
    }, [assignedDistrictId, role, selectedStateId, stateMode, states]);

    useEffect(() => {
        setSelectedApplications([]);
        setShortlist(null);
        setEditingShortlist(edit);
        setShortlistError("");
        setInvitationDraft(null);
        setInvitationError("");
        if (!selectedScopeId) {
            setData(null);
            setLoading(false);
            return;
        }
        let mounted = true;
        setLoading(true);
        setError("");
        const cardsRequest = apiClient.get<RankCardsResponse>(stateMode
            ? endpoints.conclave.stateRankCards(selectedScopeId)
            : endpoints.conclave.districtRankCards(selectedScopeId));
        const shortlistRequest = apiClient.get<ConclaveShortlist | null>(stateMode
            ? endpoints.conclave.stateShortlist(selectedScopeId)
            : endpoints.conclave.districtShortlist(selectedScopeId));
        void Promise.all([cardsRequest, shortlistRequest]).then(([result, shortlistResponse]) => {
            if (mounted) {
                const savedShortlist = Array.isArray(shortlistResponse?.applicationNumbers) && shortlistResponse.confirmedAt
                    ? shortlistResponse
                    : null;
                setData(result);
                setShortlist(savedShortlist);
                const available = new Set(result.cards.map((card) => card.applicationNumber));
                const selected = savedShortlist?.applicationNumbers ?? [];
                setSelectedApplications(selected.filter((number) => available.has(number)));
            }
        }).catch((cause) => {
            if (mounted) {
                setData(null);
                setError(cause instanceof Error ? cause.message : "Screening Round could not be loaded.");
            }
        }).finally(() => {
            if (mounted) setLoading(false);
        });
        return () => { mounted = false; };
    }, [selectedScopeId, stateMode, invitationView, edit]);

    useEffect(() => {
        setSettings(null);
        setSettingsDistrictId("");
        setSettingsError("");
        if (!selectedScopeId) {
            setSettingsLoading(false);
            return;
        }
        let mounted = true;
        setSettingsLoading(true);
        void apiClient.get<Partial<ConclaveSettings> | null>(stateMode
            ? endpoints.conclave.stateSettings(selectedScopeId)
            : endpoints.conclave.districtSettings(selectedScopeId))
            .then((result) => {
                if (!mounted) return;
                setSettings(result);
                setSettingsDistrictId(selectedScopeId);
            })
            .catch((cause) => {
                if (mounted) setSettingsError(cause instanceof Error ? cause.message : "Conclave details could not be loaded.");
            })
            .finally(() => {
                if (mounted) setSettingsLoading(false);
            });
        return () => { mounted = false; };
    }, [selectedScopeId, stateMode]);

    const categories = [
        { code: "JUNIOR" as const, label: "Junior", downloadCode: "junior" as const },
        { code: "OPEN" as const, label: "Open", downloadCode: "open" as const },
    ];

    return (
        <AdminShell eyebrow="" title={invitationView ? `${scopeLabel} Conclave Invitation Email` : stateMode && data?.sourceRound === "district" ? "District Conclave qualifiers for State" : `${scopeLabel} Conclave Screening Round`}>
            <Link className="text-sm font-semibold text-blue-700 hover:underline" href={backHref}>
                ← {scopeLabel} Conclave Dashboard
            </Link>
            <div className={`grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 ${stateMode ? "" : "sm:grid-cols-2"}`}>
                <label className="grid gap-1.5 text-xs font-bold uppercase text-slate-500">
                    State
                    <select className="h-11 rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal normal-case text-slate-700 disabled:bg-slate-100"
                        disabled={stateLockedRoles.has(role)} value={selectedStateId}
                        onChange={(event) => { setSelectedStateId(event.target.value); setSelectedDistrictId(""); }}>
                        {!stateLockedRoles.has(role) && <option value="">Select state</option>}
                        {states.map((item) => <option key={item.id} value={item.id}>{item.name.en}</option>)}
                    </select>
                </label>
                {!stateMode && <label className="grid gap-1.5 text-xs font-bold uppercase text-slate-500">
                    District
                    <select className="h-11 rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal normal-case text-slate-700 disabled:bg-slate-100"
                        disabled={!selectedStateId || districtLockedRoles.has(role)} value={selectedDistrictId}
                        onChange={(event) => setSelectedDistrictId(event.target.value)}>
                        {!districtLockedRoles.has(role) && <option value="">Select district</option>}
                        {districts.map((item) => <option key={item.id} value={item.id}>{item.name.en}</option>)}
                    </select>
                </label>}
            </div>
            {!selectedScopeId ? (
                <p className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-600">
                    Select a {stateMode ? "State" : "State and District"} to view Screening Round.
                </p>
            ) : loading ? (
                <p className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-600" role="status">
                    Loading Screening Round...
                </p>
            ) : error ? (
                <p className="rounded-lg border border-red-200 bg-red-50 p-5 text-sm text-red-700" role="alert">
                    {error}
                </p>
            ) : data?.blockReason ? (
                <p className="rounded-lg border border-amber-300 bg-amber-50 p-5 text-sm font-semibold text-amber-900" role="alert">
                    {data.blockReason}
                </p>
            ) : data ? (
                <section className="grid gap-5">
                    <div>
                        <h2 className="text-lg font-bold text-slate-900">{data.districtName ? `${data.districtName}, ` : ""}{data.stateName}</h2>
                        {!invitationView && (
                            <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-blue-200 bg-blue-50 p-4">
                                <p className="font-bold text-blue-900">Shortlisting of {selectedApplications.length} selected of {capacity} maximum participants</p>
                                {shortlist && !editingShortlist ? (
                                    <>
                                        <span className="text-sm font-semibold text-emerald-700">Confirmed</span>
                                        <button className="rounded-lg border border-blue-700 px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100"
                                            onClick={() => setEditingShortlist(true)} type="button">Edit shortlisting</button>
                                        <Link className="text-sm font-semibold text-blue-700 underline" href={invitationHref}>Invitation email</Link>
                                    </>
                                ) : (
                                    <button className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                                        disabled={selectedApplications.length === 0 || selectedApplications.length > capacity || confirmingShortlist}
                                        onClick={() => void confirmSelection()} type="button">
                                        {confirmingShortlist ? "Confirming..." : "Confirm"}
                                    </button>
                                )}
                                {shortlistError && <p className="w-full text-sm text-red-700" role="alert">{shortlistError}</p>}
                            </div>
                        )}
                        {invitationView && (
                            <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50 p-4">
                                {shortlist ? <p className="font-bold text-blue-900">Confirmed shortlist: {shortlist.applicationNumbers.length} of {capacity} maximum participants</p>
                                    : <p className="text-sm text-amber-800">Confirm a shortlist before preparing the invitation email.</p>}
                                <Link className="mt-2 inline-block text-sm font-semibold text-blue-700 underline" href={`${rankCardsHref}&edit=1`}>
                                    {shortlist ? "Edit shortlisting" : data.sourceRound === "district" ? "Go to District qualifiers" : "Go to Screening Round"}
                                </Link>
                            </div>
                        )}
                        <p className="mt-1 text-sm text-slate-600">
                            {data.sourceRound === "district" ? `${data.cards.length} District Conclave qualifiers available for State shortlisting` : `${data.completed} of ${data.total} ${scope} evaluations completed · ${data.pending} pending · ${data.onEvaluation} in progress`}
                        </p>
                    </div>
                    {downloadError && <p className="text-sm text-red-700" role="alert">{downloadError}</p>}
                    {invitationView && shortlist && <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
                        {currentInvitation && !invitationError && (
                            <div className={`mb-5 rounded-xl border px-5 py-4 ${currentInvitation.deliveryMode === "test"
                                ? "border-blue-300 bg-blue-50 text-blue-950"
                                : currentInvitation.notDeliveredCount > 0
                                    ? "border-amber-300 bg-amber-50 text-amber-950"
                                    : "border-emerald-300 bg-emerald-50 text-emerald-950"}`} role="status">
                                <p className="text-lg font-bold">
                                    {currentInvitation.deliveryMode === "test" ? "Test invitation sent"
                                        : currentInvitation.deliveredCount === 0 ? "Invitation could not be sent"
                                            : `Invitation sent to ${currentInvitation.deliveredCount} applicant${currentInvitation.deliveredCount === 1 ? "" : "s"}`}
                                </p>
                            </div>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-4">
                            <div>
                                <h3 className="text-base font-bold text-slate-900">Invitation email</h3>
                                <p className="mt-1 text-sm text-slate-600">
                                    {invitationView ? "Confirmed shortlist: " : "Select applicants in the Junior and Open rank lists. "}{selectedCards.length} selected
                                    {configuredSettings ? ` of ${capacity} maximum participants` : ""}.
                                </p>
                            </div>
                        </div>
                        <div hidden={selectedCards.length === 0} id="invitation-email-panel">
                        {settingsLoading ? (
                            <p className="mt-3 text-sm text-slate-600" role="status">Loading {scopeLabel} Conclave details...</p>
                        ) : settingsError ? (
                            <p className="mt-3 text-sm text-red-700" role="alert">{settingsError}</p>
                        ) : !configuredSettings ? (
                            <p className="mt-3 text-sm text-amber-800">
                                Conclave details {activeSettings ? "are incomplete" : "have not been submitted"} for this {scopeLabel} Conclave. <Link className="font-semibold underline" href={configurationHref}>Configure this {scopeLabel} Conclave</Link> before preparing invitations.
                            </p>
                        ) : (
                            <p className="mt-3 text-sm text-slate-500">
                                Edit the subject and message below. The {scope} capacity is {capacity} applicants. {invitationMode === "real"
                                    ? "Sending will email each selected participant at the address shown below."
                                    : `The test email goes only to ${testInvitationRecipient}; selected applicants will not receive email.`}
                            </p>
                        )}
                        {currentDraft && configuredSettings && (
                            <div className="mt-5 grid gap-4 border-t border-slate-200 pt-5">
                                <label className="grid gap-1.5 text-sm font-semibold text-slate-700">
                                    Selected applicants&apos; email addresses {invitationMode === "test" ? "(read-only; not test recipients)" : "(read-only; invitation recipients)"}
                                    <textarea className="min-h-20 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 font-normal text-slate-700" readOnly value={recipientEmails.join(", ")} />
                                </label>
                                <label className="grid gap-1.5 text-sm font-semibold text-slate-700">
                                    Subject
                                    <input className="h-11 rounded-lg border border-slate-200 bg-white px-3 font-normal text-slate-700" maxLength={240}
                                        onChange={(event) => { setInvitationDraft({ ...currentDraft, subject: event.target.value }); setInvitationError(""); }}
                                        value={currentDraft.subject} />
                                </label>
                                <label className="grid gap-1.5 text-sm font-semibold text-slate-700">
                                    Invitation message
                                    <textarea className="min-h-64 w-full rounded-lg border border-slate-200 bg-white p-3 font-normal text-slate-700" maxLength={10000}
                                        onChange={(event) => { setInvitationDraft({ ...currentDraft, body: event.target.value }); setInvitationError(""); }}
                                        value={currentDraft.body} />
                                </label>
                                {invitationError && <p className="text-sm text-red-700" role="alert">{invitationError}</p>}
                                <div>
                                    <button className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                                        disabled={!canPrepareInvitation || !currentDraft.subject.trim() || !currentDraft.body.trim() || sendingInvitation}
                                        onClick={() => void sendInvitation()} type="button">
                                        {sendingInvitation ? "Sending invitations..." : invitationMode === "real" ? `Send to all ${selectedCards.length} participant${selectedCards.length === 1 ? "" : "s"}` : "Send test invitation"}
                                    </button>
                                </div>
                            </div>
                        )}
                        </div>
                    </section>}
                    {!invitationView && <div className="grid gap-5">
                        {categories.map((category) => {
                            const cards = data.cards.filter((card) => card.category === category.code);
                            const selectedCount = cards.filter((card) => selectedSet.has(card.applicationNumber)).length;
                            const isExpanded = expanded[category.code];
                            return (
                                <section className="min-w-0 rounded-lg border border-slate-200 bg-white p-5 shadow-sm" key={category.code}>
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <h3>
                                            <button aria-controls={`rank-list-${category.downloadCode}`} aria-expanded={isExpanded}
                                                className="flex items-center gap-3 text-left text-lg font-bold text-slate-900 hover:text-blue-700"
                                                onClick={() => setExpanded((current) => ({ ...current, [category.code]: !current[category.code] }))}
                                                type="button">
                                                <ChevronDown aria-hidden="true" className={`h-5 w-5 shrink-0 transition-transform ${isExpanded ? "" : "-rotate-90"}`} />
                                                <span>{category.label} <span className="font-normal text-slate-500">({cards.length} rank holders)</span> <span className="text-sm font-semibold text-blue-700">· {selectedCount} selected</span></span>
                                            </button>
                                        </h3>
                                        <button className="text-sm font-semibold text-blue-700 underline hover:text-blue-900 disabled:opacity-50"
                                            disabled={downloading !== null}
                                            onClick={() => void downloadRankList(category.downloadCode)} type="button">
                                            {downloading === category.downloadCode ? "Downloading..." : "Download Rank List"}
                                        </button>
                                    </div>
                                    <div className="mt-4 overflow-x-auto" hidden={!isExpanded} id={`rank-list-${category.downloadCode}`}>
                                        <table className={`w-full min-w-[1040px] text-left text-sm ${stateMode ? "" : "table-fixed"}`}>
                                            {!stateMode && <colgroup>
                                                <col className="w-[6%]" />
                                                <col className="w-[7%]" />
                                                <col className="w-[13%]" />
                                                <col className="w-[11%]" />
                                                <col className="w-[9%]" />
                                                <col className="w-[23%]" />
                                                <col className="w-[21%]" />
                                                <col className="w-[10%]" />
                                            </colgroup>}
                                            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase text-slate-600">
                                                <tr>
                                                    <th className="px-3 py-3" scope="col">Sl #</th>
                                                    <th className="px-3 py-3" scope="col">Rank #</th>
                                                    <th className="px-3 py-3" scope="col">Application Number</th>
                                                    <th className="px-3 py-3" scope="col">Applicant&apos;s Name</th>
                                                    <th className="px-3 py-3" scope="col">Category</th>
                                                    <th className="px-3 py-3" scope="col">Challenge Category</th>
                                                    <th className="px-3 py-3" scope="col">Phone / Email</th>
                                                    <th className="px-3 py-3 text-right" scope="col">Score / {data.sourceRound === "district" ? 50 : 100}</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100">
                                                {cards.map((card, index) => (
                                                    <tr key={card.applicationNumber}>
                                                        <td className="px-3 py-3 text-slate-700">
                                                            <label className="flex items-center gap-2">
                                                                <input aria-label={`Select ${card.applicantName}, ${card.category}, application ${card.applicationNumber}, for shortlisting`}
                                                                    checked={selectedSet.has(card.applicationNumber)}
                                                                    className="size-4 accent-blue-700"
                                                                    disabled={(Boolean(shortlist) && !editingShortlist) || (!selectedSet.has(card.applicationNumber) && selectedApplications.length >= capacity)}
                                                                    onChange={() => selectApplication(card.applicationNumber)} type="checkbox" />
                                                                <span>{index + 1}</span>
                                                            </label>
                                                        </td>
                                                        <td className="px-3 py-3 font-semibold text-slate-900">#{card.rank}</td>
                                                        <td className="px-3 py-3 text-slate-700">{card.applicationNumber}</td>
                                                        <td className="break-words px-3 py-3 text-slate-700">
                                                            <span className="block">{card.applicantName}</span>
                                                            {stateMode && data.sourceRound === "district" && card.districtName && (
                                                                <span className="mt-1 block text-xs text-slate-500">District: {card.districtName}</span>
                                                            )}
                                                        </td>
                                                        <td className="px-3 py-3"><span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-800">{card.category}</span></td>
                                                        <td className="break-words px-3 py-3 text-slate-700">{card.challengeCategory ?? "—"}</td>
                                                        <td className="px-3 py-3 text-slate-700">
                                                            <span className="block">{card.phone}</span>
                                                            <span className="block break-all text-slate-500">{card.email}</span>
                                                        </td>
                                                        <td className="px-3 py-3 text-right font-semibold text-slate-900">{Number(card.score).toFixed(2)}</td>
                                                    </tr>
                                                ))}
                                                {cards.length === 0 && (
                                                    <tr><td className="px-3 py-6 text-center text-slate-500" colSpan={8}>{data.sourceRound === "district" ? "No District Conclave qualifiers have been selected yet." : "No qualifying completed evaluations yet."}</td></tr>
                                                )}
                                            </tbody>
                                        </table>
                                    </div>
                                </section>
                            );
                        })}
                    </div>}
                </section>
            ) : null}
        </AdminShell>
    );
}
