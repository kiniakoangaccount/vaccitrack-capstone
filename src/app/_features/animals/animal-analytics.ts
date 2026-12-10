import { DOG_BREEDS, CAT_BREEDS } from "@/lib/breed-data";
import { VACCINE_DATA } from "@/lib/vaccine-data";
import { getPurokRiskLevel } from "@/lib/purok-risk";
import type { Animal, AnimalFilters } from "@/app/_features/workspace/workspace-types";

export type AnimalOwnerGroup = {
  owner: string;
  contactNumbers: string[];
  animals: Animal[];
};

function normalizeOwnerName(value: string) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

export function getAnimalOwnerOptions(animals: Animal[]): [string, number][] {
  const owners = new Map<string, { name: string; count: number }>();
  for (const animal of animals) {
    const name = animal.owner.trim().replace(/\s+/g, " ") || "Unspecified owner";
    const key = normalizeOwnerName(name);
    const owner = owners.get(key);
    if (owner) owner.count += 1;
    else owners.set(key, { name, count: 1 });
  }
  const options: [string, number][] = Array.from(owners.values()).map(({ name, count }) => [name, count]);
  return options.sort(([a], [b]) => a.localeCompare(b));
}

export function groupAnimalsByOwner(animals: Animal[]): AnimalOwnerGroup[] {
  const groups: AnimalOwnerGroup[] = [];
  const namedGroups = new Map<string, AnimalOwnerGroup>();

  animals.forEach((animal) => {
    const owner = animal.owner.trim().replace(/\s+/g, " ");
    const key = normalizeOwnerName(owner);
    let group = key ? namedGroups.get(key) : undefined;
    if (!group) {
      group = { owner: owner || "Unspecified owner", contactNumbers: [], animals: [] };
      groups.push(group);
      if (key) namedGroups.set(key, group);
    }

    group.animals.push(animal);
    const contact = animal.contact.trim();
    if (contact && !group.contactNumbers.some((existing) => existing.toLocaleLowerCase() === contact.toLocaleLowerCase())) {
      group.contactNumbers.push(contact);
    }
  });

  return groups;
}

export function matchesAnimalFilters(animal: Animal, filters: AnimalFilters): boolean {
  const breed = animal.breed?.trim() || "Unspecified";
  const owner = animal.owner.trim() || "Unspecified owner";
  const location = animal.purok?.trim() || "Unassigned";
  const classification = animal.classification ?? "Pet";
  return (filters.breed === "All" || breed === filters.breed)
    && (filters.species === "All" || animal.species === filters.species)
    && (filters.owner === "All" || normalizeOwnerName(owner) === normalizeOwnerName(filters.owner))
    && (filters.location === "All" || location.toLocaleLowerCase().includes(filters.location.toLocaleLowerCase()))
    && (filters.classification === "All" || classification === filters.classification);
}

export function firstVaccineFor(species: string): string {
  return VACCINE_DATA.find((vaccine) => vaccine.species === "Both" || vaccine.species === species)?.name ?? "";
}

export const statusStyles: Record<Animal["status"], string> = {
  Vaccinated: "status-good",
  "Due soon": "status-warn",
  Expired: "status-overdue",
  Unvaccinated: "status-neutral",
};

