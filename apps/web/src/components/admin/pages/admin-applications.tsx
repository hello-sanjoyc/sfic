"use client";

import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  ChevronUp,
  ClipboardList,
  FileText,
  Search,
  View,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AdminShell } from "@/components/admin/common/admin-shell";
import { AUTH_STORAGE_KEY } from "@/components/auth";
import { apiClient } from "@/lib/api-client";
import { appConfig } from "@/lib/app-config";
import { endpoints } from "@/lib/endpoints";
import { juryRecommendationLabel } from "@/lib/jury-recommendation";

type ApplicationStatus =
  | "Draft"
  | "Email Verification"
  | "Evaluated"
  | "On Evaluation"
  | "Profile Completion"
  | "Proposal Submission"
  | "Submitted"
  | "Withdrawn";

type Application = {
  id: number;
  number: string;
  recommendation: string;
  review: string;
  totalScore: number | null;
  state: string;
  status: ApplicationStatus;
  title: string;
};

type SortKey = "number" | "review" | "state" | "status" | "submittedAt" | "title";
type SortDirection = "asc" | "desc";

type LocalizedText = {
  bn?: string | null;
  en?: string | null;
  hi?: string | null;
};

type AdminApplicationApiItem = {
  applicationNumber?: string | null;
  challenge?: {
    title?: LocalizedText | null;
  } | null;
  challengeCategory?: {
    name?: LocalizedText | null;
  } | null;
  documents?: unknown[];
  evaluation?: {
    level?: string;
    recommendation?: string | null;
    status?: "evaluated" | "on_evaluation";
    totalScore?: number | null;
  } | null;
  id?: number | string | null;
  participant?: {
    fullName?: string | null;
  } | null;
  proposal?: {
    proposedSolution?: string | null;
  } | null;
  state?: {
    name?: LocalizedText | null;
  } | null;
  status?: string | null;
  teamMembers?: unknown[];
};

type AdminApplicationsResponse = {
  applications: AdminApplicationApiItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
};

const columns = [
  { key: "number", label: "Number" },
  { key: "title", label: "Challenge Category" },
  { key: "state", label: "State" },
  { key: "status", label: "Status" },
  { key: "review", label: "Review" },
] satisfies { key: SortKey; label: string }[];

function isCurrentAdminSuperAdmin() {
  if (typeof window === "undefined") return false;

  try {
    const session = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? "{}") as {
      actor?: string;
      admin?: { role?: string };
    };
    const role = session.actor === "admin" ? (session.admin?.role ?? "") : "";

    return role.trim().toUpperCase().replace(/[\s-]+/g, "_") === "SUPERADMIN";
  } catch {
    return false;
  }
}

function getAdminAuthorizationHeader() {
  if (typeof window === "undefined") return "";
  try {
    const session = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) ?? "{}") as {
      actor?: string;
      session?: { token?: string };
    };
    const token = session.actor === "admin" ? session.session?.token : undefined;
    return token ? `Bearer ${token}` : "";
  } catch {
    return "";
  }
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function formatStatus(status = "draft"): ApplicationStatus {
  const labels: Record<string, ApplicationStatus> = {
    draft: "Draft",
    email_verification: "Email Verification",
    profile_completion: "Profile Completion",
    proposal_submission: "Proposal Submission",
    submitted: "Submitted",
    withdrawn: "Withdrawn",
  };

  return labels[status] ?? "Draft";
}

function statusClasses(status: ApplicationStatus) {
  if (status === "Evaluated") return "bg-emerald-100 text-emerald-800";
  if (status === "On Evaluation") return "bg-amber-100 text-amber-800";
  if (status === "Submitted") return "bg-blue-100 text-blue-700";
  if (status === "Draft") return "bg-slate-100 text-slate-600";
  if (status === "Withdrawn") return "bg-rose-50 text-rose-700";
  if (status === "Email Verification") return "bg-blue-50 text-blue-700";
  return "bg-amber-50 text-amber-700";
}

