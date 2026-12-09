export type PurokRiskLevel = "HIGH" | "MODERATE" | "LOW" | "NO DATA";

export function getPurokRiskLevel(total: number, atRisk: number): PurokRiskLevel {
  if (total <= 0) return "NO DATA";
  if (atRisk * 2 > total) return "HIGH";
  if (atRisk * 10 > total * 3) return "MODERATE";
  return "LOW";
}
