"use client";

import { Building2, FileText, Tags, User, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { JURY_SESSION_KEY, JuryShell } from "@/components/jury/common/jury-shell";
import { ParticipantCategoryBadge } from "@/components/jury/common/participant-category-badge";
import { apiClient } from "@/lib/api-client";
import { endpoints } from "@/lib/endpoints";

type CountRow = { count: number; key: string; label: string };
type CountCard = CountRow & { detail: string };

type JuryDashboardResponse = {
  cards: CountCard[];
  organisationTypes: CountRow[];
  scope: {
    categories: string[];
    district: string | null;
    scope: "Region" | "State" | "District";
    state: string;
  };
};

const dashboardRefreshMs = 60_000;

const cardStyles: Record<string, { accent: string; icon: typeof FileText }> = {
  junior: { accent: "bg-blue-50 text-blue-600", icon: Tags },
  open: { accent: "bg-emerald-50 text-emerald-600", icon: Tags },
  single: { accent: "bg-indigo-50 text-indigo-600", icon: User },
  team: { accent: "bg-orange-50 text-orange-600", icon: Users },
  totalApplications: { accent: "bg-blue-50 text-blue-600", icon: FileText },
};

// Rotating tag colors for the assigned challenge categories, since the set
// of categories (and how many) varies per jury member.
const categoryTagStyles = [
  "border-blue-200 bg-blue-50 text-blue-700",
  "border-emerald-200 bg-emerald-50 text-emerald-700",
  "border-orange-200 bg-orange-50 text-orange-700",
  "border-violet-200 bg-violet-50 text-violet-700",
  "border-rose-200 bg-rose-50 text-rose-700",
  "border-amber-200 bg-amber-50 text-amber-700",
];

function MetricCard({
  accent,
  detail,
  icon: Icon,
  highlightLabel = false,
  label,
  value,
}: {
  accent: string;
  detail: string;
  icon: typeof FileText;
  highlightLabel?: boolean;
  label: string;
  value: string;
}) {
  return (
    <div className="flex min-h-24 w-full min-w-0 items-center gap-3 rounded-lg border border-slate-200 bg-white p-3 shadow-sm sm:min-h-28 sm:gap-5 sm:p-5">
      <div className={`grid size-11 shrink-0 place-items-center rounded-full sm:size-14 ${accent}`}>
        <Icon className="size-5 sm:size-7" />
      </div>
      <div className="min-w-0">
        <p className="break-words text-xl font-black leading-tight sm:text-2xl">{value}</p>
        {highlightLabel ? (
          <div className="mt-1"><ParticipantCategoryBadge value={label} /></div>
        ) : (
          <p className="break-words text-sm font-medium leading-snug text-slate-600">{label}</p>
        )}
        <p className="mt-2 text-xs font-semibold text-slate-500">{detail}</p>
      </div>
    </div>
  );
}

function getToken() {
  try {
    const session = JSON.parse(localStorage.getItem(JURY_SESSION_KEY) ?? "{}") as { token?: string };
    return session.token ?? "";
  } catch {
    return "";
  }
}

export function JuryDashboardPage() {
  const [data, setData] = useState<JuryDashboardResponse | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let isMounted = true;

    const load = async () => {
      try {
        const result = await apiClient.get<JuryDashboardResponse>(endpoints.jury.dashboard, {
          headers: { Authorization: `Bearer ${getToken()}` },
        });
        if (!isMounted) return;
        setData(result);
        setError("");
      } catch (caught) {
        if (!isMounted) return;
        setError(caught instanceof Error ? caught.message : "The dashboard could not be loaded.");
      }
    };

    void load();
    const refreshInterval = window.setInterval(() => void load(), dashboardRefreshMs);

    return () => {
      isMounted = false;
      window.clearInterval(refreshInterval);
    };
  }, []);

  const scope = data?.scope;
  const location = scope ? (scope.district ? `${scope.district}, ${scope.state}` : scope.state) : "";

  return (
    <JuryShell eyebrow="Programme overview, review queues and operational status" title="Dashboard">
      {error && (
        <p className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-700" role="alert">
          {error}
        </p>
      )}

      {scope && (
        <div className="flex flex-wrap items-center gap-2 text-sm font-normal text-slate-600">
          <span>
            {scope.scope === "Region" ? "Showing Region Conclave participants from " : "Showing submitted applications from "}
            <span className="font-bold text-[#0b1f3a]">{location}</span>
            {scope.categories.length > 0 ? " in" : "."}
          </span>
          {scope.categories.map((category, index) => (
            <span
              className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-bold ${categoryTagStyles[index % categoryTagStyles.length]}`}
              key={category}
            >
              {category}
            </span>
          ))}
        </div>
      )}

      <section className="grid w-full min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3 sm:gap-4">
        {(data?.cards ?? []).map((card) => {
          const style = cardStyles[card.key] ?? cardStyles.totalApplications;

          return (
            <MetricCard
              accent={style.accent}
              detail={card.detail}
              icon={style.icon}
              highlightLabel={card.key === "junior" || card.key === "open"}
              key={card.key}
              label={card.label}
              value={String(card.count)}
            />
          );
        })}
      </section>

      <section className="w-full min-w-0">
        <h2 className="mb-4 text-lg font-black text-[#0b1f3a]">Organisation Type wise</h2>
        <div className="grid w-full min-w-0 grid-cols-1 gap-3 min-[480px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 sm:gap-4">
          {(data?.organisationTypes ?? []).map((row) => (
            <MetricCard
              accent="bg-slate-100 text-slate-700"
              detail="Organisation Type"
              icon={Building2}
              key={row.key}
              label={row.label}
              value={String(row.count)}
            />
          ))}
        </div>
      </section>

    </JuryShell>
  );
}
