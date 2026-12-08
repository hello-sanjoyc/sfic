"use client";

import { Pencil } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AdminShell } from "@/components/admin/common/admin-shell";
import { AUTH_STORAGE_KEY } from "@/components/auth";
import { apiClient } from "@/lib/api-client";
import { appConfig } from "@/lib/app-config";
import { endpoints } from "@/lib/endpoints";

type View = "dashboard" | "settings" | "round" | "invitation";
type RegionSettings = {
    conclaveDate: string;
    capacity: number;
    venue: string;
    reportingTime: string;
    contactPerson: string;
    contactNumber: string;
    additionalInstructions: string;
};
type SettingsForm = Omit<RegionSettings, "capacity"> & { capacity: string };
type RegionCandidate = {
    applicationNumber: string;
    name: string;
    phone: string | null;
    email: string | null;
    challengeCategory: string | null;
    conclaveMark: number | null;
    conclaveRank: number | null;
};
type RegionResult = { regionName: string; fullMarks: number; candidates: RegionCandidate[] };
type InvitationMode = "test" | "real";
type RegionInvitationStatus = {
    applicationNumbers: string[];
    deliveryMode: InvitationMode;
    deliveredCount: number;
    notDeliveredCount: number;
    recipient: string | null;
    selectedCount: number;
    sentAt: string;
    subject: string;
    messageBody: string;
};
type RegionInvitationState = { mode: InvitationMode; status: RegionInvitationStatus | null };
type InvitationDraft = { subject: string; body: string };

const basePath = "/admin/region-conclave";
const regionCode = "EASTERN_REGION";
const testRecipient = "sany.chowdhury@gmail.com";
const allowedRoles = new Set(["SUPERADMIN", "ADMIN_REGION", "REGION_ADMIN"]);
const inputClassName = "h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-700 outline-none focus:border-blue-600";
const emptyForm: SettingsForm = {
    conclaveDate: "", capacity: "", venue: "", reportingTime: "", contactPerson: "",
    contactNumber: "", additionalInstructions: "",
};

function useRegionAccess() {
    const router = useRouter();
    const [allowed, setAllowed] = useState(false);
    useEffect(() => {
        let session: { actor?: string; admin?: { role?: string } } = {};
        try { session = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? "{}") as typeof session; } catch { /* Invalid sessions have no access. */ }
        const role = session.admin?.role?.trim().toUpperCase().replace(/[\s-]+/g, "_") ?? "";
        if (session.actor === "admin" && allowedRoles.has(role)) setAllowed(true);
        else router.replace("/admin/dashboard");
    }, [router]);
    return allowed;
}

function formatDate(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })
        .format(new Date(`${value}T00:00:00Z`));
}

function formatTime(value: string) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return value;
    const [hour, minute] = value.split(":").map(Number);
    return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

