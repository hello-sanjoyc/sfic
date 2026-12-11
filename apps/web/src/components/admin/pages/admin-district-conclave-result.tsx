"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AdminShell } from "@/components/admin/common/admin-shell";
import { AUTH_STORAGE_KEY } from "@/components/auth";
import { apiClient } from "@/lib/api-client";
import { appConfig } from "@/lib/app-config";
import { endpoints } from "@/lib/endpoints";

type Category = "JUNIOR" | "OPEN";
type ResultCandidate = {
    applicationNumber: string;
    name: string;
    phone: string | null;
    email: string | null;
    category: Category;
    challengeCategory: string | null;
    conclaveMark: number | null;
    conclaveRank: number | null;
    stateShortlisted: boolean;
    regionShortlisted: boolean;
};
type ConclaveResult = {
    districtName: string;
    stateName: string;
    nextRound?: "state" | "region";
    sourceRound?: "screening" | "district";
    juniorAllowedForRegionalConclave: boolean;
    candidates: ResultCandidate[];
};
type Action = "marks" | "ranks" | "region" | null;

const categories: Array<{ code: Category; title: string }> = [
    { code: "JUNIOR", title: "Junior" },
    { code: "OPEN", title: "Open" },
];

function validMark(value: string): number | null {
    const trimmed = value.trim();
    if (!/^(?:\d{1,2}(?:\.\d{0,2})?|\.\d{1,2})$/.test(trimmed)) return null;
    const mark = Number(trimmed);
    return Number.isFinite(mark) && mark >= 0 && mark <= 50 ? mark : null;
}

function markInput(mark: number | null) {
    return mark === null ? "" : mark.toFixed(2);
}

function errorMessage(cause: unknown) {
    return cause instanceof Error
        ? cause.message
        : "The request could not be completed.";
}