function recommendationClasses(recommendation: string) {
  if (recommendation === "Recommend") return "bg-emerald-50 text-emerald-700";
  if (recommendation === "Reject") return "bg-red-100 text-red-700";
  if (recommendation === "Review") return "bg-amber-100 text-amber-800";
  return "bg-slate-100 text-slate-600";
}

function localizedName(value?: LocalizedText | null) {
  return value?.en ?? value?.bn ?? value?.hi ?? "";
}

function formatCount(count: number, singular: string) {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

function toTableApplication(application: AdminApplicationApiItem): Application {
  const documentsCount = application.documents?.length ?? 0;
  const membersCount = application.teamMembers?.length ?? 0;
  const title =
    localizedName(application.challengeCategory?.name) ||
    localizedName(application.challenge?.title) ||
    application.proposal?.proposedSolution ||
    application.participant?.fullName ||
    "Not selected";

  return {
    id: Number(application.id ?? 0),
    number: application.applicationNumber ?? "Not assigned",
    recommendation:
      application.evaluation?.status === "evaluated"
        ? (application.evaluation.recommendation ?? "")
        : "",
    review: `${formatCount(membersCount, "member")} / ${formatCount(documentsCount, "document")}`,
    totalScore:
      application.evaluation?.status === "evaluated"
        ? (application.evaluation.totalScore ?? null)
        : null,
    state: localizedName(application.state?.name) || "Not selected",
    // A jury evaluation replaces "Submitted" with its own state.
    status:
      application.evaluation?.status === "evaluated"
        ? "Evaluated"
        : application.evaluation?.status === "on_evaluation"
          ? "On Evaluation"
          : formatStatus(application.status ?? undefined),
    title,
  };
}

function SortIcon({
  active,
  direction,
}: Readonly<{
  active: boolean;
  direction: SortDirection;
}>) {
  if (!active) return <ChevronsUpDown size={15} />;
  return direction === "asc" ? <ChevronUp size={15} /> : <ChevronDown size={15} />;
}

export function AdminApplicationsPage() {
  const [applications, setApplications] = useState<Application[]>([]);
  const [downloadingCardId, setDownloadingCardId] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [includeIncomplete, setIncludeIncomplete] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [query, setQuery] = useState("");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [sortKey, setSortKey] = useState<SortKey>("submittedAt");
  const [totalApplications, setTotalApplications] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const effectiveSearch = query.trim();
  const resultStart = totalApplications === 0 ? 0 : (page - 1) * pageSize + 1;
  const resultEnd = Math.min(page * pageSize, totalApplications);

  useEffect(() => {
    setIsSuperAdmin(isCurrentAdminSuperAdmin());
  }, []);

  useEffect(() => {
    if (effectiveSearch.length > 0 && effectiveSearch.length < 3) return;

    let isMounted = true;

    setIsLoading(true);
    setErrorMessage("");

    void apiClient
      .get<AdminApplicationsResponse>(endpoints.admin.applications, {
        query: {
          includeIncomplete: includeIncomplete ? true : undefined,
          page,
          pageSize,
          search: effectiveSearch || undefined,
          sortBy: sortKey,
          sortDirection,
        },
      })
      .then((result) => {
        if (!isMounted) return;

        setApplications(result.applications.map(toTableApplication));
        setTotalApplications(result.pagination.total);
        setTotalPages(result.pagination.totalPages);
      })
      .catch((error) => {
        if (!isMounted) return;

        setApplications([]);
        setTotalApplications(0);
        setTotalPages(1);
        setErrorMessage(
          error instanceof Error
            ? error.message
            : "Applications could not be loaded.",
        );
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [effectiveSearch, includeIncomplete, page, pageSize, sortDirection, sortKey]);

  const sortBy = (key: SortKey) => {
    setPage(1);

    if (sortKey === key) {
      setSortDirection((current) => (current === "asc" ? "desc" : "asc"));
      return;
    }

    setSortKey(key);
    setSortDirection("asc");
  };

  return (
    <AdminShell eyebrow="Screen, assign and track innovation submissions" title="Applications">
      <section className="w-full min-w-0 rounded-lg border border-slate-200 bg-white shadow-sm">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-4 border-b border-slate-200 p-3 sm:p-5">
          <div className="flex min-w-0 items-center gap-3">
            <ClipboardList className="text-blue-600" size={22} />
            <div className="min-w-0">
              <h2 className="text-lg font-black">Application Register</h2>
              <p className="text-sm text-slate-500">Current application pipeline</p>
            </div>
          </div>
          <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
            {isSuperAdmin && (
              <label className="inline-flex h-11 cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700">
                <input
                  checked={includeIncomplete}
                  className="h-4 w-4 accent-blue-600"
                  onChange={(event) => {
                    setPage(1);
                    setIncludeIncomplete(event.target.checked);
                  }}
                  type="checkbox"
                />
                Incomplete
              </label>
            )}
            <div className="flex h-11 w-full items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-500 sm:w-80 lg:w-96">
              <Search size={18} />
              <input
                aria-label="Search application register"
                className="min-w-0 flex-1 bg-transparent font-medium text-slate-700 outline-none placeholder:text-slate-500"
                onChange={(event) => {
                  setPage(1);
                  setQuery(event.target.value);
                }}
                placeholder="Search applications"
                type="search"
                value={query}
              />
            </div>
          </div>
        </div>
        <div className="hidden w-full min-w-0 overflow-x-auto overscroll-x-contain md:block">
          <table className="w-full min-w-[72rem] border-collapse text-left text-sm">
            <thead className="bg-slate-50 text-xs font-bold text-slate-500">
              <tr>
                {columns.map((column) => (
                  <th className="px-4 py-3" key={column.key}>
                    <button
                      className="inline-flex items-center gap-1 font-bold uppercase text-slate-500"
                      onClick={() => sortBy(column.key)}
                      type="button"
                    >
                      {column.label}
                      <SortIcon
                        active={sortKey === column.key}
                        direction={sortDirection}
                      />
                    </button>
                  </th>
                ))}
                <th className="px-4 py-3 uppercase text-slate-500">Score</th>
                <th className="px-4 py-3 uppercase text-slate-500">Recommendation</th>
                <th className="px-4 py-3 text-center uppercase text-slate-500">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading && (
                <tr>
                  <td className="px-4 py-8 text-center text-sm font-semibold text-slate-500" colSpan={8}>
                    Loading applications...
                  </td>
                </tr>
              )}
              {!isLoading && errorMessage && (
                <tr>
                  <td className="px-4 py-8 text-center text-sm font-semibold text-rose-600" colSpan={8}>
                    {errorMessage}
                  </td>
                </tr>
              )}
              {!isLoading && !errorMessage && applications.map((application) => (
                <tr key={application.id || application.number}>
                  <td className="px-4 py-3 font-black text-[#0b1f3a]">{application.number}</td>
                  <td className="px-4 py-3 text-slate-700">{application.title}</td>
                  <td className="px-4 py-3 text-slate-600">{application.state}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-3 py-1 text-xs font-bold ${statusClasses(application.status)}`}>
                      {application.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{application.review}</td>
                  <td className="px-4 py-3 font-black text-[#0b1f3a]">
                    {application.totalScore === null ? <span className="font-normal text-slate-400">-</span> : `${application.totalScore.toFixed(2)} / 100`}
                  </td>
                  <td className="px-4 py-3">
                    {application.recommendation ? (
                      <span className={`rounded-full px-3 py-1 text-xs font-bold ${recommendationClasses(application.recommendation)}`}>
                        {juryRecommendationLabel(application.recommendation)}
                      </span>
                    ) : (
                      <span className="text-slate-400">-</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <div className="inline-flex items-center justify-center gap-2">
                      <Link aria-label="View application" className="inline-flex items-center justify-center text-blue-600 hover:text-blue-700" href={`/admin/applications/${application.id}`}>
                        <View size={18} />
                      </Link>
                      {application.status === "Evaluated" && (
                        <button
                          aria-label="Download scoring card"
                          className="inline-flex items-center justify-center text-emerald-600 hover:text-emerald-700 disabled:opacity-40"
                          disabled={downloadingCardId === application.id}
                          onClick={async () => {
                            const authorization = getAdminAuthorizationHeader();
                            if (!authorization || downloadingCardId !== null) return;
                            setDownloadingCardId(application.id);
                            try {
                              const response = await fetch(
                                `${appConfig.apiUrl}${endpoints.admin.applicationScoringCard(application.id)}`,
                                { headers: { Authorization: authorization } },
                              );
                              if (!response.ok) throw new Error("Download failed.");
                              const blob = await response.blob();
                              triggerDownload(blob, `${application.number}-scoring-card.pdf`);
                            } catch {
                              // silently ignore
                            } finally {
                              setDownloadingCardId(null);
                            }
                          }}
                          type="button"
                        >
                          <FileText size={18} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!isLoading && !errorMessage && applications.length === 0 && (
                <tr>
                  <td className="px-4 py-8 text-center text-sm font-semibold text-slate-500" colSpan={8}>
                    No applications match your search.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="divide-y divide-slate-100 md:hidden">
          {isLoading ? (
            <p className="p-4 text-center text-sm font-semibold text-slate-500">Loading applications...</p>
          ) : errorMessage ? (
            <p className="p-4 text-center text-sm font-semibold text-rose-600">{errorMessage}</p>
          ) : applications.length === 0 ? (
            <p className="p-4 text-center text-sm font-semibold text-slate-500">No applications match your search.</p>
          ) : applications.map((application) => (
            <article className="grid min-w-0 gap-3 p-4" key={application.id || application.number}>
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="break-words text-sm font-black text-[#0b1f3a]">{application.number}</p>
                  <p className="mt-1 break-words text-sm font-semibold text-slate-700">{application.title}</p>
                </div>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${statusClasses(application.status)}`}>
                  {application.status}
                </span>
              </div>
              <dl className="grid grid-cols-1 gap-2 text-sm min-[420px]:grid-cols-2">
                <div className="min-w-0"><dt className="text-xs font-bold text-slate-500">State</dt><dd className="break-words text-slate-700">{application.state}</dd></div>
                <div className="min-w-0"><dt className="text-xs font-bold text-slate-500">Review</dt><dd className="break-words text-slate-700">{application.review}</dd></div>
                {application.totalScore !== null && (
                  <div className="min-w-0"><dt className="text-xs font-bold text-slate-500">Score</dt><dd className="break-words font-black text-[#0b1f3a]">{application.totalScore.toFixed(2)} / 100</dd></div>
                )}
                {application.recommendation && (
                  <div className="min-w-0"><dt className="text-xs font-bold text-slate-500">Recommendation</dt><dd className="break-words text-slate-700">{juryRecommendationLabel(application.recommendation)}</dd></div>
                )}
              </dl>
              <Link aria-label="View application" className="inline-flex min-h-10 items-center self-start text-blue-600 hover:text-blue-700" href={`/admin/applications/${application.id}`}>
                <View size={20} />
              </Link>
            </article>
          ))}
        </div>
        <div className="flex flex-col items-start justify-between gap-3 border-t border-slate-200 p-3 text-sm text-slate-600 sm:flex-row sm:items-center sm:p-4">
          <div className="font-semibold">
            Showing {resultStart}-{resultEnd} of {totalApplications}
          </div>
          <div className="flex w-full flex-wrap items-center justify-between gap-3 sm:w-auto sm:justify-start">
            <label className="inline-flex items-center gap-2 font-semibold">
              Rows
              <select
                className="h-9 rounded-md border border-slate-200 bg-white px-2 font-bold text-slate-700 outline-none"
                onChange={(event) => {
                  setPage(1);
                  setPageSize(Number(event.target.value));
                }}
                value={pageSize}
              >
                {[10, 25, 50, 100, 200].map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
            <div className="font-semibold">
              Page {page} of {totalPages}
            </div>
            <div className="flex items-center gap-2">
              <button
                aria-label="Previous page"
                className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                disabled={page === 1}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                type="button"
              >
                <ChevronLeft size={18} />
              </button>
              <button
                aria-label="Next page"
                className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                disabled={page === totalPages}
                onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                type="button"
              >
                <ChevronRight size={18} />
              </button>
            </div>
          </div>
        </div>
      </section>
    </AdminShell>
  );
}