function settingsError(form: SettingsForm) {
    const date = new Date(`${form.conclaveDate}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.conclaveDate) ||
        Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== form.conclaveDate)
        return "Enter a valid Conclave date.";
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(form.reportingTime))
        return "Enter a valid reporting time.";
    if (!/^[1-9]\d*$/.test(form.capacity) || !Number.isSafeInteger(Number(form.capacity)))
        return "Enter a positive whole number for capacity.";
    if (!form.venue.trim() || form.venue.length > 2000)
        return "Enter a venue of up to 2,000 characters.";
    if (!form.contactPerson.trim() || form.contactPerson.length > 255)
        return "Enter a contact person of up to 255 characters.";
    if (!/^\d{10}$/.test(form.contactNumber.trim()))
        return "Enter a 10-digit contact number.";
    if (form.additionalInstructions.length > 10000)
        return "Additional instructions must be within 10,000 characters.";
    return "";
}

function SummaryCard({ label, value }: Readonly<{ label: string; value: number }>) {
    return <div className="rounded-xl border border-slate-200 bg-white px-5 py-5 shadow-sm">
        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</p>
        <p className="mt-3 text-3xl font-bold text-slate-900">{value}</p>
    </div>;
}

function Dashboard() {
    const [settings, setSettings] = useState<RegionSettings | null>(null);
    const [settingsError, setSettingsError] = useState("");
    useEffect(() => {
        let active = true;
        void apiClient.get<RegionSettings | null>(endpoints.conclave.regionSettings(regionCode))
            .then((value) => { if (active) setSettings(value?.conclaveDate ? value : null); })
            .catch((error) => { if (active) setSettingsError(error instanceof Error ? error.message : "Region settings could not be loaded."); });
        return () => { active = false; };
    }, []);
    const details = [
        { label: "Conclave date", value: settings?.conclaveDate ? formatDate(settings.conclaveDate) : "Not set" },
        { label: "Reporting Time", value: settings?.reportingTime ? formatTime(settings.reportingTime) : "Not set" },
        { label: "Capacity", value: settings ? `${settings.capacity} participants` : "Not set" },
        { label: "Venue", value: settings?.venue || "Not set" },
        { label: "Contact Person", value: settings?.contactPerson || "Not set" },
        { label: "Contact Number", value: settings?.contactNumber || "Not set" },
    ];
    return <AdminShell eyebrow="" title="Region Conclave">
        <section className="rounded-lg border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 p-5">
                <div><h2 className="text-lg font-bold text-slate-900">Region Conclave Settings</h2>
                    <p className="mt-1 text-sm text-slate-600">Eastern Region</p></div>
                <Link aria-label="Edit Region Conclave settings" className="grid size-10 shrink-0 place-items-center rounded-lg border border-slate-200 text-blue-700 hover:bg-blue-50"
                    href={`${basePath}/settings`} title="Edit Region Conclave settings"><Pencil size={18} /></Link>
            </div>
            {settingsError && <p className="mx-5 mt-4 text-sm text-red-700" role="alert">{settingsError}</p>}
            <dl className="grid gap-x-6 gap-y-5 p-5 sm:grid-cols-2 lg:grid-cols-4">
                {details.map(({ label, value }) => <div className={label === "Venue" ? "sm:col-span-2" : ""} key={label}>
                    <dt className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</dt>
                    <dd className="mt-2 text-sm font-semibold text-slate-900">{value}</dd>
                </div>)}
            </dl>
        </section>
        <RoundContent />
    </AdminShell>;
}

function Settings() {
    const router = useRouter();
    const [form, setForm] = useState<SettingsForm>(emptyForm);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    useEffect(() => {
        let active = true;
        void apiClient.get<RegionSettings | null>(endpoints.conclave.regionSettings(regionCode))
            .then((value) => { if (active && value?.conclaveDate) setForm({ ...value, capacity: String(value.capacity) }); })
            .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Region settings could not be loaded."); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, []);
    function change(key: keyof SettingsForm, value: string) {
        setForm((current) => ({ ...current, [key]: value }));
        setError("");
    }
    async function save(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (saving) return;
        const validationError = settingsError(form);
        if (validationError) {
            setError(validationError);
            return;
        }
        setSaving(true);
        setError("");
        try {
            await apiClient.put<RegionSettings>(endpoints.conclave.regionSettings(regionCode), {
                ...form, capacity: Number(form.capacity), venue: form.venue.trim(),
                contactPerson: form.contactPerson.trim(), contactNumber: form.contactNumber.trim(),
                additionalInstructions: form.additionalInstructions.trim(),
            });
            router.push(basePath);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Region settings could not be saved.");
        } finally { setSaving(false); }
    }
    return <AdminShell eyebrow="" title="Region Conclave Settings">
        <Link className="w-fit text-sm font-semibold text-blue-700 hover:underline" href={basePath}>← Region Conclave</Link>
        <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
            <div className="border-b border-slate-200 pb-5"><h2 className="text-lg font-bold text-slate-900">Eastern Region</h2>
                <p className="mt-1 text-sm text-slate-600">Enter the event details for the Region Conclave.</p></div>
            {loading ? <p className="mt-6 text-sm text-slate-600" role="status">Loading Region Conclave settings...</p> :
                <form className="mt-6 grid gap-5 sm:grid-cols-2" noValidate onSubmit={(event) => void save(event)}>
                    <Field label="Conclave date"><input className={inputClassName} onChange={(event) => change("conclaveDate", event.target.value)} type="date" value={form.conclaveDate} /></Field>
                    <Field label="Reporting Time"><input className={inputClassName} onChange={(event) => change("reportingTime", event.target.value)} type="time" value={form.reportingTime} /></Field>
                    <Field label="Capacity"><input className={inputClassName} inputMode="numeric" onChange={(event) => change("capacity", event.target.value.replace(/\D/g, ""))} pattern="[1-9][0-9]*" placeholder="Number of participants" type="text" value={form.capacity} /></Field>
                    <Field label="Venue" wide><input className={inputClassName} onChange={(event) => change("venue", event.target.value)} placeholder="Enter venue and address" type="text" value={form.venue} /></Field>
                    <Field label="Contact Person"><input className={inputClassName} onChange={(event) => change("contactPerson", event.target.value)} placeholder="Contact person's name" type="text" value={form.contactPerson} /></Field>
                    <Field label="Contact Number"><input className={inputClassName} inputMode="numeric" maxLength={10} onChange={(event) => change("contactNumber", event.target.value)} placeholder="10-digit mobile number" type="tel" value={form.contactNumber} /></Field>
                    <Field label="Additional Instructions" wide><textarea className="min-h-28 w-full rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-700 outline-none focus:border-blue-600"
                        onChange={(event) => change("additionalInstructions", event.target.value)} placeholder="Instructions for participants" value={form.additionalInstructions} /></Field>
                    <div className="sm:col-span-2">{error && <p className="mb-3 text-sm text-red-700" role="alert">{error}</p>}
                        <button className="rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                            disabled={saving} type="submit">{saving ? "Saving..." : "Save Settings"}</button></div>
                </form>}
        </section>
    </AdminShell>;
}

function Field({ children, label, wide = false }: Readonly<{ children: React.ReactNode; label: string; wide?: boolean }>) {
    return <label className={`grid gap-1.5 text-sm font-semibold text-slate-700 ${wide ? "sm:col-span-2" : ""}`}>{label}{children}</label>;
}

function validMark(value: string, fullMarks: number) {
    if (!/^(?:\d{1,3}(?:\.\d{0,2})?|\.\d{1,2})$/.test(value.trim())) return null;
    const mark = Number(value);
    return Number.isFinite(mark) && mark >= 0 && mark <= fullMarks ? mark : null;
}

function markInput(mark: number | null) { return mark === null ? "" : mark.toFixed(2); }

function RoundContent() {
    const [result, setResult] = useState<RegionResult | null>(null);
    const [marks, setMarks] = useState<Record<string, string>>({});
    const [editing, setEditing] = useState(false);
    const [loading, setLoading] = useState(true);
    const [action, setAction] = useState<"marks" | "ranks" | "pdf" | null>(null);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    function applyResult(value: RegionResult) {
        setResult(value);
        setMarks(Object.fromEntries(value.candidates.map((candidate) => [candidate.applicationNumber, markInput(candidate.conclaveMark)])));
        setEditing(false);
    }
    useEffect(() => {
        let active = true;
        void apiClient.get<RegionResult>(endpoints.conclave.regionResult(regionCode))
            .then((value) => { if (active) applyResult(value); })
            .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Region Conclave participants could not be loaded."); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, []);
    const candidates = result?.candidates ?? [];
    const fullMarks = result?.fullMarks ?? 0;
    const dirty = candidates.some((candidate) => (marks[candidate.applicationNumber] ?? "") !== markInput(candidate.conclaveMark));
    const invalid = candidates.some((candidate) => { const value = marks[candidate.applicationNumber] ?? ""; return value.trim() !== "" && validMark(value, fullMarks) === null; });
    const scored = candidates.filter((candidate) => validMark(marks[candidate.applicationNumber] ?? "", fullMarks) !== null).length;
    const ranked = candidates.filter((candidate) => candidate.conclaveRank !== null).length;
    function changeMark(applicationNumber: string, value: string) {
        if (!/^\d{0,3}(?:\.\d{0,2})?$/.test(value) || Number(value) > fullMarks) return;
        setMarks((current) => ({ ...current, [applicationNumber]: value }));
        setError(""); setNotice("");
    }
    function formatMark(applicationNumber: string) {
        setMarks((current) => {
            const mark = validMark(current[applicationNumber] ?? "", fullMarks);
            return mark === null ? current : { ...current, [applicationNumber]: markInput(mark) };
        });
    }
    async function saveMarks() {
        if (!editing || !dirty || invalid || action) return;
        setAction("marks"); setError(""); setNotice("");
        try {
            const value = await apiClient.put<RegionResult>(endpoints.conclave.regionResultMarks(regionCode), {
                marks: candidates.map((candidate) => ({ applicationNumber: candidate.applicationNumber,
                    mark: validMark(marks[candidate.applicationNumber] ?? "", fullMarks), expectedMark: candidate.conclaveMark })),
            });
            applyResult(value);
            setNotice("Region Conclave marks saved. Generate the rank list to continue.");
        } catch (cause) { setError(cause instanceof Error ? cause.message : "Marks could not be saved."); }
        finally { setAction(null); }
    }
    async function generateRanks() {
        if (editing || dirty || invalid || scored === 0 || action) return;
        setAction("ranks"); setError(""); setNotice("");
        try {
            applyResult(await apiClient.post<RegionResult>(endpoints.conclave.regionResultRanks(regionCode)));
            setNotice("Region Conclave rank list generated.");
        } catch (cause) { setError(cause instanceof Error ? cause.message : "Ranks could not be generated."); }
        finally { setAction(null); }
    }
    async function downloadPdf() {
        if (ranked === 0 || dirty || invalid || editing || action) return;
        setAction("pdf"); setError("");
        try {
            const session = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? "{}") as { session?: { token?: string } };
            if (!session.session?.token) throw new Error("Admin session has expired. Please sign in again.");
            const response = await fetch(`${appConfig.apiUrl}${endpoints.conclave.regionResultRankListPdf(regionCode)}`, {
                headers: { Authorization: `Bearer ${session.session.token}` },
            });
            if (!response.ok) throw new Error("Region Conclave rank list could not be downloaded.");
            const url = URL.createObjectURL(await response.blob());
            const link = document.createElement("a");
            link.href = url; link.download = "region-conclave-rank-list.pdf";
            document.body.appendChild(link); link.click(); link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (cause) { setError(cause instanceof Error ? cause.message : "Rank list could not be downloaded."); }
        finally { setAction(null); }
    }
    return <section className="grid gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="text-lg font-bold text-slate-900">Region Conclave Round</h2>
                <p className="mt-1 text-sm text-slate-600">Participants advancing from the District and State Conclave rounds.</p></div>
            <Link className="rounded-lg border border-blue-600 px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                href={`${basePath}/invitation`}>Invitation Email</Link>
        </div>
        {loading ? <p className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-600" role="status">Loading Region Conclave participants...</p> : !result ?
            <p className="rounded-lg border border-red-200 bg-red-50 p-5 text-sm text-red-700" role="alert">{error || "Region Conclave data could not be loaded."}</p> : <>
            <div className="grid gap-3 sm:grid-cols-2">
                <SummaryCard label="Total Participants" value={candidates.length} />
                <SummaryCard label="Conclave marks entered" value={scored} />
            </div>
            {error && <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{error}</p>}
            {notice && <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">{notice}</p>}
            {dirty && ranked > 0 && <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">Saving changed marks will clear the generated ranks.</p>}
            <section className="grid gap-4">
                <div className="flex flex-wrap items-end justify-between gap-3">
                    <div><h3 className="text-lg font-bold text-slate-900">Conclave Rank</h3>
                        <p className="mt-1 text-sm text-slate-600">Marks are out of {fullMarks}, with up to two decimal places.</p></div>
                    <div className="flex flex-wrap gap-2">{editing ? <>
                        <button className="rounded-lg border border-blue-700 px-4 py-2.5 text-sm font-semibold text-blue-700 disabled:opacity-40" disabled={!dirty || invalid || action !== null}
                            onClick={() => void saveMarks()} type="button">{action === "marks" ? "Saving..." : "Save marks"}</button>
                        <button className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700" disabled={action !== null}
                            onClick={() => { applyResult(result!); setError(""); }} type="button">Cancel</button>
                    </> : <button className="rounded-lg border border-blue-700 px-4 py-2.5 text-sm font-semibold text-blue-700 disabled:opacity-40" disabled={!candidates.length || action !== null}
                        onClick={() => setEditing(true)} type="button">Edit marks</button>}
                        <button className="rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-300" disabled={editing || dirty || invalid || scored === 0 || action !== null}
                            onClick={() => void generateRanks()} type="button">{action === "ranks" ? "Generating..." : "Generate rank list"}</button>
                    </div>
                </div>
                {invalid && <p className="text-sm text-red-700" role="alert">Enter marks between 0 and {fullMarks}, with up to two decimal places.</p>}
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
                        <h3 className="text-base font-bold text-slate-900">Region Conclave participants <span className="font-normal text-slate-500">({candidates.length} participants)</span></h3>
                        <button className="rounded-lg border border-blue-700 px-4 py-2 text-sm font-semibold text-blue-700 disabled:cursor-not-allowed disabled:border-slate-300 disabled:text-slate-400"
                            disabled={ranked === 0 || editing || dirty || invalid || action !== null} onClick={() => void downloadPdf()} type="button">
                            {action === "pdf" ? "Downloading..." : "Download rank list (PDF)"}</button>
                    </div>
                    <div className="overflow-x-auto"><table className="w-full min-w-[960px] text-left text-sm">
                        <thead className="bg-slate-50 text-xs font-bold uppercase text-slate-600"><tr>
                            {["Conclave rank", "Application Number", "Applicant's Name", "Challenge Category", "Phone / Email", `Conclave marks / ${fullMarks}`].map((column) =>
                                <th className="px-4 py-3" key={column} scope="col">{column}</th>)}
                        </tr></thead>
                        <tbody className="divide-y divide-slate-100">{candidates.map((candidate) => {
                            const mark = marks[candidate.applicationNumber] ?? "";
                            return <tr key={candidate.applicationNumber}>
                                <td className="px-4 py-4 font-bold text-slate-900">{dirty || candidate.conclaveRank === null ? "—" : `#${candidate.conclaveRank}`}</td>
                                <td className="px-4 py-4 text-slate-700">{candidate.applicationNumber}</td>
                                <td className="px-4 py-4 font-semibold text-slate-900">{candidate.name}</td>
                                <td className="px-4 py-4 text-slate-700">{candidate.challengeCategory ?? "—"}</td>
                                <td className="px-4 py-4 text-slate-700"><span className="block">{candidate.phone || "—"}</span><span className="block break-all text-slate-500">{candidate.email || "—"}</span></td>
                                <td className="px-4 py-4"><input aria-label={`Conclave marks for ${candidate.name}`} className="h-10 w-28 rounded-lg border border-slate-300 px-3 text-right font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-50"
                                    disabled={!editing || action !== null} inputMode="decimal" maxLength={6} onChange={(event) => changeMark(candidate.applicationNumber, event.target.value)}
                                    onBlur={() => formatMark(candidate.applicationNumber)} placeholder={`0–${fullMarks}`} type="text" value={mark} /></td>
                            </tr>;
                        })}{candidates.length === 0 && <tr><td className="px-4 py-6 text-center text-slate-500" colSpan={6}>No Region Conclave participants to display yet.</td></tr>}</tbody>
                    </table></div>
                </div>
            </section>
        </>}
    </section>;
}