export function AdminDistrictConclaveResultPage({
    districtId,
    stateId,
    scope = "district",
}: Readonly<{
    districtId: string;
    stateId: string;
    scope?: "district" | "state";
}>) {
    const stateMode = scope === "state";
    const scopeLabel = stateMode ? "State" : "District";
    const selectedId = stateMode ? stateId : districtId;
    const basePath = stateMode
        ? "/admin/state-conclave"
        : "/admin/district-conclave";
    const [data, setData] = useState<ConclaveResult | null>(null);
    const [marks, setMarks] = useState<Record<string, string>>({});
    const [editingMarks, setEditingMarks] = useState(false);
    const [regionSelection, setRegionSelection] = useState<string[]>([]);
    const [editingRegion, setEditingRegion] = useState(true);
    const [loading, setLoading] = useState(Boolean(selectedId));
    const [action, setAction] = useState<Action>(null);
    const [downloading, setDownloading] = useState<Category | null>(null);
    const [downloadError, setDownloadError] = useState("");
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const query = new URLSearchParams();
    if (stateId) query.set("stateId", stateId);
    if (!stateMode && districtId) query.set("districtId", districtId);
    const dashboardHref = `${basePath}${query.size ? `?${query.toString()}` : ""}`;
    const rankCardsHref = `${basePath}/rank-cards${query.size ? `?${query.toString()}` : ""}`;

    function applyResult(result: ConclaveResult) {
        setData((previous) => ({
            ...result,
            nextRound: result.nextRound ?? previous?.nextRound,
            sourceRound: result.sourceRound ?? previous?.sourceRound,
        }));
        setMarks(
            Object.fromEntries(
                result.candidates.map((candidate) => [
                    candidate.applicationNumber,
                    markInput(candidate.conclaveMark),
                ]),
            ),
        );
        setEditingMarks(false);
        const selected = result.candidates.filter((candidate) =>
            (result.nextRound ?? data?.nextRound) === "state"
                ? candidate.stateShortlisted
                : candidate.regionShortlisted,
        );
        setRegionSelection(
            selected.map((candidate) => candidate.applicationNumber),
        );
        setEditingRegion(selected.length === 0);
    }

    useEffect(() => {
        setData(null);
        setMarks({});
        setEditingMarks(false);
        setRegionSelection([]);
        setEditingRegion(true);
        setNotice("");
        setError("");
        setDownloadError("");
        if (!selectedId) {
            setLoading(false);
            return;
        }
        let mounted = true;
        setLoading(true);
        void apiClient
            .get<ConclaveResult>(
                stateMode
                    ? endpoints.conclave.stateResult(selectedId)
                    : endpoints.conclave.districtResult(selectedId),
            )
            .then((result) => {
                if (mounted) applyResult(result);
            })
            .catch((cause) => {
                if (mounted) setError(errorMessage(cause));
            })
            .finally(() => {
                if (mounted) setLoading(false);
            });
        return () => {
            mounted = false;
        };
    }, [selectedId, stateMode]);

    const candidates = data?.candidates ?? [];
    const marksDirty = candidates.some(
        (candidate) =>
            (marks[candidate.applicationNumber] ?? "") !==
            markInput(candidate.conclaveMark),
    );
    const scoredCount = candidates.filter(
        (candidate) =>
            validMark(marks[candidate.applicationNumber] ?? "") !== null,
    ).length;
    const invalidCount = candidates.filter((candidate) => {
        const value = marks[candidate.applicationNumber] ?? "";
        return value.trim() !== "" && validMark(value) === null;
    }).length;
    const rankedCount = candidates.filter(
        (candidate) => candidate.conclaveRank !== null,
    ).length;
    const nextRound =
        !stateMode && data?.nextRound === "state" ? "State" : "Region";
    const savedRegionCount = candidates.filter((candidate) =>
        nextRound === "State"
            ? candidate.stateShortlisted
            : candidate.regionShortlisted,
    ).length;
    const regionSet = new Set(regionSelection);

    function changeMark(applicationNumber: string, value: string) {
        if (!editingMarks) return;
        if (!/^\d{0,2}(?:\.\d{0,2})?$/.test(value)) return;
        if (Number.isFinite(Number(value)) && Number(value) > 50) return;
        setMarks((current) => ({ ...current, [applicationNumber]: value }));
        setNotice("");
        setError("");
    }

    function formatMark(applicationNumber: string) {
        setMarks((current) => {
            const mark = validMark(current[applicationNumber] ?? "");
            return mark === null
                ? current
                : { ...current, [applicationNumber]: markInput(mark) };
        });
    }

    function cancelMarks() {
        setMarks(
            Object.fromEntries(
                candidates.map((candidate) => [
                    candidate.applicationNumber,
                    markInput(candidate.conclaveMark),
                ]),
            ),
        );
        setEditingMarks(false);
        setError("");
        setNotice("");
    }

    function toggleRegion(applicationNumber: string) {
        if (
            nextRound === "Region" &&
            !data?.juniorAllowedForRegionalConclave &&
            candidates.find(
                (candidate) =>
                    candidate.applicationNumber === applicationNumber,
            )?.category === "JUNIOR"
        )
            return;
        setRegionSelection((current) =>
            current.includes(applicationNumber)
                ? current.filter((number) => number !== applicationNumber)
                : [...current, applicationNumber],
        );
        setNotice("");
        setError("");
    }

    async function saveMarks() {
        if (
            !selectedId ||
            !data ||
            !editingMarks ||
            !marksDirty ||
            invalidCount > 0 ||
            action
        )
            return;
        setAction("marks");
        setError("");
        setNotice("");
        try {
            const result = await apiClient.put<ConclaveResult>(
                stateMode
                    ? endpoints.conclave.stateResultMarks(selectedId)
                    : endpoints.conclave.districtResultMarks(selectedId),
                {
                    marks: candidates.map((candidate) => ({
                        applicationNumber: candidate.applicationNumber,
                        mark: validMark(
                            marks[candidate.applicationNumber] ?? "",
                        ),
                        expectedMark: candidate.conclaveMark,
                    })),
                },
            );
            applyResult(result);
            setNotice(
                "Conclave marks saved. Generate the rank lists to continue.",
            );
        } catch (cause) {
            setError(errorMessage(cause));
        } finally {
            setAction(null);
        }
    }

    async function generateRanks() {
        if (
            !selectedId ||
            !data ||
            editingMarks ||
            marksDirty ||
            invalidCount > 0 ||
            scoredCount === 0 ||
            action
        )
            return;
        setAction("ranks");
        setError("");
        setNotice("");
        try {
            const result = await apiClient.post<ConclaveResult>(
                stateMode
                    ? endpoints.conclave.stateResultRanks(selectedId)
                    : endpoints.conclave.districtResultRanks(selectedId),
            );
            applyResult(result);
            setNotice(
                "Junior and Open rank lists generated from saved Conclave marks.",
            );
        } catch (cause) {
            setError(errorMessage(cause));
        } finally {
            setAction(null);
        }
    }

    async function confirmRegionShortlist() {
        if (
            !selectedId ||
            !data ||
            editingMarks ||
            marksDirty ||
            rankedCount === 0 ||
            regionSelection.length === 0 ||
            action
        )
            return;
        setAction("region");
        setError("");
        setNotice("");
        try {
            const result = await apiClient.put<ConclaveResult>(
                stateMode
                    ? endpoints.conclave.stateRegionShortlist(selectedId)
                    : nextRound === "State"
                      ? endpoints.conclave.districtStateShortlist(selectedId)
                      : endpoints.conclave.districtRegionShortlist(selectedId),
                {
                    applicationNumbers: regionSelection,
                },
            );
            applyResult(result);
            setNotice(`${nextRound} Conclave shortlist confirmed and saved.`);
        } catch (cause) {
            setError(errorMessage(cause));
        } finally {
            setAction(null);
        }
    }

    async function downloadRankList(category: Category) {
        if (
            !selectedId ||
            downloading ||
            action ||
            editingMarks ||
            marksDirty ||
            !candidates.some(
                (candidate) =>
                    candidate.category === category &&
                    candidate.conclaveRank !== null,
            )
        )
            return;
        setDownloading(category);
        setDownloadError("");
        try {
            const session = JSON.parse(
                localStorage.getItem(AUTH_STORAGE_KEY) ?? "{}",
            ) as { session?: { token?: string } };
            if (!session.session?.token)
                throw new Error(
                    "Admin session has expired. Please sign in again.",
                );
            const slug = category === "JUNIOR" ? "junior" : "open";
            const response = await fetch(
                `${appConfig.apiUrl}${stateMode ? endpoints.conclave.stateResultRankListPdf(selectedId, slug) : endpoints.conclave.districtResultRankListPdf(selectedId, slug)}`,
                {
                    headers: {
                        Authorization: `Bearer ${session.session.token}`,
                    },
                },
            );
            if (!response.ok)
                throw new Error(
                    "Conclave rank list PDF could not be downloaded.",
                );
            const url = URL.createObjectURL(await response.blob());
            const link = document.createElement("a");
            link.href = url;
            link.download = `${scope}-${selectedId}-${slug}-conclave-rank-list.pdf`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (cause) {
            setDownloadError(errorMessage(cause));
        } finally {
            setDownloading(null);
        }
    }

    return (
        <AdminShell title={`${scopeLabel} Conclave Round`}>
            <Link
                className="text-sm font-semibold text-blue-700 hover:underline"
                href={dashboardHref}
            >
                ← {scopeLabel} Conclave Dashboard
            </Link>
            {!selectedId ? (
                <p className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-600">
                    Select a {scope} on the dashboard to view its Conclave
                    results.
                </p>
            ) : loading ? (
                <p
                    className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-600"
                    role="status"
                >
                    Loading {scopeLabel} Conclave results...
                </p>
            ) : !data ? (
                <p
                    className="rounded-lg border border-red-200 bg-red-50 p-5 text-sm text-red-700"
                    role="alert"
                >
                    {error ||
                        `${scopeLabel} Conclave results could not be loaded.`}
                </p>
            ) : (
                <div className="grid gap-5">
                    <div>
                        <h2 className="text-xl font-bold text-slate-900">
                            {data.districtName ? `${data.districtName}, ` : ""}
                            {data.stateName}
                        </h2>
                        <p className="mt-1 text-sm text-slate-600">
                            Confirmed participants in the Junior and Open
                            categories.
                        </p>
                    </div>
                    {candidates.length === 0 ? (
                        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
                            <p className="text-sm text-slate-600">
                                No candidates have been shortlisted for this{" "}
                                {scopeLabel} Conclave yet.
                            </p>
                            <Link
                                className="mt-3 inline-block text-sm font-semibold text-blue-700 underline"
                                href={rankCardsHref}
                            >
                                {stateMode && data.sourceRound === "district"
                                    ? "Go to District qualifiers"
                                    : "Go to Screening Round"}
                            </Link>
                        </div>
                    ) : (
                        <>
                            <div className="grid gap-3 sm:grid-cols-3">
                                <SummaryCard
                                    label="Shortlisted participants"
                                    value={candidates.length}
                                />
                                <SummaryCard
                                    label="Conclave marks entered"
                                    value={`${scoredCount} / ${candidates.length}`}
                                />
                                <SummaryCard
                                    label={`Selected for ${nextRound}`}
                                    value={regionSelection.length}
                                />
                            </div>
                            {error && (
                                <p
                                    className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                                    role="alert"
                                >
                                    {error}
                                </p>
                            )}
                            {downloadError && (
                                <p
                                    className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                                    role="alert"
                                >
                                    {downloadError}
                                </p>
                            )}
                            {notice && (
                                <p
                                    className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
                                    role="status"
                                >
                                    {notice}
                                </p>
                            )}
                            {marksDirty &&
                                (rankedCount > 0 || savedRegionCount > 0) && (
                                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                                        Saving changed marks will clear the
                                        generated ranks and {nextRound}{" "}
                                        shortlist. Generate ranks and confirm
                                        the selection again afterward.
                                    </p>
                                )}
                            <section className="grid gap-4">
                                <div className="flex flex-wrap items-end justify-between gap-3">
                                    <div>
                                        <h2 className="text-lg font-bold text-slate-900">
                                            Enter Conclave marks
                                        </h2>
                                        <p className="mt-1 text-sm text-slate-600">
                                            Select Edit marks to enter or change
                                            marks out of 50, with up to two
                                            decimal places. A score of zero is
                                            valid.
                                        </p>
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        {editingMarks ? (
                                            <>
                                                <button
                                                    className="rounded-lg border border-blue-700 px-4 py-2.5 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-40"
                                                    disabled={
                                                        !marksDirty ||
                                                        invalidCount > 0 ||
                                                        action !== null
                                                    }
                                                    onClick={() =>
                                                        void saveMarks()
                                                    }
                                                    type="button"
                                                >
                                                    {action === "marks"
                                                        ? "Saving marks..."
                                                        : "Save marks"}
                                                </button>
                                                <button
                                                    className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                                                    disabled={action !== null}
                                                    onClick={cancelMarks}
                                                    type="button"
                                                >
                                                    Cancel
                                                </button>
                                            </>
                                        ) : (
                                            <button
                                                className="rounded-lg border border-blue-700 px-4 py-2.5 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-40"
                                                disabled={action !== null}
                                                onClick={() =>
                                                    setEditingMarks(true)
                                                }
                                                type="button"
                                            >
                                                Edit marks
                                            </button>
                                        )}
                                        <button
                                            className="rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                                            disabled={
                                                editingMarks ||
                                                marksDirty ||
                                                scoredCount === 0 ||
                                                invalidCount > 0 ||
                                                action !== null
                                            }
                                            onClick={() => void generateRanks()}
                                            type="button"
                                        >
                                            {action === "ranks"
                                                ? "Generating ranks..."
                                                : "Generate rank lists"}
                                        </button>
                                    </div>
                                </div>
                                {invalidCount > 0 && (
                                    <p
                                        className="text-sm text-red-700"
                                        role="alert"
                                    >
                                        Enter marks between 0 and 50, with up to
                                        two decimal places.
                                    </p>
                                )}
                                {rankedCount > 0 && !marksDirty && (
                                    <p
                                        className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900"
                                        role="status"
                                    >
                                        Junior and Open rank lists generated for{" "}
                                        {rankedCount} scored participants.
                                        {rankedCount < candidates.length
                                            ? " Enter the remaining marks and regenerate to rank everyone."
                                            : ""}
                                    </p>
                                )}
                                {categories.map((category) => (
                                    <CategoryTable
                                        key={category.code}
                                        category={category}
                                        districtMode={!stateMode}
                                        juniorAllowedForRegionalConclave={
                                            data.juniorAllowedForRegionalConclave
                                        }
                                        candidates={candidates.filter(
                                            (candidate) =>
                                                candidate.category ===
                                                category.code,
                                        )}
                                        marks={marks}
                                        marksDirty={marksDirty}
                                        editingMarks={editingMarks}
                                        action={action}
                                        downloading={downloading}
                                        regionSet={regionSet}
                                        editingRegion={editingRegion}
                                        nextRound={nextRound}
                                        onMarkChange={changeMark}
                                        onMarkBlur={formatMark}
                                        onRegionToggle={toggleRegion}
                                        onDownload={downloadRankList}
                                    />
                                ))}
                            </section>
                            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                                <div className="flex flex-wrap items-start justify-between gap-4">
                                    <div>
                                        <h2 className="text-lg font-bold text-slate-900">
                                            {nextRound} Conclave shortlist
                                        </h2>
                                        <p className="mt-1 text-sm text-slate-600">
                                            Generate ranks, then select ranked
                                            participants from either category
                                            above.
                                        </p>
                                        <p className="mt-3 font-semibold text-slate-900">
                                            {regionSelection.length} participant
                                            {regionSelection.length === 1
                                                ? ""
                                                : "s"}{" "}
                                            selected
                                        </p>
                                    </div>
                                    {!editingRegion && savedRegionCount > 0 ? (
                                        <button
                                            className="rounded-lg border border-blue-700 px-4 py-2.5 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                                            disabled={
                                                action !== null ||
                                                editingMarks ||
                                                marksDirty
                                            }
                                            onClick={() =>
                                                setEditingRegion(true)
                                            }
                                            type="button"
                                        >
                                            Edit selection
                                        </button>
                                    ) : (
                                        <button
                                            className="rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                                            disabled={
                                                editingMarks ||
                                                marksDirty ||
                                                rankedCount === 0 ||
                                                regionSelection.length === 0 ||
                                                action !== null
                                            }
                                            onClick={() =>
                                                void confirmRegionShortlist()
                                            }
                                            type="button"
                                        >
                                            {action === "region"
                                                ? "Confirming..."
                                                : `Confirm ${nextRound} shortlist`}
                                        </button>
                                    )}
                                </div>
                                {regionSelection.length > 0 && (
                                    <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-200 pt-4">
                                        {regionSelection.map(
                                            (applicationNumber) => {
                                                const candidate =
                                                    candidates.find(
                                                        (item) =>
                                                            item.applicationNumber ===
                                                            applicationNumber,
                                                    );
                                                if (!candidate) return null;
                                                return (
                                                    <span
                                                        className="rounded-full bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800"
                                                        key={applicationNumber}
                                                    >
                                                        {candidate.category ===
                                                        "JUNIOR"
                                                            ? "Junior"
                                                            : "Open"}{" "}
                                                        #
                                                        {candidate.conclaveRank}{" "}
                                                        · {candidate.name}
                                                    </span>
                                                );
                                            },
                                        )}
                                    </div>
                                )}
                                {savedRegionCount > 0 && !editingRegion && (
                                    <p
                                        className="mt-4 text-sm font-semibold text-emerald-700"
                                        role="status"
                                    >
                                        {nextRound} shortlist confirmed and
                                        saved.
                                    </p>
                                )}
                            </section>
                        </>
                    )}
                </div>
            )}
        </AdminShell>
    );
}

