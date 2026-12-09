"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Activity, Download, FileText, PawPrint, Plus, Search, ShieldCheck, Syringe, Users, X } from "lucide-react";
import AnimalDetailPanel, { type VaccinationHistoryRow } from "@/app/_components/animals/AnimalDetailPanel";
import { updatePoundStatus, type PoundStatus } from "@/app/_features/animals/pound-actions";
import {
  ageGroupLabel,
  buildCoverageBreakdown,
  buildPurokRiskRows,
  formatVaccineDate,
  getAnimalOwnerOptions,
  groupAnimalsByOwner,
  matchesAnimalFilters,
} from "@/app/_features/animals/animal-analytics";
import { getLguAnimalDetail, createLguAnimal, type LguAnimalInput } from "./operations-actions";
import type { Animal, AnimalFilters } from "@/app/_features/workspace/workspace-types";
import AnimalFilterBuilder from "@/app/_components/workspace/AnimalFilterBuilder";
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

function csvCell(value: string | number) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const contents = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob([`\uFEFF${contents}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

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

  return (
    <div className="lgu-operations-panel">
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
        <>
          <Heading eyebrow="REPORTING" title="Animal health reports" description="Review registry and vaccination coverage, then export a CSV summary." />
          <div className="admin-operations-filters admin-report-range">
            <label>Vaccination records from<input type="date" value={range.from} onChange={(event) => setRange({ ...range, from: event.target.value })} /></label>
            <label>To<input type="date" min={range.from} value={range.to} onChange={(event) => setRange({ ...range, to: event.target.value })} /></label>
            <button className="admin-btn-primary" type="button" disabled={range.to < range.from} onClick={() => downloadCsv("vaccitrack-animal-report.csv", reportRows(animals, range.from, range.to))}><Download size={15} />Export report</button>
          </div>
          <div className="admin-stat-grid">
            <Stat icon={<PawPrint size={17} />} label="Total registered" value={animals.length} />
            <Stat icon={<Syringe size={17} />} label="Currently covered" value={statusSummary.vaccinated} />
            <Stat icon={<Activity size={17} />} label="Vaccinations in period" value={animals.filter((animal) => dateWithinRange(animal.vaccineDate, range.from, range.to)).length} />
            <Stat icon={<ShieldCheck size={17} />} label="Stray / pound records" value={animals.filter((animal) => animal.classification === "Stray").length} />
          </div>
          <CoverageTable title="Coverage by species" rows={buildCoverageBreakdown(animals, (animal) => animal.species)} />
          <CoverageTable title="Coverage by purok" rows={buildCoverageBreakdown(animals, (animal) => animal.purok, puroks.map((purok) => purok.name))} />
          <CoverageTable title="Coverage by age group" rows={buildCoverageBreakdown(animals, (animal) => ageGroupLabel(animal.age))} />
        </>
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

function CoverageTable({ title, rows }: { title: string; rows: { label: string; total: number; vaccinated: number; rate: number }[] }) {
  return <section className="admin-info-card admin-schedule-card">
    <div className="admin-info-head"><FileText size={16} /><span>{title}</span></div>
    <div className="admin-table-wrap"><table className="admin-table">
      <thead><tr><th>Group</th><th>Animals</th><th>Covered</th><th>Coverage</th></tr></thead>
      <tbody>{rows.length === 0 ? <tr><td colSpan={4} className="admin-table-empty">No data available.</td></tr> : rows.map((row) => <tr key={row.label}><td>{row.label}</td><td>{row.total}</td><td>{row.vaccinated}</td><td>{row.rate}%</td></tr>)}</tbody>
    </table></div>
  </section>;
}

function reportRows(animals: Animal[], from: string, to: string): (string | number)[][] {
  return [
    ["Animal", "Species", "Classification", "Owner", "Contact", "Purok", "Vaccination status", "Last vaccinated", "Next due", "Vaccine"],
    ...animals.map((animal) => [
      animal.name, animal.species, animal.classification ?? "Pet", animal.owner, animal.contact, animal.purok,
      animal.status, dateWithinRange(animal.vaccineDate, from, to) ? animal.vaccineDate ?? "" : "",
      animal.nextDueDate ?? "", animal.vaccineType ?? "",
    ]),
  ];
}
