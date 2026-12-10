import {
  AGE_GROUP_ORDER,
  ageGroupLabel,
  buildCoverageBreakdown,
  buildLocationRows,
  buildPurokRiskRows,
  formatVaccineDate,
  isRegisteredAnimal,
  summarizeVaccinationStatus,
} from "@/app/_features/animals/animal-analytics";
import type { Animal, ReportData } from "@/app/_features/workspace/workspace-types";

export type ReportRange = { from: string; to: string };

export function isDateInRange(date: string | null | undefined, range: ReportRange): boolean {
  return Boolean(date && date >= range.from && date <= range.to);
}

// Both the Staff workspace and the LGU Portal render these sections, so their
// totals cannot drift apart. `animals` is already filtered by the report
// filters. The date range only narrows the period figures and the schedule:
// every status total covers all of `animals`, matching the dashboard.
export function buildReportSections({
  animals,
  purokNames,
  range,
}: {
  animals: Animal[];
  purokNames: string[];
  range: ReportRange;
}): ReportData[] {
  const status = summarizeVaccinationStatus(animals);
  const registered = animals.filter(isRegisteredAnimal).length;
  const strays = animals.filter((animal) => !isRegisteredAnimal(animal));
  const withPins = animals.filter((animal) => animal.latitude != null && animal.longitude != null);
  const riskRows = buildPurokRiskRows(animals, purokNames);
  const givenInPeriod = animals.filter((animal) => isDateInRange(animal.vaccineDate, range));
  const dueInPeriod = animals.filter((animal) => isDateInRange(animal.nextDueDate, range));
  const scheduleInPeriod = animals.filter((animal) => isDateInRange(animal.vaccineDate, range) || isDateInRange(animal.nextDueDate, range));

  const coverageTables = [
    { title: "Coverage by species", rows: buildCoverageBreakdown(animals, (animal) => animal.species) },
    { title: "Coverage by breed", rows: buildCoverageBreakdown(animals, (animal) => animal.breed?.trim() || "Unspecified") },
    { title: "Coverage by age group", rows: buildCoverageBreakdown(animals, (animal) => ageGroupLabel(animal.age), AGE_GROUP_ORDER) },
    { title: "Coverage by vaccine type", rows: buildCoverageBreakdown(animals, (animal) => animal.vaccineType?.trim() || "Not recorded") },
  ].map(({ title, rows }) => ({
    title,
    headers: ["Group", "Animals", "Vaccinated", "Coverage"],
    rows: rows.map((row) => [row.label, row.total, row.vaccinated, `${row.rate}%`]),
    emptyMessage: "No coverage data is available.",
  }));

  return [
    {
      id: "animals",
      title: "Animal report",
      description: "Registered animals have an owner on record. Not registered animals are recorded as strays.",
      metrics: [
        { label: "Total animals", value: animals.length },
        { label: "Registered", value: registered },
        { label: "Not registered (strays)", value: animals.length - registered },
        { label: "Dogs", value: animals.filter((animal) => animal.species === "Dog").length },
        { label: "Cats", value: animals.filter((animal) => animal.species === "Cat").length },
      ],
      tables: [
        {
          title: "Registered and not registered animals by location",
          headers: ["Location", "Dogs", "Cats", "Registered", "Not registered", "Total"],
          rows: buildLocationRows(animals).map((row) => [row.location, row.dogs, row.cats, row.registered, row.notRegistered, row.total]),
          emptyMessage: "No animals are recorded for the selected location.",
        },
        {
          title: "Animal registry",
          headers: ["Animal", "Species", "Classification", "Breed", "Age (months)", "Owner", "Contact", "Purok", "Registration", "Vaccination status"],
          rows: animals.map((animal) => [
            animal.name,
            animal.species,
            animal.classification ?? "Pet",
            animal.breed || "Not recorded",
            animal.age ?? "Not recorded",
            animal.owner,
            animal.contact || "Not recorded",
            animal.purok,
            isRegisteredAnimal(animal) ? "Registered" : "Not registered",
            animal.status,
          ]),
          emptyMessage: "No animal records are available.",
        },
      ],
    },
    {
      id: "vaccinations",
      title: "Vaccination report",
      description: `Status totals cover all matching animals as of today. Period figures cover ${range.from} to ${range.to}.`,
      metrics: [
        { label: "Total animals", value: status.total },
        { label: "Vaccinated (includes due soon)", value: status.vaccinated },
        { label: "Due soon", value: status.dueSoon },
        { label: "Expired", value: status.expired },
        { label: "Unvaccinated", value: status.unvaccinated },
        { label: "Coverage", value: `${status.coverageRate}%` },
        { label: "Last vaccinated in period", value: givenInPeriod.length },
        { label: "Due in period", value: dueInPeriod.length },
      ],
      tables: [
        {
          title: "Vaccinations given or due in the selected period",
          headers: ["Animal", "Species", "Owner", "Purok", "Vaccine", "Last vaccinated", "Next due", "Status"],
          rows: scheduleInPeriod.map((animal) => [
            animal.name,
            animal.species,
            animal.owner,
            animal.purok,
            animal.vaccineType || "Not recorded",
            animal.vaccineDate ? formatVaccineDate(animal.vaccineDate) : "Not recorded",
            animal.nextDue,
            animal.status,
          ]),
          emptyMessage: "No vaccination records match this date range.",
        },
        ...coverageTables,
      ],
    },
    {
      id: "maps",
      title: "Map coverage report",
      description: "Purok-level vaccination coverage and animal locations recorded on the map.",
      metrics: [
        { label: "Puroks monitored", value: riskRows.length },
        { label: "Animals with map pins", value: withPins.length },
        { label: "Animals without map pins", value: animals.length - withPins.length },
        { label: "Total animals", value: animals.length },
      ],
      tables: [
        {
          title: "Coverage by purok",
          headers: ["Purok", "Animals", "Vaccinated", "Expired", "Unvaccinated", "Coverage", "Risk level"],
          rows: riskRows.map((row) => [row.purok, row.total, row.vaccinated, row.overdue, row.unvaccinated, `${row.coverageRate}%`, row.risk]),
          emptyMessage: "No purok coverage data is available.",
        },
        {
          title: "Animals with map pins",
          headers: ["Animal", "Species", "Purok", "Latitude", "Longitude", "Vaccination status"],
          rows: withPins.map((animal) => [
            animal.name,
            animal.species,
            animal.purok,
            animal.latitude ?? "Not recorded",
            animal.longitude ?? "Not recorded",
            animal.status,
          ]),
          emptyMessage: "No animals have map coordinates recorded.",
        },
      ],
    },
    {
      id: "pound",
      title: "Stray & pound report",
      description: "Stray animal intake, impound location, and current outcome status.",
      metrics: [
        { label: "Total strays", value: strays.length },
        { label: "In impound", value: strays.filter((animal) => animal.impoundArea).length },
        { label: "Under observation", value: strays.filter((animal) => (animal.poundStatus ?? "Under Observation") === "Under Observation").length },
        { label: "Up for adoption", value: strays.filter((animal) => animal.poundStatus === "Up for Adoption").length },
        { label: "Reclaimed", value: strays.filter((animal) => animal.poundStatus === "Reclaimed").length },
      ],
      tables: [{
        title: "Stray and pound records",
        headers: ["Animal", "Species", "Owner / contact", "Purok", "Impound area", "Pound status", "Vaccination status"],
        rows: strays.map((animal) => [
          animal.name,
          animal.species,
          `${animal.owner} / ${animal.contact || "No contact"}`,
          animal.purok,
          animal.impoundArea || "Not recorded",
          animal.poundStatus ?? "Under Observation",
          animal.status,
        ]),
        emptyMessage: "No stray or pound records are available.",
      }],
    },
  ];
}