function regionInvitationDraft(settings: RegionSettings, mode: InvitationMode): InvitationDraft {
    const lines = [
        "Dear Applicant,", "",
        "You are invited to participate in the Region Conclave for the Eastern Region.", "",
        `Date: ${formatDate(settings.conclaveDate)}`,
        `Reporting time: ${formatTime(settings.reportingTime)}`,
        `Venue: ${settings.venue}`, "",
        "Please be ready to present your innovative proposal to the jury and experts. Bring your model or prototype, presentation, and any supporting materials.",
    ];
    if (settings.additionalInstructions?.trim()) lines.push("", "Additional instructions:", settings.additionalInstructions.trim());
    lines.push("", `For assistance, contact ${settings.contactPerson} at ${settings.contactNumber}.`, "", "Regards,", "Seva First Innovation Challenge");
    return { subject: `${mode === "test" ? "[TEST] " : ""}Invitation to Region Conclave - Eastern Region`, body: lines.join("\n") };
}

function formatInvitationDate(value: string) {
    return new Intl.DateTimeFormat("en-IN", {
        day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
        hour12: true, timeZone: "Asia/Kolkata",
    }).format(new Date(value));
}

function Invitation() {
    const [result, setResult] = useState<RegionResult | null>(null);
    const [settings, setSettings] = useState<RegionSettings | null>(null);
    const [invitationState, setInvitationState] = useState<RegionInvitationState | null>(null);
    const [draft, setDraft] = useState<InvitationDraft | null>(null);
    const [loading, setLoading] = useState(true);
    const [sending, setSending] = useState(false);
    const [error, setError] = useState("");
    useEffect(() => {
        let active = true;
        void Promise.all([
            apiClient.get<RegionResult>(endpoints.conclave.regionResult(regionCode)),
            apiClient.get<RegionSettings | null>(endpoints.conclave.regionSettings(regionCode)),
            apiClient.get<RegionInvitationState>(endpoints.conclave.regionInvitations(regionCode)),
        ]).then(([participants, configured, state]) => {
            if (!active) return;
            setResult(participants);
            setSettings(configured?.conclaveDate ? configured : null);
            setInvitationState(state);
        }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Region invitations could not be loaded."); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, []);
    const mode = invitationState?.mode ?? "test";
    const currentDraft = draft ?? (settings ? regionInvitationDraft(settings, mode) : null);
    const candidates = result?.candidates ?? [];
    const status = invitationState?.status ?? null;
    const sameAttempt = Boolean(status && currentDraft && status.deliveryMode === mode &&
        status.subject === currentDraft.subject.trim() && status.messageBody === currentDraft.body.trim() &&
        status.applicationNumbers.length === candidates.length &&
        candidates.every((candidate) => status.applicationNumbers.includes(candidate.applicationNumber)));
    const validEmails = candidates.every((candidate) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate.email?.trim() ?? ""));
    const canSend = Boolean(settings && currentDraft && candidates.length && candidates.length <= settings.capacity &&
        currentDraft.subject.trim() && currentDraft.body.trim() && !sending && !sameAttempt &&
        (mode === "test" || validEmails));
    async function send() {
        if (!canSend || !currentDraft) return;
        setSending(true);
        setError("");
        try {
            const sent = await apiClient.post<RegionInvitationStatus>(endpoints.conclave.regionSendInvitation(regionCode), {
                applicationNumbers: candidates.map((candidate) => candidate.applicationNumber),
                subject: currentDraft.subject.trim(), message: currentDraft.body.trim(), expectedMode: mode,
            });
            if (sent.deliveryMode !== mode || mode === "test" && sent.recipient !== testRecipient) {
                throw new Error("Invitation delivery mode changed. Reload before sending again.");
            }
            setInvitationState({ mode, status: sent });
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Region invitation could not be sent.");
        } finally { setSending(false); }
    }
    return <AdminShell eyebrow="" title="Region Conclave Invitation Email">
        <Link className="w-fit text-sm font-semibold text-blue-700 hover:underline" href={basePath}>← Region Conclave Dashboard</Link>
        {loading ? <p className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-600" role="status">Loading Region invitation details...</p> :
        <section className="grid gap-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
            <div><h2 className="text-lg font-bold text-slate-900">Invitation Email</h2>
                <p className="mt-1 text-sm text-slate-600">{candidates.length} Region Conclave participant{candidates.length === 1 ? "" : "s"} from the District and State Conclave rounds.</p></div>
            {status && <p className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900" role="status">
                {status.deliveryMode === "test"
                    ? `Test invitation sent only to ${status.recipient} on ${formatInvitationDate(status.sentAt)}. No participants were emailed.`
                    : `${status.deliveredCount} of ${status.selectedCount} participant invitations accepted by the email service on ${formatInvitationDate(status.sentAt)}${status.notDeliveredCount ? `; ${status.notDeliveredCount} remain unconfirmed. Previously attempted addresses are not automatically retried.` : "."}`}
            </p>}
            {!settings ? <p className="text-sm text-amber-800">Configure the <Link className="font-semibold underline" href={`${basePath}/settings`}>Region Conclave settings</Link> before sending invitations.</p> : <>
                <p className="text-sm text-slate-600">{mode === "real"
                    ? "Sending will email every Region Conclave participant at the address shown below."
                    : `The test email goes only to ${testRecipient}; participants will not receive email.`}</p>
                {candidates.length > settings.capacity && <p className="text-sm text-amber-800" role="alert">The participant count exceeds the configured capacity of {settings.capacity}.</p>}
                {mode === "real" && !validEmails && <p className="text-sm text-amber-800" role="alert">Every participant needs a valid email address before sending.</p>}
                <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Participants&apos; email addresses {mode === "test" ? "(not test recipients)" : "(invitation recipients)"}
                    <textarea className="min-h-20 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 font-normal text-slate-700" readOnly
                        value={candidates.map((candidate) => candidate.email?.trim() || "No email").join(", ")} /></label>
                {currentDraft && <>
                    <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Subject
                        <input className={inputClassName} maxLength={240} onChange={(event) => { setDraft({ ...currentDraft, subject: event.target.value }); setError(""); }} value={currentDraft.subject} /></label>
                    <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Invitation message
                        <textarea className="min-h-64 w-full rounded-lg border border-slate-200 bg-white p-3 font-normal text-slate-700" maxLength={10000}
                            onChange={(event) => { setDraft({ ...currentDraft, body: event.target.value }); setError(""); }} value={currentDraft.body} /></label>
                </>}
                {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
                <div><button className="rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                    disabled={!canSend} onClick={() => void send()} type="button">
                    {sending ? "Sending invitations..." : mode === "real" ? `Send to ${candidates.length} participant${candidates.length === 1 ? "" : "s"}` : "Send test invitation"}
                </button></div>
            </>}
            {error && !settings && <p className="text-sm text-red-700" role="alert">{error}</p>}
        </section>}
    </AdminShell>;
}

export function AdminRegionConclavePage({ view }: Readonly<{ view: View }>) {
    const allowed = useRegionAccess();
    if (!allowed) return null;
    if (view === "settings") return <Settings />;
    if (view === "invitation") return <Invitation />;
    return <Dashboard />;
}
