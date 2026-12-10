import { expect, test } from "@playwright/test";
import { buildLocationRows, buildPurokRiskRows, summarizeVaccinationStatus } from "../src/app/_features/animals/animal-analytics";
import { buildReportSections } from "../src/app/_features/reports/report-sections";
import { buildSampleWorkspace } from "../src/app/_features/workspace/sample-data";
import { getSpeciesMajority } from "../src/lib/species-majority";

const { animals } = buildSampleWorkspace();
const purokNames = Array.from(new Set(animals.map((animal) => animal.purok)));

function vaccinationMetrics(range: { from: string; to: string }) {
  const report = buildReportSections({ animals, purokNames, range }).find((section) => section.id === "vaccinations");
  return new Map(report?.metrics.map((metric) => [metric.label, metric.value]));
}

test("vaccination report totals match the dashboard for any date range", () => {
  const dashboard = summarizeVaccinationStatus(animals);
  for (const range of [{ from: "2026-01-01", to: "2026-12-31" }, { from: "2020-01-01", to: "2020-01-02" }]) {
    const metrics = vaccinationMetrics(range);
    expect(metrics.get("Total animals")).toBe(dashboard.total);
    expect(metrics.get("Vaccinated (includes due soon)")).toBe(dashboard.vaccinated);
    expect(metrics.get("Due soon")).toBe(dashboard.dueSoon);
    expect(metrics.get("Expired")).toBe(dashboard.expired);
    expect(metrics.get("Unvaccinated")).toBe(dashboard.unvaccinated);
  }
});

test("status totals add up and agree with purok risk rows", () => {
  const status = summarizeVaccinationStatus(animals);
  expect(status.upToDate + status.dueSoon + status.expired + status.unvaccinated).toBe(status.total);
  const rows = buildPurokRiskRows(animals, purokNames);
  expect(rows.reduce((sum, row) => sum + row.vaccinated, 0)).toBe(status.vaccinated);
});

test("location rows split registered and not registered animals", () => {
  const rows = buildLocationRows(animals);
  expect(rows.reduce((sum, row) => sum + row.total, 0)).toBe(animals.length);
  expect(rows.every((row) => row.registered + row.notRegistered === row.total && row.dogs + row.cats === row.total)).toBe(true);
  expect(rows.reduce((sum, row) => sum + row.notRegistered, 0)).toBe(animals.filter((animal) => animal.classification === "Stray").length);
});

test("species majority picks the more common species", () => {
  expect([getSpeciesMajority(3, 1), getSpeciesMajority(1, 3), getSpeciesMajority(2, 2), getSpeciesMajority(0, 0)])
    .toEqual(["dogs", "cats", "equal", "none"]);
});
