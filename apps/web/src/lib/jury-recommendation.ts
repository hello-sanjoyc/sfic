const labels: Record<string, string> = {
  Recommend: "Qualified for next round",
  Reject: "Not qualified",
  Review: "Under review",
};

export function juryRecommendationLabel(value: string | null | undefined) {
  return value ? (labels[value] ?? value) : "";
}
