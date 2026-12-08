const labels: Record<string, string> = {
  Recommend: "Eligible for shortlisting",
  Reject: "Not eligible and rejected",
  Review: "Under review",
};

export function juryRecommendationLabel(value: string | null | undefined) {
  return value ? (labels[value] ?? value) : "";
}
