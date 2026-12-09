"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Activity, PawPrint, Plus, Search, ShieldCheck, Syringe, Users, X } from "lucide-react";
import AnimalDetailPanel, { type VaccinationHistoryRow } from "@/app/_components/animals/AnimalDetailPanel";
import { updatePoundStatus, type PoundStatus } from "@/app/_features/animals/pound-actions";
import {
  AGE_GROUP_ORDER,
  ageGroupLabel,
  buildCoverageBreakdown,
  buildPurokRiskRows,
  formatVaccineDate,
  getAnimalOwnerOptions,
  groupAnimalsByOwner,
  hasVaccinationHistory,
  isCurrentVaccinated,
  isExpiredVaccination,
  matchesAnimalFilters,
} from "@/app/_features/animals/animal-analytics";
import { getLguAnimalDetail, createLguAnimal, type LguAnimalInput } from "./operations-actions";
import type { Animal, AnimalFilters, ReportData, ReportId } from "@/app/_features/workspace/workspace-types";
import AnimalFilterBuilder from "@/app/_components/workspace/AnimalFilterBuilder";
import { ReportExportMenu, ReportSectionView } from "@/app/_components/workspace/VaccinationReportComponents";
import type { ManagedPurok } from "./purok-actions";
import { VACCINE_DATA, type VaccineEntry } from "@/lib/vaccine-data";
import { addMonthsToDateIso, todayLocalIso } from "@/lib/dates";

type OperationsTab = "registry" | "planning" | "reports" | "risk" | "pound" | "team";
type TeamMember = { id: string; fullName: string; username: string | null; role: string; contact: string | null; status: string };
type AnimalDetailState = { animal: Animal; history: VaccinationHistoryRow[] };

const POUND_STATUSES: PoundStatus[] = ["Under Observation", "Up for Adoption", "Reclaimed"];
const EMPTY_FILTERS: AnimalFilters = { breed: "All", species: "All", owner: "All", location: "All", classification: "All" };
const INITIAL_FORM: LguAnimalInput = {
  name: "", species: "Dog", classification: "Pet", ownerName: "", contactNumber: "", purok: "",
  sex: "", breed: "", age: "", color: "", impoundArea: "", vaccineDate: "", nextDueDate: "",
  vaccineType: VACCINE_DATA[0].name, latitude: "", longitude: "", notes: "",
};

function dateWithinRange(date: string | null | undefined, from: string, to: string) {
  return Boolean(date && date >= from && date <= to);
}

