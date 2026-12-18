export function ParticipantCategoryBadge({ value }: Readonly<{ value?: string | null }>) {
  const category = value?.trim() || "Not available";
  const color = category.toLowerCase() === "junior"
    ? "bg-amber-100 text-amber-900"
    : category.toLowerCase() === "open"
      ? "bg-emerald-100 text-emerald-900"
      : "bg-slate-100 text-slate-700";

  return (
    <span className={`inline-flex max-w-full rounded-md px-3 py-1.5 text-sm font-black ${color}`}>
      {category}
    </span>
  );
}