export function formatDueDate(nextDueDate: string | null) {
  if (!nextDueDate) return "Not scheduled";
  return new Date(`${nextDueDate}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" });
}

export function formatVaccineDate(vaccineDate?: string | null) {
  if (!vaccineDate) return "Not vaccinated";
  return new Date(`${vaccineDate}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" });
}

export function hasVaccinationHistory(animal: Pick<Animal, "vaccinated" | "vaccineDate">): boolean {
  return animal.vaccinated || Boolean(animal.vaccineDate);
}

export function isCurrentVaccinated(animal: Pick<Animal, "vaccinated" | "vaccineDate" | "status">): boolean {
  return hasVaccinationHistory(animal) && (animal.status === "Vaccinated" || animal.status === "Due soon");
}

export function isExpiredVaccination(animal: Pick<Animal, "vaccinated" | "vaccineDate" | "status">): boolean {
  return hasVaccinationHistory(animal) && animal.status === "Expired";
}

// An animal with an owner on record is registered; a stray is recorded by the
// barangay but not registered to anyone.
export function isRegisteredAnimal(animal: Pick<Animal, "classification">): boolean {
  return (animal.classification ?? "Pet") !== "Stray";
}

// The one definition of every vaccination total shown on the dashboard, risk
// analysis, and reports. "Vaccinated" counts all current vaccinations, so it
// already includes due-soon animals; `upToDate` is the part that is not due soon.
export function summarizeVaccinationStatus(animals: Pick<Animal, "vaccinated" | "vaccineDate" | "status">[]) {
  const total = animals.length;
  const vaccinated = animals.filter(isCurrentVaccinated).length;
  const dueSoon = animals.filter((animal) => animal.status === "Due soon").length;
  return {
    total,
    vaccinated,
    upToDate: vaccinated - dueSoon,
    dueSoon,
    expired: animals.filter(isExpiredVaccination).length,
    unvaccinated: animals.filter((animal) => !hasVaccinationHistory(animal)).length,
    coverageRate: total ? Math.round((vaccinated / total) * 100) : 0,
  };
}

export function buildLocationRows(animals: Animal[]) {
  const rows = new Map<string, { location: string; dogs: number; cats: number; registered: number; notRegistered: number; total: number }>();
  for (const animal of animals) {
    const location = animal.purok?.trim() || "Unassigned";
    const row = rows.get(location) ?? { location, dogs: 0, cats: 0, registered: 0, notRegistered: 0, total: 0 };
    if (animal.species === "Dog") row.dogs += 1;
    else row.cats += 1;
    if (isRegisteredAnimal(animal)) row.registered += 1;
    else row.notRegistered += 1;
    row.total += 1;
    rows.set(location, row);
  }
  return Array.from(rows.values()).sort((a, b) => a.location.localeCompare(b.location));
}

export const AGE_GROUP_ORDER = ["Under 1 year", "1–3 years", "3–7 years", "7+ years", "Unknown"];

export const BREED_OPTIONS = [...DOG_BREEDS.map((name) => ({ name, species: "Dog" })), ...CAT_BREEDS.map((name) => ({ name, species: "Cat" }))]
  .map((breed, index) => ({ id: index + 1, name: breed.name, species: breed.species }));

export function ageGroupLabel(ageMonths?: number): string {
  if (ageMonths === undefined || ageMonths === null) return "Unknown";
  if (ageMonths < 12) return "Under 1 year";
  if (ageMonths < 36) return "1–3 years";
  if (ageMonths < 84) return "3–7 years";
  return "7+ years";
}

export function summarizeReportDimension(animals: Animal[], keyFn: (animal: Animal) => string) {
  return buildCoverageBreakdown(animals, keyFn)
    .map((row) => ({ label: row.label, count: row.total, vaccinated: row.vaccinated, rate: row.rate }));
}

export function buildCoverageBreakdown(animals: Animal[], keyFn: (animal: Animal) => string, order?: string[]) {
  const totals = new Map<string, { total: number; vaccinated: number }>();
  for (const animal of animals) {
    const key = keyFn(animal);
    const entry = totals.get(key) ?? { total: 0, vaccinated: 0 };
    entry.total += 1;
    if (isCurrentVaccinated(animal)) entry.vaccinated += 1;
    totals.set(key, entry);
  }
  const keys = order ? order.filter((key) => totals.has(key)) : Array.from(totals.keys()).sort();
  return keys.map((key) => {
    const { total, vaccinated } = totals.get(key)!;
    return { label: key, total, vaccinated, rate: total ? Math.round((vaccinated / total) * 100) : 0 };
  });
}

export function buildPurokRiskRows(animals: Animal[], purokNames: string[]) {
  return purokNames.map((purokName) => {
    const records = animals.filter((animal) => animal.purok === purokName);
    const unvaccinated = records.filter((animal) => !hasVaccinationHistory(animal)).length;
    const vaccinated = records.filter(isCurrentVaccinated).length;
    const dueSoon = records.filter((animal) => animal.status === "Due soon").length;
    const overdue = records.filter(isExpiredVaccination).length;
    const atRisk = unvaccinated + overdue;
    const notScheduled = records.filter((animal) => !animal.nextDueDate).length;
    const unvaccinatedRate = records.length ? Math.round((unvaccinated / records.length) * 100) : 0;
    const atRiskRate = records.length ? Math.round((atRisk / records.length) * 100) : 0;
    const coverageRate = records.length ? Math.round((vaccinated / records.length) * 100) : 0;
    const gapToTarget = Math.max(0, Math.ceil(records.length * 0.7) - vaccinated);
    const risk = getPurokRiskLevel(records.length, atRisk);
    return { purok: purokName, total: records.length, vaccinated, unvaccinated, overdue, atRisk, dueSoon, notScheduled, gapToTarget, coverageRate, unvaccinatedRate, atRiskRate, risk };
  });
}