function SummaryCard({
    label,
    value,
}: Readonly<{ label: string; value: number | string }>) {
    return (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                {label}
            </p>
            <p className="mt-2 text-2xl font-bold text-slate-900">{value}</p>
        </div>
    );
}

function CategoryTable({
    category,
    districtMode,
    juniorAllowedForRegionalConclave,
    candidates,
    marks,
    marksDirty,
    editingMarks,
    action,
    downloading,
    regionSet,
    editingRegion,
    nextRound,
    onMarkChange,
    onMarkBlur,
    onRegionToggle,
    onDownload,
}: Readonly<{
    category: { code: Category; title: string };
    districtMode: boolean;
    juniorAllowedForRegionalConclave: boolean;
    candidates: ResultCandidate[];
    marks: Record<string, string>;
    marksDirty: boolean;
    editingMarks: boolean;
    action: Action;
    downloading: Category | null;
    regionSet: Set<string>;
    editingRegion: boolean;
    nextRound: "State" | "Region";
    onMarkChange: (applicationNumber: string, value: string) => void;
    onMarkBlur: (applicationNumber: string) => void;
    onRegionToggle: (applicationNumber: string) => void;
    onDownload: (category: Category) => void;
}>) {
    const [isExpanded, setIsExpanded] = useState(false);
    const sorted = [...candidates].sort(
        (a, b) =>
            (a.conclaveRank ?? Number.MAX_SAFE_INTEGER) -
                (b.conclaveRank ?? Number.MAX_SAFE_INTEGER) ||
            a.applicationNumber.localeCompare(b.applicationNumber),
    );
    const rankedCount = candidates.filter(
        (candidate) => candidate.conclaveRank !== null,
    ).length;
    const tableId = `district-conclave-result-${category.code.toLowerCase()}`;
    return (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
                <h3>
                    <button
                        aria-controls={tableId}
                        aria-expanded={isExpanded}
                        className="flex items-center gap-3 text-left text-base font-bold text-slate-900 hover:text-blue-700"
                        onClick={() => setIsExpanded((current) => !current)}
                        type="button"
                    >
                        <ChevronDown
                            aria-hidden="true"
                            className={`h-5 w-5 shrink-0 transition-transform ${isExpanded ? "" : "-rotate-90"}`}
                        />
                        <span>
                            {category.title} category{" "}
                            <span className="font-normal text-slate-500">
                                ({candidates.length} shortlisted)
                            </span>{" "}
                            <span className="text-sm font-semibold text-blue-700">
                                · {rankedCount} ranked
                            </span>
                        </span>
                    </button>
                </h3>
                <button
                    className="rounded-lg border border-blue-700 px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:border-slate-300 disabled:text-slate-400"
                    disabled={
                        rankedCount === 0 ||
                        marksDirty ||
                        editingMarks ||
                        action !== null ||
                        downloading !== null
                    }
                    onClick={() => onDownload(category.code)}
                    type="button"
                >
                    {downloading === category.code
                        ? "Downloading..."
                        : `Download ${category.title} rank list (PDF)`}
                </button>
            </div>
            <div className="overflow-x-auto" hidden={!isExpanded} id={tableId}>
                {category.code === "JUNIOR" &&
                    nextRound === "Region" &&
                    !juniorAllowedForRegionalConclave && (
                        <p className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">
                            Junior participants are not eligible for the
                            Regional Conclave.
                        </p>
                    )}
                <table
                    className={`w-full min-w-[1120px] text-left text-sm ${districtMode ? "table-fixed" : ""}`}
                >
                    {districtMode && (
                        <colgroup>
                            <col className="w-[7%]" />
                            <col className="w-[15%]" />
                            <col className="w-[12%]" />
                            <col className="w-[23%]" />
                            <col className="w-[19%]" />
                            <col className="w-[14%]" />
                            <col className="w-[10%]" />
                        </colgroup>
                    )}
                    <thead className="bg-slate-50 text-xs font-bold uppercase text-slate-600">
                        <tr>
                            <th className="px-4 py-3" scope="col">
                                Conclave rank
                            </th>
                            <th className="px-4 py-3" scope="col">
                                Application Number
                            </th>
                            <th className="px-4 py-3" scope="col">
                                Applicant&apos;s Name
                            </th>
                            <th className="px-4 py-3" scope="col">
                                Challenge Category
                            </th>
                            <th className="px-4 py-3" scope="col">
                                Phone / Email
                            </th>
                            <th className="px-4 py-3" scope="col">
                                Conclave marks / 50
                            </th>
                            <th className="px-4 py-3 text-center" scope="col">
                                {nextRound} shortlist
                            </th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                        {sorted.map((candidate) => {
                            const mark =
                                marks[candidate.applicationNumber] ?? "";
                            const invalid =
                                mark.trim() !== "" && validMark(mark) === null;
                            return (
                                <tr key={candidate.applicationNumber}>
                                    <td className="px-4 py-4 font-bold text-slate-900">
                                        {marksDirty ||
                                        candidate.conclaveRank === null
                                            ? "—"
                                            : `#${candidate.conclaveRank}`}
                                    </td>
                                    <td className="px-4 py-4 text-slate-700">
                                        {candidate.applicationNumber}
                                    </td>
                                    <td className="break-words px-4 py-4 font-semibold text-slate-900">
                                        {candidate.name}
                                    </td>
                                    <td className="break-words px-4 py-4 text-slate-700">
                                        {candidate.challengeCategory ?? "—"}
                                    </td>
                                    <td className="px-4 py-4 text-slate-700">
                                        <span className="block">
                                            {candidate.phone || "—"}
                                        </span>
                                        <span className="block break-all text-slate-500">
                                            {candidate.email || "—"}
                                        </span>
                                    </td>
                                    <td className="px-4 py-4">
                                        <input
                                            aria-label={`Conclave marks for ${candidate.name}`}
                                            aria-invalid={invalid}
                                            className={`h-10 w-28 rounded-lg border px-3 text-right font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-50 ${invalid ? "border-red-400" : "border-slate-300"}`}
                                            disabled={
                                                !editingMarks || action !== null
                                            }
                                            inputMode="decimal"
                                            maxLength={5}
                                            onChange={(event) =>
                                                onMarkChange(
                                                    candidate.applicationNumber,
                                                    event.target.value,
                                                )
                                            }
                                            onBlur={() =>
                                                onMarkBlur(
                                                    candidate.applicationNumber,
                                                )
                                            }
                                            placeholder="0–50"
                                            type="text"
                                            value={mark}
                                        />
                                    </td>
                                    <td className="px-4 py-4 text-center">
                                        <input
                                            aria-label={`Shortlist ${candidate.name} for ${nextRound} Conclave`}
                                            checked={regionSet.has(
                                                candidate.applicationNumber,
                                            )}
                                            className="size-4 accent-blue-700"
                                            disabled={
                                                editingMarks ||
                                                marksDirty ||
                                                candidate.conclaveRank ===
                                                    null ||
                                                !editingRegion ||
                                                action !== null ||
                                                (category.code === "JUNIOR" &&
                                                    nextRound === "Region" &&
                                                    !juniorAllowedForRegionalConclave)
                                            }
                                            onChange={() =>
                                                onRegionToggle(
                                                    candidate.applicationNumber,
                                                )
                                            }
                                            type="checkbox"
                                        />
                                    </td>
                                </tr>
                            );
                        })}
                        {sorted.length === 0 && (
                            <tr>
                                <td
                                    className="px-4 py-6 text-center text-slate-500"
                                    colSpan={7}
                                >
                                    No shortlisted candidates in this category.
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