export default function OperationsPanel({
  tab,
  animals: initialAnimals,
  puroks,
  staff,
  vaccines,
}: {
  tab: OperationsTab;
  animals: Animal[];
  puroks: ManagedPurok[];
  staff: TeamMember[];
  vaccines: VaccineEntry[];
}) {
  const router = useRouter();
  const [animals, setAnimals] = useState(initialAnimals);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<AnimalFilters>(EMPTY_FILTERS);
  const [selected, setSelected] = useState<AnimalDetailState | null>(null);
  const [loadingAnimal, setLoadingAnimal] = useState(false);
  const [error, setError] = useState("");
  const [detailLoadError, setDetailLoadError] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [createForm, setCreateForm] = useState<LguAnimalInput>({ ...INITIAL_FORM, purok: puroks[0]?.name ?? "", vaccineType: vaccines[0]?.name ?? "" });
  const [saving, setSaving] = useState(false);
  const [range, setRange] = useState({ from: "2026-01-01", to: "2026-12-31" });
  const [activeReportTab, setActiveReportTab] = useState<ReportId | "all">("all");
  const [selectedReportIds, setSelectedReportIds] = useState<ReportId[]>(["animals", "vaccinations", "maps", "pound"]);
  const [reportFilters, setReportFilters] = useState<AnimalFilters>(EMPTY_FILTERS);
  const detailRequestId = useRef(0);

  const filteredAnimals = useMemo(() => {
    const text = query.trim().toLocaleLowerCase();
    return animals.filter((animal) => {
      const matchesQuery = !text || [animal.name, animal.owner, animal.purok, animal.species, animal.breed ?? ""]
        .some((value) => value.toLocaleLowerCase().includes(text));
      return matchesQuery && matchesAnimalFilters(animal, filters);
    });
  }, [animals, filters, query]);
  const animalFilterOptions = useMemo(() => ({
    breeds: Array.from(new Set(animals.map((animal) => animal.breed?.trim() || "Unspecified"))).sort((a, b) => a.localeCompare(b)),
    owners: getAnimalOwnerOptions(animals),
    locations: Array.from(new Set([
      ...puroks.map((purok) => purok.name),
      ...animals.map((animal) => animal.purok?.trim() || "Unassigned"),
    ])).sort((a, b) => a.localeCompare(b)),
  }), [animals, puroks]);
  const filteredOwnerGroups = useMemo(() => groupAnimalsByOwner(filteredAnimals), [filteredAnimals]);
  const riskRows = useMemo(() => buildPurokRiskRows(animals, puroks.map((purok) => purok.name)), [animals, puroks]);

  async function openAnimal(animal: Animal) {
    const requestId = ++detailRequestId.current;
    setError("");
    setDetailLoadError("");
    setSelected({ animal, history: [] });
    setLoadingAnimal(true);
    try {
      const result = await getLguAnimalDetail(Number(animal.id));
      if (requestId !== detailRequestId.current) return;
      if (result.error || !result.animal || !result.history) {
        setDetailLoadError(result.error ?? "Could not load animal details.");
        return;
      }
      const loadedAnimal = result.animal;
      setSelected({ animal: loadedAnimal, history: result.history });
      setAnimals((current) => current.map((item) => item.id === loadedAnimal.id ? loadedAnimal : item));
    } catch (detailError) {
      if (requestId !== detailRequestId.current) return;
      setDetailLoadError(detailError instanceof Error ? detailError.message : "Could not load animal details.");
    } finally {
      if (requestId === detailRequestId.current) setLoadingAnimal(false);
    }
  }

  function closeAnimal() {
    detailRequestId.current += 1;
    setLoadingAnimal(false);
    setDetailLoadError("");
    setSelected(null);
  }

  async function refreshSelectedAnimal() {
    if (!selected) return;
    const requestId = detailRequestId.current;
    const result = await getLguAnimalDetail(Number(selected.animal.id));
    if (requestId !== detailRequestId.current) return;
    if (result.error || !result.animal || !result.history) {
      setDetailLoadError(result.error ?? "Could not refresh animal details.");
      return;
    }
    setDetailLoadError("");
    setSelected({ animal: result.animal, history: result.history });
    setAnimals((current) => current.map((animal) => animal.id === result.animal?.id ? result.animal : animal));
  }

  async function submitNewAnimal(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSaving(true);
    try {
      const result = await createLguAnimal(createForm);
      if (result.error) {
        setError(result.error);
        return;
      }
      setShowCreateForm(false);
      setCreateForm({ ...INITIAL_FORM, purok: puroks[0]?.name ?? "", vaccineType: vaccines[0]?.name ?? "" });
      router.refresh();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not register this animal.");
    } finally {
      setSaving(false);
    }
  }

  async function changePoundStatus(animal: Animal, status: PoundStatus) {
    setError("");
    const result = await updatePoundStatus(Number(animal.id), status);
    if (result.error) {
      setError(result.error);
      return;
    }
    setAnimals((current) => current.map((entry) => entry.id === animal.id ? { ...entry, poundStatus: status } : entry));
  }

  const statusSummary = {
    total: animals.length,
    vaccinated: animals.filter((animal) => animal.status === "Vaccinated" || animal.status === "Due soon").length,
    due: animals.filter((animal) => animal.status === "Due soon").length,
    expired: animals.filter((animal) => animal.status === "Expired").length,
    unvaccinated: animals.filter((animal) => animal.status === "Unvaccinated").length,
  };

  const filteredReportAnimals = useMemo(
    () => animals.filter((animal) => matchesAnimalFilters(animal, reportFilters)),
    [animals, reportFilters],
  );
  const reportAnimals = range.to < range.from
    ? []
    : filteredReportAnimals.filter((animal) => !animal.nextDueDate || (animal.nextDueDate >= range.from && animal.nextDueDate <= range.to));
  const reportPurokNames = Array.from(new Set([
    ...animalFilterOptions.locations,
    ...filteredReportAnimals.map((animal) => animal.purok?.trim() || "Unassigned"),
  ])).filter((location) => reportFilters.location === "All"
    || location.toLocaleLowerCase().includes(reportFilters.location.toLocaleLowerCase()));
  const reportRiskRows = buildPurokRiskRows(filteredReportAnimals, reportPurokNames);
  const reportSummary = {
    total: reportAnimals.length,
    vaccinated: reportAnimals.filter(isCurrentVaccinated).length,
    unvaccinated: reportAnimals.filter((animal) => !hasVaccinationHistory(animal)).length,
    expired: reportAnimals.filter(isExpiredVaccination).length,
    impounded: reportAnimals.filter((animal) => animal.impoundArea).length,
  };
  const coverageBySpecies = buildCoverageBreakdown(reportAnimals, (animal) => animal.species);
  const coverageByBreed = buildCoverageBreakdown(reportAnimals, (animal) => animal.breed?.trim() || "Unspecified");
  const coverageByAgeGroup = buildCoverageBreakdown(reportAnimals, (animal) => ageGroupLabel(animal.age), AGE_GROUP_ORDER);
  const coverageByVaccine = buildCoverageBreakdown(reportAnimals, (animal) => animal.vaccineType?.trim() || "Not recorded");
  const coverageTables = [
    { title: "Coverage by species", rows: coverageBySpecies },
    { title: "Coverage by breed", rows: coverageByBreed },
    { title: "Coverage by age group", rows: coverageByAgeGroup },
    { title: "Coverage by vaccine type", rows: coverageByVaccine },
  ].map(({ title, rows }) => ({
    title,
    headers: ["Group", "Animals", "Vaccinated", "Coverage"],
    rows: rows.map((row) => [row.label, row.total, row.vaccinated, `${row.rate}%`]),
    emptyMessage: "No coverage data is available.",
  }));
  const allStrayAnimals = filteredReportAnimals.filter((animal) => (animal.classification ?? "Pet") === "Stray");
  const animalsWithPins = filteredReportAnimals.filter((animal) => animal.latitude != null && animal.longitude != null);
  const reportSections: ReportData[] = [
    {
      id: "animals",
      title: "Animal report",
      description: "Registered animals, owners, and identifying details.",
      metrics: [
        { label: "Total animals", value: filteredReportAnimals.length },
        { label: "Dogs", value: filteredReportAnimals.filter((animal) => animal.species === "Dog").length },
        { label: "Cats", value: filteredReportAnimals.filter((animal) => animal.species === "Cat").length },
        { label: "Strays", value: allStrayAnimals.length },
      ],
      tables: [{
        title: "Animal registry",
        headers: ["Animal", "Species", "Classification", "Breed", "Age (months)", "Owner", "Contact", "Purok", "Vaccination status"],
        rows: filteredReportAnimals.map((animal) => [
          animal.name,
          animal.species,
          animal.classification ?? "Pet",
          animal.breed || "Not recorded",
          animal.age ?? "Not recorded",
          animal.owner,
          animal.contact || "Not recorded",
          animal.purok,
          animal.status,
        ]),
        emptyMessage: "No animal records are available.",
      }],
    },
    {
      id: "vaccinations",
      title: "Vaccination report",
      description: `Vaccination schedules and coverage from ${range.from} to ${range.to}.`,
      metrics: [
        { label: "Records in range", value: reportSummary.total },
        { label: "Vaccinated", value: reportSummary.vaccinated },
        { label: "Expired", value: reportSummary.expired },
        { label: "Unvaccinated", value: reportSummary.unvaccinated },
        { label: "In impound", value: reportSummary.impounded },
        { label: "Vaccinated during period", value: filteredReportAnimals.filter((animal) => dateWithinRange(animal.vaccineDate, range.from, range.to)).length },
      ],
      tables: [
        {
          title: "Vaccination schedule",
          headers: ["Animal", "Species", "Owner", "Purok", "Vaccine", "Last vaccinated", "Next due", "Status"],
          rows: reportAnimals.map((animal) => [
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
        { label: "Puroks monitored", value: reportRiskRows.length },
        { label: "Animals with map pins", value: animalsWithPins.length },
        { label: "Animals without map pins", value: filteredReportAnimals.length - animalsWithPins.length },
        { label: "Total animals", value: filteredReportAnimals.length },
      ],
      tables: [
        {
          title: "Coverage by purok",
          headers: ["Purok", "Animals", "Vaccinated", "Expired", "Unvaccinated", "Coverage", "Risk level"],
          rows: reportRiskRows.map((row) => [row.purok, row.total, row.vaccinated, row.overdue, row.unvaccinated, `${row.coverageRate}%`, row.risk]),
          emptyMessage: "No purok coverage data is available.",
        },
        {
          title: "Animals with map pins",
          headers: ["Animal", "Species", "Purok", "Latitude", "Longitude", "Vaccination status"],
          rows: animalsWithPins.map((animal) => [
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
        { label: "Total strays", value: allStrayAnimals.length },
        { label: "Under observation", value: allStrayAnimals.filter((animal) => (animal.poundStatus ?? "Under Observation") === "Under Observation").length },
        { label: "Up for adoption", value: allStrayAnimals.filter((animal) => animal.poundStatus === "Up for Adoption").length },
        { label: "Reclaimed", value: allStrayAnimals.filter((animal) => animal.poundStatus === "Reclaimed").length },
      ],
      tables: [{
        title: "Stray and pound records",
        headers: ["Animal", "Species", "Owner / contact", "Purok", "Impound area", "Pound status", "Vaccination status"],
        rows: allStrayAnimals.map((animal) => [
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
  const visibleReports = activeReportTab === "all"
    ? reportSections
    : reportSections.filter((report) => report.id === activeReportTab);

  function printReport() {
    document.body.classList.add("printing-report", "printing-selected-reports");
    window.print();
    document.body.classList.remove("printing-selected-reports", "printing-report");
  }

  return (
    <div className={`lgu-operations-panel${tab === "reports" ? " workspace-panel" : ""}`}>
      {error && <p className="admin-form-error" role="alert">{error}</p>}

      {tab === "registry" && (
        <>
          <div className="admin-page-heading admin-operations-toolbar">
            <div>
              <p className="eyebrow">LGU WORKSPACE</p>
              <h1>Animal registry</h1>
              <p className="heading-sub">Search, review, register, and manage animal records and vaccination history.</p>
            </div>
            <button type="button" className="admin-btn-primary" onClick={() => { setError(""); setShowCreateForm((open) => !open); }}>
              {showCreateForm ? <X size={15} /> : <Plus size={15} />}{showCreateForm ? "Close form" : "Register animal"}
            </button>
          </div>
          {showCreateForm && (
            <form className="admin-purok-form admin-animal-create-form" onSubmit={submitNewAnimal}>
              <label>Animal name<input required maxLength={80} autoCapitalize="words" value={createForm.name} onChange={(event) => setCreateForm({ ...createForm, name: event.target.value })} /></label>
              <label>Species<select value={createForm.species} onChange={(event) => setCreateForm({ ...createForm, species: event.target.value, vaccineType: vaccines.find((vaccine) => vaccine.species === "Both" || vaccine.species === event.target.value)?.name ?? "" })}><option>Dog</option><option>Cat</option></select></label>
              <label>Classification<select value={createForm.classification} onChange={(event) => setCreateForm({ ...createForm, classification: event.target.value })}><option>Pet</option><option>Stray</option></select></label>
              <label>Owner name<input required maxLength={120} autoCapitalize="words" value={createForm.ownerName} onChange={(event) => setCreateForm({ ...createForm, ownerName: event.target.value })} /></label>
              <label>Contact number<input required inputMode="numeric" pattern="09[0-9]{9}" maxLength={11} placeholder="09171234567" value={createForm.contactNumber} onChange={(event) => setCreateForm({ ...createForm, contactNumber: event.target.value.replace(/\D/g, "").slice(0, 11) })} /></label>
              <label>Purok<select required value={createForm.purok} onChange={(event) => setCreateForm({ ...createForm, purok: event.target.value })}><option value="">Choose a purok</option>{puroks.map((purok) => <option key={purok.id} value={purok.name}>{purok.name}</option>)}</select></label>
              <label>Sex<select value={createForm.sex} onChange={(event) => setCreateForm({ ...createForm, sex: event.target.value })}><option value="">Not specified</option><option>Male</option><option>Female</option></select></label>
              <label>Breed<input maxLength={100} autoCapitalize="words" value={createForm.breed} onChange={(event) => setCreateForm({ ...createForm, breed: event.target.value })} /></label>
              <label>Age (months)<input type="number" min="0" max="360" value={createForm.age} onChange={(event) => setCreateForm({ ...createForm, age: event.target.value })} /></label>
              <label>Color / markings<input maxLength={60} autoCapitalize="words" value={createForm.color} onChange={(event) => setCreateForm({ ...createForm, color: event.target.value })} /></label>
              <label>Impound area<input maxLength={120} autoCapitalize="words" value={createForm.impoundArea} onChange={(event) => setCreateForm({ ...createForm, impoundArea: event.target.value })} /></label>
              <label>Last vaccination<input type="date" max={todayLocalIso()} value={createForm.vaccineDate} onChange={(event) => { const vaccineDate = event.target.value; setCreateForm((current) => ({ ...current, vaccineDate, nextDueDate: vaccineDate ? addMonthsToDateIso(vaccineDate, 12) : "" })); }} /></label>
              <label>Vaccine type<select value={createForm.vaccineType} onChange={(event) => setCreateForm({ ...createForm, vaccineType: event.target.value })}>{vaccines.filter((vaccine) => vaccine.species === "Both" || vaccine.species === createForm.species).map((vaccine) => <option key={vaccine.name}>{vaccine.name}</option>)}</select></label>
              <label>Next vaccination<input type="date" min={createForm.vaccineDate || undefined} value={createForm.nextDueDate} onChange={(event) => setCreateForm({ ...createForm, nextDueDate: event.target.value })} /></label>
              <label>Latitude<input type="number" step="any" min="-90" max="90" value={createForm.latitude} onChange={(event) => setCreateForm({ ...createForm, latitude: event.target.value })} /></label>
              <label>Longitude<input type="number" step="any" min="-180" max="180" value={createForm.longitude} onChange={(event) => setCreateForm({ ...createForm, longitude: event.target.value })} /></label>
              <label className="admin-animal-notes">Notes<textarea autoCapitalize="sentences" rows={2} maxLength={400} value={createForm.notes} onChange={(event) => setCreateForm({ ...createForm, notes: event.target.value })} /></label>
              <div className="admin-row-actions"><button className="admin-btn-primary" type="submit" disabled={saving}>{saving ? "Saving..." : "Save animal record"}</button></div>
            </form>
          )}
          <div className="admin-operations-filters">
            <label className="admin-operations-search"><Search size={15} /><input type="search" autoCapitalize="none" placeholder="Search name, owner, purok, breed..." value={query} onChange={(event) => setQuery(event.target.value)} /></label>
          </div>
          <AnimalFilterBuilder filters={filters} onChange={setFilters} breeds={animalFilterOptions.breeds} owners={animalFilterOptions.owners} locations={animalFilterOptions.locations} />
          <p className="registry-filter-count" role="status" aria-live="polite">Showing {filteredAnimals.length} of {animals.length} animals matching the search and selected filters.</p>
          {loadingAnimal && <p className="admin-muted" role="status">Loading vaccination history and photos...</p>}
          <div className="admin-table-wrap"><table className="admin-table">
            <thead><tr><th>Owner / contact</th><th>Animal</th><th>Location</th><th>Vaccination</th><th>Next due</th><th>Status</th><th>Record</th></tr></thead>
            {filteredOwnerGroups.length === 0
              ? <tbody><tr><td colSpan={7} className="admin-table-empty">No animal records match these filters.</td></tr></tbody>
              : filteredOwnerGroups.map((group) => (
                <tbody key={group.animals.map((animal) => animal.id).join("|")}>
                  {group.animals.map((animal, index) => (
                    <tr key={animal.id} className="admin-table-row">
                      {index === 0 && <td rowSpan={group.animals.length}><strong>{group.owner}</strong><small>{group.contactNumbers.join(", ") || "No contact"} · {group.animals.length} {group.animals.length === 1 ? "animal" : "animals"}</small></td>}
                      <td><button className="admin-link" type="button" onClick={() => void openAnimal(animal)}>{animal.name}</button><small>{animal.species} · {animal.classification ?? "Pet"}</small></td>
                      <td>{animal.purok}</td><td>{formatVaccineDate(animal.vaccineDate)}</td><td>{animal.nextDue}</td>
                      <td><span className={`status ${animal.status === "Vaccinated" ? "status-good" : animal.status === "Expired" ? "status-overdue" : animal.status === "Due soon" ? "status-warn" : "status-neutral"}`}><i />{animal.status}</span></td>
                      <td><button className="admin-link" type="button" onClick={() => void openAnimal(animal)}>Open record</button></td>
                    </tr>
                  ))}
                </tbody>
              ))}
          </table></div>
        </>
      )}

      {tab === "planning" && (
        <>
          <Heading eyebrow="VACCINATION FOLLOW-UP" title="Vaccination planning" description="Prioritize overdue and upcoming vaccinations across all puroks." />
          <div className="admin-stat-grid">
            <Stat icon={<PawPrint size={17} />} label="Animals in registry" value={statusSummary.total} />
            <Stat icon={<Syringe size={17} />} label="Due within 30 days" value={statusSummary.due} />
            <Stat icon={<Activity size={17} />} label="Expired vaccinations" value={statusSummary.expired} />
            <Stat icon={<ShieldCheck size={17} />} label="Never vaccinated" value={statusSummary.unvaccinated} />
          </div>
          <AnimalScheduleList title="Needs immediate action" description="Vaccinations already past their due date." records={animals.filter((animal) => animal.status === "Expired")} />
          <AnimalScheduleList title="Due within 90 days" description="Use this list to plan the next barangay vaccination drive." records={animals.filter((animal) => animal.nextDueDate && animal.nextDueDate >= todayLocalIso() && daysBetween(todayLocalIso(), animal.nextDueDate) <= 90)} />
        </>
      )}

      {tab === "reports" && (
        <div className="module-content report-module">
          <div className="module-intro">
            <div>
              <p className="eyebrow">REPORTING</p>
              <h2>Animal health reports</h2>
              <p>View separate reports for animals, vaccinations, map coverage, and stray/pound records.</p>
              <p className="report-period">Vaccination period: {range.from} to {range.to}</p>
            </div>
            <ReportExportMenu
              reports={reportSections}
              selectedReportIds={selectedReportIds}
              onSelectedReportIdsChange={setSelectedReportIds}
              rangeInvalid={range.to < range.from}
              reportPeriod={`${range.from} to ${range.to}`}
              onPrint={printReport}
            />
          </div>
          <div className="report-tabs no-print" role="group" aria-label="Report categories">
            {([
              { id: "all", label: "All reports" },
              { id: "animals", label: "Animals" },
              { id: "vaccinations", label: "Vaccinations" },
              { id: "maps", label: "Map coverage" },
              { id: "pound", label: "Stray & pound" },
            ] as { id: ReportId | "all"; label: string }[]).map((reportTab) => (
              <button
                type="button"
                aria-pressed={activeReportTab === reportTab.id}
                className={`report-tab ${activeReportTab === reportTab.id ? "selected" : ""}`}
                key={reportTab.id}
                onClick={() => setActiveReportTab(reportTab.id)}
              >
                {reportTab.label}
              </button>
            ))}
          </div>
          <div className="report-controls no-print">
            <label>Vaccination report from<input type="date" value={range.from} onChange={(event) => setRange({ ...range, from: event.target.value })} /></label>
            <label>To<input type="date" min={range.from} value={range.to} onChange={(event) => setRange({ ...range, to: event.target.value })} /></label>
          </div>
          <div className="no-print report-animal-filters">
            <AnimalFilterBuilder filters={reportFilters} onChange={setReportFilters} breeds={animalFilterOptions.breeds} owners={animalFilterOptions.owners} locations={animalFilterOptions.locations} />
          </div>
          <p className="report-filter-count no-print" role="status" aria-live="polite">
            Showing {filteredReportAnimals.length} of {animals.length} animals matching the selected filters. Owner selection includes all pets registered to that owner.
          </p>
          {range.to < range.from && (activeReportTab === "all" || activeReportTab === "vaccinations") && <p className="form-error">The end date must be on or after the start date.</p>}
          <div className="report-current-view">
            {visibleReports.map((report) => <ReportSectionView key={report.id} report={report} />)}
          </div>
          <div className="print-selected-reports">
            <header className="print-report-header">
              <div className="print-report-brand">VACCITRACK<span>Barangay Estefania · Animal Health</span></div>
              <div>
                <p className="print-report-kicker">ANIMAL HEALTH OPERATIONS</p>
                <h1>{selectedReportIds.length === 1 ? reportSections.find((report) => report.id === selectedReportIds[0])?.title : "Animal Health Reports"}</h1>
                <p>Selected sections: {reportSections.filter((report) => selectedReportIds.includes(report.id)).map((report) => report.title).join(", ")}</p>
                {selectedReportIds.includes("vaccinations") && <p>Vaccination period: {range.from} to {range.to}</p>}
              </div>
              <time>Generated {new Date().toLocaleString()}</time>
            </header>
            {reportSections.filter((report) => selectedReportIds.includes(report.id)).map((report) => <ReportSectionView key={`print-${report.id}`} report={report} />)}
            <footer className="print-report-footer">VacciTrack · Barangay Estefania · Generated {new Date().toLocaleDateString()}</footer>
          </div>
        </div>
      )}

      {tab === "risk" && (
        <>
          <Heading eyebrow="DECISION SUPPORT" title="Risk analysis by purok" description="Compare current coverage, unvaccinated animals, and overdue records." />
          <div className="admin-stat-grid">
            <Stat icon={<PawPrint size={17} />} label="Registered animals" value={statusSummary.total} />
            <Stat icon={<Syringe size={17} />} label="Covered" value={statusSummary.vaccinated} />
            <Stat icon={<Activity size={17} />} label="Expired" value={statusSummary.expired} />
            <Stat icon={<ShieldCheck size={17} />} label="Never vaccinated" value={statusSummary.unvaccinated} />
          </div>
          <div className="admin-table-wrap"><table className="admin-table">
            <thead><tr><th>Purok</th><th>Animals</th><th>Vaccinated</th><th>Unvaccinated</th><th>Expired</th><th>At risk</th><th>Risk level</th><th>To 70% target</th></tr></thead>
            <tbody>{riskRows.map((row) => <tr key={row.purok}><td><strong>{row.purok}</strong></td><td>{row.total}</td><td>{row.vaccinated} ({row.coverageRate}%)</td><td>{row.unvaccinated}</td><td>{row.overdue}</td><td>{row.atRisk} ({row.atRiskRate}%)</td><td>{row.risk}</td><td>{row.gapToTarget}</td></tr>)}</tbody>
          </table></div>
          <p className="admin-muted">At-risk share is unvaccinated plus expired records divided by registered animals. Moderate risk is above 30%; high risk is above 50%.</p>
        </>
      )}

      {tab === "pound" && (
        <>
          <Heading eyebrow="STRAY & POUND" title="Stray animal tracking" description="Track stray-animal vaccination and pound status from intake through outcome." />
          {animals.filter((animal) => animal.classification === "Stray").length === 0
            ? <div className="admin-info-card admin-muted">No stray animals are registered.</div>
            : <div className="admin-table-wrap"><table className="admin-table">
              <thead><tr><th>Animal</th><th>Owner / contact</th><th>Purok</th><th>Impound area</th><th>Vaccination</th><th>Pound status</th></tr></thead>
              <tbody>{animals.filter((animal) => animal.classification === "Stray").map((animal) => (
                <tr key={animal.id}><td><button className="admin-link" type="button" onClick={() => void openAnimal(animal)}>{animal.name}</button><small>{animal.species}</small></td><td>{animal.owner}<small>{animal.contact || "No contact"}</small></td><td>{animal.purok}</td><td>{animal.impoundArea || "—"}</td><td>{animal.status}</td>
                  <td><select className="admin-form-select" value={animal.poundStatus ?? POUND_STATUSES[0]} onChange={(event) => void changePoundStatus(animal, event.target.value as PoundStatus)}>{POUND_STATUSES.map((status) => <option key={status}>{status}</option>)}</select></td>
                </tr>
              ))}</tbody>
            </table></div>}
        </>
      )}

      {tab === "team" && (
        <>
          <Heading eyebrow="TEAM DIRECTORY" title="BHW team members" description="Review active and pending staff accounts assigned to barangay animal health operations." />
          <div className="admin-stat-grid"><Stat icon={<Users size={17} />} label="Staff accounts" value={staff.length} /></div>
          <div className="admin-table-wrap"><table className="admin-table">
            <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Contact</th><th>Status</th></tr></thead>
            <tbody>{staff.length === 0 ? <tr><td colSpan={5} className="admin-table-empty">No staff accounts found.</td></tr> : staff.map((member) => <tr key={member.id}><td><strong>{member.fullName}</strong></td><td>{member.username ? `@${member.username}` : "—"}</td><td>{member.role}</td><td>{member.contact || "—"}</td><td>{member.status}</td></tr>)}</tbody>
          </table></div>
        </>
      )}

      {selected && <AnimalDetailPanel
        key={String(selected.animal.id)}
        animal={selected.animal}
        history={selected.history}
        vaccines={vaccines.filter((vaccine) => vaccine.species === "Both" || vaccine.species === selected.animal.species).map((vaccine) => vaccine.name)}
        canManage
        isLoadingHistory={loadingAnimal}
        detailLoadError={detailLoadError}
        onClose={closeAnimal}
        onRecordAdded={() => void refreshSelectedAnimal()}
        onDeleted={(warning) => {
          setAnimals((current) => current.filter((animal) => animal.id !== selected.animal.id));
          closeAnimal();
          if (warning) setError(warning);
        }}
        onUpdated={(fields) => {
          const patch = {
            name: fields.name,
            breed: fields.breed || undefined,
            age: fields.age ? Number(fields.age) : undefined,
            sex: fields.sex || undefined,
            color: fields.color || undefined,
            owner: fields.ownerName,
            contact: fields.contactNumber,
            impoundArea: fields.impoundArea,
            notes: fields.notes || undefined,
          };
          setAnimals((current) => current.map((animal) => animal.id === selected.animal.id ? { ...animal, ...patch } : animal));
          setSelected((current) => current ? { ...current, animal: { ...current.animal, ...patch } } : current);
        }}
      />}
    </div>
  );
}

function Heading({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) {
  return <div className="admin-page-heading"><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p className="heading-sub">{description}</p></div>;
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return <article className="admin-stat-card"><span className="admin-stat-icon green">{icon}</span><p className="admin-stat-number">{value}</p><p className="admin-stat-label">{label}</p></article>;
}

function daysBetween(from: string, to: string) {
  return Math.round((new Date(`${to}T00:00:00`).getTime() - new Date(`${from}T00:00:00`).getTime()) / 86400000);
}

function AnimalScheduleList({ title, description, records }: { title: string; description: string; records: Animal[] }) {
  return <section className="admin-info-card admin-schedule-card">
    <div className="admin-info-head"><Syringe size={16} /><span>{title}</span></div>
    <p className="admin-muted">{description}</p>
    {records.length === 0 ? <p className="admin-muted">No animals in this group.</p> : <div className="admin-table-wrap"><table className="admin-table">
      <thead><tr><th>Animal</th><th>Owner</th><th>Purok</th><th>Last vaccinated</th><th>Next due</th><th>Status</th></tr></thead>
      <tbody>{records.slice().sort((a, b) => (a.nextDueDate ?? "").localeCompare(b.nextDueDate ?? "")).map((animal) => <tr key={animal.id}><td><strong>{animal.name}</strong><small>{animal.species}</small></td><td>{animal.owner}</td><td>{animal.purok}</td><td>{formatVaccineDate(animal.vaccineDate)}</td><td>{animal.nextDue}</td><td>{animal.status}</td></tr>)}</tbody>
    </table></div>}
  </section>;
}
