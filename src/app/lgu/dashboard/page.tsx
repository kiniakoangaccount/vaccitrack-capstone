import { redirect } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { getLguSession, lguLogout } from "../actions";
import LguSidebarLink from "./LguSidebarLink";
import { createAdminClient } from "@/lib/supabase-admin";
import UsersPanel from "./UsersPanel";
import PendingPanel from "./PendingPanel";
import FeedbackPanel from "./FeedbackPanel";
import AuditPanel from "./AuditPanel";
import MessageHistoryPanel from "./MessageHistoryPanel";
import InvitesPanel from "./InvitesPanel";
import { createLguUser, listStaffInvites, type StaffInvite } from "./crud-actions";
import CreateUserAccountForm from "@/app/_components/workspace/CreateUserAccountForm";
import SmsTestForm from "./SmsTestForm";
import {
  ShieldCheck, Users, PawPrint, Activity, Bell,
  LogOut, MessageSquare, Clock, XCircle, ClipboardList, CalendarDays, FileText,
  UserPlus, MapPin, Menu, CalendarClock, Syringe, Home, UsersRound, CircleUserRound, X,
} from "lucide-react";
import { SmsComposer } from "@/app/_components/workspace/SmsComposer";
import AdminMapPanel from "./AdminMapPanel";
import PuroksPanel from "./PuroksPanel";
import LguProfilePicture from "./LguProfilePicture";
import { getLguProfilePictureUrl } from "./profile-picture-actions";
import AppointmentsPanel from "./AppointmentsPanel";
import VaccinesPanel from "./VaccinesPanel";
import type { ManagedPurok } from "./purok-actions";
import type { ManagedVaccine } from "./vaccine-actions";
import type { AppointmentItem } from "@/app/_features/appointments/appointment-actions";
import { purokOptions, getAnimalStatus, getVaccinationDueDate } from "@/lib/map-data";
import type { MapAnimal } from "@/app/_components/maps/LeafletMap";
import OperationsPanel from "./OperationsPanel";
import type { Animal } from "@/app/_features/workspace/workspace-types";
import { formatDueDate } from "@/app/_features/animals/animal-analytics";
import { VACCINE_DATA, type VaccineEntry } from "@/lib/vaccine-data";

type Tab = "overview" | "users" | "pending" | "feedback" | "audit" | "invites" | "map" | "puroks" | "vaccines" | "appointments" | "sms" | "messages" | "registry" | "planning" | "reports" | "risk" | "pound" | "team";

interface Profile {
  id: string;
  full_name: string;
  username: string | null;
  role: string;
  status: string;
  contact_number: string | null;
  preferred_language: "en" | "tl" | "hil";
  notify_sms: boolean;
  id_document_reference: string | null;
  created_at: string;
  archived_at: string | null;
  archived_status: string | null;
}

interface PendingProfile extends Profile {
  idDocumentUrl: string | null;
}

interface FeedbackRow {
  id: number;
  name: string | null;
  category: string;
  message: string;
  status: string;
  created_at: string;
}

export default async function LguDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const session = await getLguSession();
  if (!session) redirect("/lgu");

  const params = await searchParams;
  const tab = (params.tab ?? "overview") as Tab;

  const db = createAdminClient();
  const supaCfg = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
  let lguPictureUrl: string | null = null;
  if (supaCfg) {
    const lguPictureResult = await getLguProfilePictureUrl();
    if (lguPictureResult.error) throw new Error(lguPictureResult.error);
    lguPictureUrl = lguPictureResult.url ?? null;
  }

  // ── Live stats (always fetched for sidebar badges) ─────────
  const [totalAnimals, pendingUsers, totalUsers, feedbackNew, animalStatusRows] = supaCfg
    ? await Promise.all([
        db!.from("animals").select("id", { count: "exact", head: true }),
        db!.from("profiles").select("id", { count: "exact", head: true }).eq("status", "pending").neq("role", "client"),
        db!.from("profiles").select("id", { count: "exact", head: true }),
        db!.from("feedback").select("id", { count: "exact", head: true }).eq("status", "New"),
        tab === "overview"
          ? db!.from("animals").select("vaccinated, vaccine_date, next_due_date")
          : Promise.resolve({ data: null }),
      ])
    : [null, null, null, null, null];

  const statusRows = ((animalStatusRows?.data ?? []) as {
    vaccinated: boolean;
    vaccine_date: string | null;
    next_due_date: string | null;
  }[]);
  const registryStatusCounts = {
    vaccinated: 0,
    dueSoon: 0,
    expired: 0,
    unvaccinated: 0,
  };
  for (const row of statusRows) {
    const status = getAnimalStatus(
      Boolean(row.vaccinated),
      getVaccinationDueDate(row.vaccine_date, row.next_due_date),
      new Date(),
      row.vaccine_date,
    );
    if (status === "Vaccinated") registryStatusCounts.vaccinated += 1;
    else if (status === "Due soon") registryStatusCounts.dueSoon += 1;
    else if (status === "Expired") registryStatusCounts.expired += 1;
    else registryStatusCounts.unvaccinated += 1;
  }

  const stats = {
    animals: totalAnimals?.count ?? 0,
    pending: pendingUsers?.count ?? 0,
    users: totalUsers?.count ?? 0,
    feedback: feedbackNew?.count ?? 0,
  };
  const coverageCircumference = 2 * Math.PI * 50;
  let registryStatusOffset = 0;
  const registryStatusSegments = [
    { id: "vaccinated", count: registryStatusCounts.vaccinated },
    { id: "due-soon", count: registryStatusCounts.dueSoon },
    { id: "expired", count: registryStatusCounts.expired },
    { id: "unvaccinated", count: registryStatusCounts.unvaccinated },
  ].map((category) => {
    const length = stats.animals > 0 ? (category.count / stats.animals) * coverageCircumference : 0;
    const segment = {
      ...category,
      dashArray: `${length} ${coverageCircumference - length}`,
      dashOffset: -registryStatusOffset,
    };
    registryStatusOffset += length;
    return segment;
  });

  // ── Tab data ──────────────────────────────────────────────
  let profiles: Profile[] = [];
  let archivedProfiles: Profile[] = [];
  let pendingProfiles: PendingProfile[] = [];
  let feedbackRows: FeedbackRow[] = [];
  let invites: StaffInvite[] = [];
  let mapAnimals: MapAnimal[] = [];
  let managedPuroks: ManagedPurok[] = [];
  let managedVaccines: ManagedVaccine[] = [];
  let appointments: AppointmentItem[] = [];
  let appointmentAnimals: { id: number; name: string; ownerName: string }[] = [];
  let appointmentStaff: { id: string; fullName: string }[] = [];
  let operationsAnimals: Animal[] = [];
  let operationsPuroks: ManagedPurok[] = [];
  let operationsStaff: { id: string; fullName: string; username: string | null; role: string; contact: string | null; status: string }[] = [];
  let operationsVaccines: VaccineEntry[] = VACCINE_DATA;

  if (supaCfg && tab === "users") {
    const profileFields = "id, full_name, username, role, status, contact_number, preferred_language, notify_sms, id_document_reference, created_at, archived_at, archived_status";
    const [activeResult, archivedResult] = await Promise.all([
      db!.from("profiles")
        .select(profileFields)
        .is("archived_at", null)
        .order("created_at", { ascending: false }).limit(100),
      db!.from("profiles")
        .select(profileFields)
        .not("archived_at", "is", null)
        .order("created_at", { ascending: false }).limit(100),
    ]);
    if (activeResult.error) throw new Error(activeResult.error.message);
    if (archivedResult.error) throw new Error(archivedResult.error.message);
    profiles = (activeResult.data as Profile[]) ?? [];
    archivedProfiles = (archivedResult.data as Profile[]) ?? [];
  }

  if (supaCfg && tab === "pending") {
    const { data, error } = await db!.from("profiles")
      .select("id, full_name, username, role, status, contact_number, id_document_reference, created_at, archived_at, archived_status")
      .eq("status", "pending").is("archived_at", null).neq("role", "client").order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    pendingProfiles = await Promise.all(((data as Profile[]) ?? []).map(async (p) => {
      if (!p.id_document_reference) return { ...p, idDocumentUrl: null };
      const { data: signed } = await db!.storage.from("id-documents").createSignedUrl(p.id_document_reference, 600);
      return { ...p, idDocumentUrl: signed?.signedUrl ?? null };
    }));
  }

  if (supaCfg && tab === "feedback") {
    const { data } = await db!.from("feedback")
      .select("id, name, category, message, status, created_at")
      .order("created_at", { ascending: false }).limit(60);
    feedbackRows = (data as FeedbackRow[]) ?? [];
  }

  if (supaCfg && tab === "invites") {
    const { invites: rows } = await listStaffInvites();
    invites = rows ?? [];
  }

  if (supaCfg && tab === "map") {
    const { data } = await db!.from("animals")
      .select("id, name, species, classification, owner_name, contact_number, breed, age, vaccinated, vaccine_date, next_due_date, vaccine_type, latitude, longitude, puroks(name)");
    mapAnimals = ((data as { id: number; name: string; species: string; classification: string; owner_name: string; contact_number: string | null; breed: string | null; age: number | null; vaccinated: boolean; vaccine_date: string | null; next_due_date: string | null; vaccine_type: string | null; latitude: number | null; longitude: number | null; puroks: { name: string } | { name: string }[] | null }[]) ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      species: r.species,
      classification: r.classification,
      owner: r.owner_name,
      purok: Array.isArray(r.puroks) ? r.puroks[0]?.name ?? "Unassigned" : r.puroks?.name ?? "Unassigned",
      vaccinated: r.vaccinated,
      status: getAnimalStatus(r.vaccinated, getVaccinationDueDate(r.vaccine_date, r.next_due_date), new Date(), r.vaccine_date),
      vaccineDate: r.vaccine_date,
      nextDueDate: getVaccinationDueDate(r.vaccine_date, r.next_due_date),
      vaccineType: r.vaccine_type ?? undefined,
      breed: r.breed ?? undefined,
      age: r.age,
      contact: r.contact_number ?? "",
      latitude: r.latitude,
      longitude: r.longitude,
    }));
  }

  if (supaCfg && tab === "puroks") {
    const { data } = await db!.from("puroks").select("id, name, latitude, longitude").order("name");
    managedPuroks = ((data ?? []) as ManagedPurok[]);
  }

  if (supaCfg && (tab === "vaccines" || tab === "map")) {
    const { data, error } = await db!.from("vaccines").select("id, name, species").order("name");
    if (error) throw new Error(`Could not load vaccines: ${error.message}`);
    managedVaccines = ((data ?? []) as ManagedVaccine[]);
  }

  if (supaCfg && tab === "appointments") {
    const [appointmentResult, animalResult, staffResult] = await Promise.all([
      db!.from("appointments").select("id, animal_id, assigned_to, scheduled_date, status, notes, created_at, completion_submitted_at, owner_confirmed_at").order("scheduled_date"),
      db!.from("animals").select("id, name, owner_name").order("name"),
      db!.from("profiles").select("id, full_name").eq("role", "staff").eq("status", "active").order("full_name"),
    ]);
    if (appointmentResult.error) throw new Error(`Could not load appointments: ${appointmentResult.error.message}`);
    if (animalResult.error) throw new Error(`Could not load animals for appointment scheduling: ${animalResult.error.message}`);
    if (staffResult.error) throw new Error(`Could not load active Staff accounts: ${staffResult.error.message}`);

    appointmentAnimals = (animalResult.data ?? []).map((animal) => ({
      id: animal.id,
      name: animal.name,
      ownerName: animal.owner_name,
    }));
    appointmentStaff = (staffResult.data ?? []).map((member) => ({ id: member.id, fullName: member.full_name }));
    const animalById = new Map(appointmentAnimals.map((animal) => [animal.id, animal]));
    const staffById = new Map(appointmentStaff.map((member) => [member.id, member.fullName]));
    appointments = (appointmentResult.data ?? []).map((row) => ({
      id: row.id,
      animalId: row.animal_id,
      animalName: animalById.get(row.animal_id)?.name ?? "Unknown animal",
      ownerName: animalById.get(row.animal_id)?.ownerName ?? "—",
      assignedTo: row.assigned_to,
      assignedName: staffById.get(row.assigned_to) ?? "Unknown Staff",
      scheduledDate: row.scheduled_date,
      status: row.status as AppointmentItem["status"],
      notes: row.notes,
      createdAt: row.created_at,
      completionSubmittedAt: row.completion_submitted_at,
      ownerConfirmedAt: row.owner_confirmed_at,
      ownerCanConfirm: false,
    }));
  }

  if (supaCfg && ["registry", "planning", "reports", "risk", "pound"].includes(tab)) {
    const [{ data: animalRows, error: animalError }, { data: purokRows, error: purokError }] = await Promise.all([
      db!.from("animals")
        .select("id, name, species, classification, neutered, breed, age, sex, color, owner_name, contact_number, impound_area, vaccinated, vaccine_date, next_due_date, vaccine_type, latitude, longitude, notes, image_references, pound_status, puroks(name)")
        .order("created_at", { ascending: false }),
      db!.from("puroks").select("id, name, latitude, longitude").order("name"),
    ]);
    if (animalError) throw new Error(`Could not load animal records: ${animalError.message}`);
    if (purokError) throw new Error(`Could not load purok areas: ${purokError.message}`);
    operationsPuroks = (purokRows ?? []) as ManagedPurok[];
    operationsAnimals = ((animalRows ?? []) as {
      id: number; name: string; species: Animal["species"]; classification: Animal["classification"]; neutered: boolean | null;
      breed: string | null; age: number | null; sex: string | null; color: string | null; owner_name: string;
      contact_number: string | null; impound_area: string | null; vaccinated: boolean; vaccine_date: string | null;
      next_due_date: string | null; vaccine_type: string | null; latitude: number | null; longitude: number | null;
      notes: string | null; image_references: string[] | null; pound_status: Animal["poundStatus"];
      puroks: { name: string | null } | { name: string | null }[] | null;
    }[]).map((row) => {
      const vaccineDate = row.vaccine_date ?? null;
      const nextDueDate = getVaccinationDueDate(vaccineDate, row.next_due_date ?? null);
      const relation = row.puroks;
      const purokName = Array.isArray(relation) ? relation[0]?.name : relation?.name;
      return {
        id: row.id,
        name: row.name,
        species: row.species,
        classification: row.classification,
        neutered: row.neutered ?? undefined,
        breed: row.breed ?? undefined,
        age: row.age ?? undefined,
        sex: row.sex ?? undefined,
        color: row.color ?? undefined,
        owner: row.owner_name,
        contact: row.contact_number ?? "",
        impoundArea: row.impound_area ?? "",
        purok: purokName ?? "Unassigned",
        vaccinated: row.vaccinated,
        vaccineDate,
        nextDueDate,
        nextDue: formatDueDate(nextDueDate),
        status: getAnimalStatus(row.vaccinated, nextDueDate, new Date(), vaccineDate),
        vaccineType: row.vaccine_type ?? undefined,
        latitude: row.latitude ?? undefined,
        longitude: row.longitude ?? undefined,
        notes: row.notes ?? undefined,
        imageReferences: row.image_references ?? [],
        poundStatus: row.pound_status ?? null,
      };
    });
    if (tab === "registry") {
      const { data: vaccineRows, error: vaccineError } = await db!.from("vaccines").select("name, species").order("name");
      if (vaccineError) throw new Error(`Could not load vaccine types: ${vaccineError.message}`);
      if (vaccineRows?.length) {
        operationsVaccines = vaccineRows.flatMap((vaccine) => (
          ["Dog", "Cat", "Both"].includes(vaccine.species)
            ? [{ name: vaccine.name, species: vaccine.species as VaccineEntry["species"] }]
            : []
        ));
      }
    }
  }

  if (supaCfg && tab === "team") {
    const { data, error } = await db!.from("profiles")
      .select("id, full_name, username, role, contact_number, status")
      .eq("role", "staff")
      .order("full_name");
    if (error) throw new Error(`Could not load staff accounts: ${error.message}`);
    operationsStaff = ((data ?? []) as { id: string; full_name: string; username: string | null; role: string; contact_number: string | null; status: string }[])
      .map((member) => ({ id: member.id, fullName: member.full_name, username: member.username, role: member.role, contact: member.contact_number, status: member.status }));
  }

  const navGroups: { label: string; items: { key: Tab; label: string; icon: React.ReactNode; badge?: number }[] }[] = [
    { label: "Workspace", items: [
      { key: "overview", label: "Overview", icon: <Activity size={16} /> },
      { key: "registry", label: "Animal registry", icon: <ClipboardList size={16} />, badge: stats.animals },
      { key: "appointments", label: "Appointments", icon: <CalendarClock size={16} /> },
      { key: "planning", label: "Vaccination planning", icon: <CalendarDays size={16} /> },
      { key: "reports", label: "Reports", icon: <FileText size={16} /> },
      { key: "risk", label: "Risk analysis", icon: <ShieldCheck size={16} /> },
      { key: "map", label: "Coverage map", icon: <MapPin size={16} /> },
      { key: "pound", label: "Stray & pound", icon: <Home size={16} /> },
    ] },
    { label: "Management", items: [
      { key: "team", label: "Team directory", icon: <UsersRound size={16} /> },
      { key: "feedback", label: "Feedback", icon: <MessageSquare size={16} />, badge: stats.feedback > 0 ? stats.feedback : undefined },
      { key: "sms", label: "SMS messaging", icon: <MessageSquare size={16} /> },
      { key: "messages", label: "Sent messages", icon: <Clock size={16} /> },
    ] },
    { label: "LGU administration", items: [
      { key: "pending", label: "Pending account review", icon: <Clock size={16} />, badge: stats.pending > 0 ? stats.pending : undefined },
      { key: "users", label: "User accounts", icon: <Users size={16} />, badge: stats.users },
      { key: "invites", label: "Invite staff", icon: <UserPlus size={16} /> },
      { key: "puroks", label: "Purok areas", icon: <MapPin size={16} /> },
      { key: "vaccines", label: "Vaccine types", icon: <Syringe size={16} /> },
      { key: "audit", label: "Audit log", icon: <ShieldCheck size={16} /> },
    ] },
  ];
  const navItems = navGroups.flatMap((group) => group.items);

  return (
    <main className="app-shell admin-shell">
      <input type="checkbox" id="admin-nav-toggle" className="admin-nav-toggle-checkbox" />
      <aside className="sidebar admin-sidebar">
        <div className="brand admin-sidebar-brand">
          <span className="brand-mark brand-mark-admin"><PawPrint size={20} /></span>
          <span>VacciTrack</span>
        </div>
        <div className="workspace"><span className="workspace-dot" /> Barangay Estefania</div>
        <div className={`data-mode ${supaCfg ? "live" : "offline"}`}><span /> {supaCfg ? "Connected to Supabase" : "Not connected"}</div>
        <label htmlFor="admin-nav-toggle" className="sidebar-close" aria-label="Close navigation"><X size={18} /></label>
        <nav className="side-nav admin-sidebar-nav" aria-label="LGU workspace navigation">
          {navGroups.map((group) => (
            <section className="admin-nav-group" key={group.label}>
              <p className="nav-label admin-sidebar-label">{group.label}</p>
              {group.items.map((item) => (
                <LguSidebarLink
                  key={item.key}
                  href={`/lgu/dashboard?tab=${item.key}`}
                  aria-current={tab === item.key ? "page" : undefined}
                  className={`nav-item admin-nav-item admin-nav-link${tab === item.key ? " selected admin-nav-item-active" : ""}`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.badge !== undefined && (
                    <span className={`nav-count admin-nav-badge${item.key === "pending" ? " admin-nav-badge-warn" : ""}`}>
                      {item.badge}
                    </span>
                  )}
                </LguSidebarLink>
              ))}
            </section>
          ))}
        </nav>
      </aside>
      <label htmlFor="admin-nav-toggle" className="admin-sidebar-backdrop" aria-hidden="true" />

      <section className="content-area admin-content">
        <header className="topbar admin-topbar">
          <label htmlFor="admin-nav-toggle" className="admin-mobile-nav-toggle mobile-nav-toggle" aria-label="Open navigation"><Menu size={20} /></label>
          <div className="crumb admin-crumb">
            Operations <span>/</span> {navItems.find((n) => n.key === tab)?.label}
          </div>
          <div className="top-actions admin-topbar-actions">
            <details className="admin-alert-menu">
              <summary className="icon-button" aria-label="Review alerts">
                <Bell size={18} />
                {(stats.pending + stats.feedback) > 0 && <span className="notification-dot" />}
              </summary>
              <div className="admin-popover">
                <strong>Items to review</strong>
                {stats.pending > 0 && <a href="/lgu/dashboard?tab=pending">{stats.pending} pending account{stats.pending === 1 ? "" : "s"}</a>}
                {stats.feedback > 0 && <a href="/lgu/dashboard?tab=feedback">{stats.feedback} new feedback item{stats.feedback === 1 ? "" : "s"}</a>}
                {stats.pending === 0 && stats.feedback === 0 && <p>Nothing needs review right now.</p>}
              </div>
            </details>
            <details className="admin-profile-menu">
              <summary className="profile-button" aria-label={`Account menu for ${session.username}`}>
                <span className={`admin-avatar${lguPictureUrl ? " admin-avatar-photo" : ""}`}>
                  {lguPictureUrl ? <Image src={lguPictureUrl} alt="" width={24} height={24} /> : <CircleUserRound size={20} />}
                </span>
                <span>{session.username.slice(0, 2).toUpperCase()}</span>
              </summary>
              <div className="admin-popover">
                <strong>{session.username} · LGU official</strong>
                <a href="/lgu/dashboard?tab=overview">Account overview</a>
                <a href="/lgu/dashboard?tab=puroks">Purok settings</a>
                <a href="/lgu/dashboard?tab=vaccines">Vaccine settings</a>
                <form action={lguLogout}>
                  <button type="submit"><LogOut size={15} /> Sign out</button>
                </form>
              </div>
            </details>
          </div>
        </header>

        <div className="page-content admin-page-content workspace-page-enter" key={tab}>

          {/* ── OVERVIEW ── */}
          {tab === "overview" && (
            <>
              <div className="admin-page-heading">
                <p className="eyebrow">LGU ACCOUNT</p>
                <h1>Welcome back, {session.username}.</h1>
                <p className="heading-sub">System administration for VacciTrack — Barangay Estefania.</p>
              </div>
              <LguProfilePicture initialUrl={lguPictureUrl} disabled={!supaCfg} />

              {!supaCfg && (
                <div className="admin-warn-banner">
                  <Bell size={16} />
                  <span>Supabase service role key not configured — live stats unavailable. Add <code>SUPABASE_SERVICE_ROLE_KEY</code> to your environment.</span>
                </div>
              )}

              <div className="admin-stat-grid">
                <Link href="/lgu/dashboard?tab=users" prefetch={false} className="admin-stat-card admin-stat-hoverable admin-stat-link">
                  <span className="admin-stat-icon blue"><Users size={17} /></span>
                  <p className="admin-stat-number">{supaCfg ? stats.users : "—"}</p>
                  <p className="admin-stat-label">Registered users</p>
                </Link>
                <Link href="/lgu/dashboard?tab=registry" prefetch={false} className="admin-stat-card admin-stat-hoverable admin-stat-link">
                  <span className="admin-stat-icon green"><PawPrint size={17} /></span>
                  <p className="admin-stat-number">{supaCfg ? stats.animals : "—"}</p>
                  <p className="admin-stat-label">Animal records</p>
                </Link>
                <Link href="/lgu/dashboard?tab=pending" prefetch={false} className="admin-stat-card admin-stat-hoverable admin-stat-link">
                  <span className="admin-stat-icon amber"><Clock size={17} /></span>
                  <p className="admin-stat-number">{supaCfg ? stats.pending : "—"}</p>
                  <p className="admin-stat-label">Pending account approvals</p>
                </Link>
                <Link href="/lgu/dashboard?tab=feedback" prefetch={false} className="admin-stat-card admin-stat-hoverable admin-stat-link">
                  <span className="admin-stat-icon red"><MessageSquare size={17} /></span>
                  <p className="admin-stat-number">{supaCfg ? stats.feedback : "—"}</p>
                  <p className="admin-stat-label">New feedback items</p>
                </Link>
              </div>

              {supaCfg && (
                <section className="admin-coverage-panel admin-connect-note" aria-labelledby="admin-coverage-title">
                  <div className="admin-coverage-heading">
                    <div>
                      <p className="eyebrow">VACCINATION</p>
                      <h2 id="admin-coverage-title">Recorded vaccination status</h2>
                      <p>Breakdown of every animal on record by vaccination status.</p>
                    </div>
                    <Link href="/lgu/dashboard?tab=registry" prefetch={false} className="admin-link">View registry <span>→</span></Link>
                  </div>
                  <div className="admin-coverage-content">
                    <div className="admin-coverage-donut">
                      <svg viewBox="0 0 120 120" role="img" aria-label={`Vaccination status: ${registryStatusCounts.vaccinated} up to date, ${registryStatusCounts.dueSoon} due soon, ${registryStatusCounts.expired} expired, and ${registryStatusCounts.unvaccinated} unvaccinated out of ${stats.animals} animals on record`}>
                        <circle className="admin-coverage-track" cx="60" cy="60" r="50" />
                        {registryStatusSegments.map((segment) => (
                          <circle
                            key={segment.id}
                            className={`admin-coverage-ring ${segment.id}`}
                            cx="60"
                            cy="60"
                            r="50"
                            transform="rotate(-90 60 60)"
                            strokeDasharray={segment.dashArray}
                            strokeDashoffset={segment.dashOffset}
                          />
                        ))}
                        <text className="admin-coverage-value" x="60" y="58" textAnchor="middle">{stats.animals}</text>
                        <text className="admin-coverage-caption" x="60" y="75" textAnchor="middle">animals</text>
                      </svg>
                    </div>
                    <div className="admin-coverage-legend">
                      <div className="admin-coverage-legend-row">
                        <span className="admin-coverage-dot vaccinated" aria-hidden="true" />
                        <span>Up to date</span>
                        <strong>{registryStatusCounts.vaccinated}</strong>
                      </div>
                      <div className="admin-coverage-legend-row">
                        <span className="admin-coverage-dot due-soon" aria-hidden="true" />
                        <span>Due soon</span>
                        <strong>{registryStatusCounts.dueSoon}</strong>
                      </div>
                      <div className="admin-coverage-legend-row">
                        <span className="admin-coverage-dot expired" aria-hidden="true" />
                        <span>Expired</span>
                        <strong>{registryStatusCounts.expired}</strong>
                      </div>
                      <div className="admin-coverage-legend-row">
                        <span className="admin-coverage-dot unvaccinated" aria-hidden="true" />
                        <span>Unvaccinated</span>
                        <strong>{registryStatusCounts.unvaccinated}</strong>
                      </div>
                      <p>Vaccinated totals in risk analysis and reports count up-to-date and due-soon animals together: {registryStatusCounts.vaccinated + registryStatusCounts.dueSoon}.</p>
                    </div>
                  </div>
                </section>
              )}

              <div className="admin-quick-grid">
                <Link href="/lgu/dashboard?tab=pending" prefetch={false} className="admin-quick-card admin-quick-warn">
                  <Clock size={20} />
                  <div>
                    <strong>Pending account approvals</strong>
                    <p>{stats.pending} account{stats.pending !== 1 ? "s" : ""} awaiting review</p>
                  </div>
                  <span>Review →</span>
                </Link>
                <Link href="/lgu/dashboard?tab=feedback" prefetch={false} className="admin-quick-card admin-quick-blue">
                  <MessageSquare size={20} />
                  <div>
                    <strong>Unread feedback</strong>
                    <p>{stats.feedback} new message{stats.feedback !== 1 ? "s" : ""} from users</p>
                  </div>
                  <span>View →</span>
                </Link>
                <Link href="/lgu/dashboard?tab=audit" prefetch={false} className="admin-quick-card admin-quick-green">
                  <ShieldCheck size={20} />
                  <div>
                    <strong>Audit log</strong>
                    <p>Track all system changes and actions</p>
                  </div>
                  <span>Open →</span>
                </Link>
              </div>

              <div className="admin-info-grid">
                <div className="admin-info-card">
                  <div className="admin-info-head"><ShieldCheck size={16} /><span>Recent activity</span></div>
                  <p className="admin-muted">The audit log shows every create, update, delete, and SMS operation across the system.</p>
                  <Link href="/lgu/dashboard?tab=audit" prefetch={false} className="admin-link">View audit log <span>→</span></Link>
                </div>
                <div className="admin-info-card">
                  <div className="admin-info-head"><MessageSquare size={16} /><span>SMS messaging</span></div>
                  <p className="admin-muted">Send a custom message to one active client or clients with vaccinations due in 7 days.</p>
                  <Link href="/lgu/dashboard?tab=sms" prefetch={false} className="admin-link">Open SMS messaging <span>→</span></Link>
                </div>
              </div>
              <div className="admin-info-panel">
                <ShieldCheck size={18} />
                <div>
                  <strong>LGU account session active</strong>
                  <p>Signed in as <strong>{session.username}</strong>. Session expires in 8 hours.</p>
                </div>
              </div>
            </>
          )}

          {/* ── VACCINE TYPES ── */}
          {tab === "vaccines" && (
            <>
              <div className="admin-page-heading">
                <p className="eyebrow">REFERENCE DATA</p>
                <h1>Vaccine types</h1>
                <p className="heading-sub">Manage vaccine choices available to animal registration and vaccination records.</p>
              </div>
              {!supaCfg ? <NotConfigured /> : <VaccinesPanel initialVaccines={managedVaccines} />}
            </>
          )}

          {/* ── APPOINTMENTS ── */}
          {tab === "appointments" && (
            <>
              <div className="admin-page-heading">
                <p className="eyebrow">CLINIC WORKFLOW</p>
                <h1>Appointments</h1>
                <p className="heading-sub">Create, schedule, update, and remove vaccination appointments assigned to active Staff members.</p>
              </div>
              {!supaCfg ? <NotConfigured /> : (
                <AppointmentsPanel
                  initialAppointments={appointments}
                  animals={appointmentAnimals}
                  staff={appointmentStaff}
                />
              )}
            </>
          )}

          {/* ── USERS ── */}
          {tab === "users" && (
            <>
              <div className="admin-page-heading admin-user-heading">
                <div>
                  <p className="eyebrow">USER MANAGEMENT</p>
                  <h1>All user accounts</h1>
                  <p className="heading-sub">Edit accounts, or archive them to disable access while preserving their records. Archived accounts can be restored.</p>
                </div>
                {supaCfg && <CreateUserAccountForm createAccount={createLguUser} />}
              </div>
              {!supaCfg ? <NotConfigured /> : (
                <UsersPanel profiles={profiles} archivedProfiles={archivedProfiles} />
              )}
            </>
          )}

          {/* ── PENDING VERIFICATION ── */}
          {tab === "pending" && (
            <>
              <div className="admin-page-heading">
                <p className="eyebrow">STAFF ACCOUNT REVIEW</p>
                <h1>Pending staff accounts</h1>
                <p className="heading-sub">Review pending Staff accounts before granting access. Pet-owner accounts are activated after mobile OTP verification.</p>
              </div>
              {!supaCfg ? <NotConfigured /> : <PendingPanel profiles={pendingProfiles} />}
            </>
          )}

          {/* ── INVITE STAFF ── */}
          {tab === "invites" && (
            <>
              <div className="admin-page-heading">
                <p className="eyebrow">STAFF ONBOARDING</p>
                <h1>Invite staff</h1>
                <p className="heading-sub">Generate a role-locked Staff registration link. Each link works once and expires after 7 days; the account remains pending until approved.</p>
              </div>
              {!supaCfg ? <NotConfigured /> : <InvitesPanel invites={invites} />}
            </>
          )}

          {/* ── FEEDBACK ── */}
          {tab === "feedback" && (
            <>
              <div className="admin-page-heading">
                <p className="eyebrow">USER FEEDBACK</p>
                <h1>Feedback inbox</h1>
                <p className="heading-sub">Click the status badge to cycle New → Reviewed → Resolved. Delete to remove.</p>
              </div>
              {!supaCfg ? <NotConfigured /> : <FeedbackPanel rows={feedbackRows} />}
            </>
          )}

          {/* ── COVERAGE MAP ── */}
          {tab === "map" && (
            <>
              <div className="admin-page-heading">
                <p className="eyebrow">GEOSPATIAL COVERAGE</p>
                <h1>Barangay coverage map</h1>
                <p className="heading-sub">Every registered animal across every purok, for field planning.</p>
              </div>
              {!supaCfg ? <NotConfigured /> : <AdminMapPanel animals={mapAnimals} puroks={purokOptions} vaccines={managedVaccines} />}
            </>
          )}

          {(["registry", "planning", "reports", "risk", "pound", "team"] as Tab[]).includes(tab) && (
            <>
              {!supaCfg ? <NotConfigured /> : (
                <OperationsPanel
                  key={`${tab}-${operationsAnimals.length}`}
                  tab={tab as "registry" | "planning" | "reports" | "risk" | "pound" | "team"}
                  animals={operationsAnimals}
                  puroks={operationsPuroks}
                  staff={operationsStaff}
                  vaccines={operationsVaccines}
                />
              )}
            </>
          )}

          {tab === "puroks" && (
            <>
              <div className="admin-page-heading">
                <p className="eyebrow">AREA MANAGEMENT</p>
                <h1>Purok areas</h1>
                <p className="heading-sub">Add, edit, and remove service areas. Updates flow into the workspace coverage and vaccination reports.</p>
              </div>
              {!supaCfg ? <NotConfigured /> : <PuroksPanel initialPuroks={managedPuroks} />}
            </>
          )}

          {/* ── SMS MESSAGING ── */}
          {tab === "sms" && (
            <>
              <div className="admin-page-heading">
                <p className="eyebrow">CLIENT COMMUNICATION</p>
                <h1>SMS messaging</h1>
                <p className="heading-sub">Send SMS messages to an active client or an upcoming vaccination group.</p>
              </div>
              {!supaCfg ? <NotConfigured /> : (
                <div className="admin-communication-groups">
                  <section className="admin-communication-group">
                    <div className="admin-communication-heading">
                      <p className="eyebrow">OWNER MESSAGING</p>
                      <h2>Send messages</h2>
                      <p>Send a custom message to one client, multiple selected clients, or clients with vaccinations due in 7 days.</p>
                    </div>
                    <section className="admin-communication-card">
                      <h3>SMS</h3>
                      <SmsComposer />
                    </section>
                  </section>
                  <section className="admin-communication-group">
                    <div className="admin-communication-heading">
                      <p className="eyebrow">SUPER-ADMIN ONLY</p>
                      <h2>Test messages</h2>
                      <p>Send test messages only to phone numbers you control.</p>
                    </div>
                    <div className="admin-communication-channels">
                      <SmsTestForm />
                    </div>
                  </section>
                </div>
              )}
            </>
          )}

          {/* ── SENT MESSAGE HISTORY ── */}
          {tab === "messages" && (
            <>
              <div className="admin-page-heading">
                <p className="eyebrow">MESSAGE HISTORY</p>
                <h1>Sent messages</h1>
                <p className="heading-sub">Track recipients, subjects, delivery status, timestamps, and senders. Message content is not retained.</p>
              </div>
              {!supaCfg ? <NotConfigured /> : <MessageHistoryPanel />}
            </>
          )}

          {/* ── AUDIT LOG ── */}
          {tab === "audit" && (
            <>
              <div className="admin-page-heading">
                <p className="eyebrow">SECURITY & TRACEABILITY</p>
                <h1>Audit log</h1>
                <p className="heading-sub">Every create, update, delete, and SMS operation recorded across the system.</p>
              </div>
              {!supaCfg ? <NotConfigured /> : <AuditPanel />}
            </>
          )}

        </div>
      </section>
    </main>
  );
}

function NotConfigured() {
  return (
    <div className="admin-not-configured">
      <XCircle size={26} />
      <strong>Supabase not fully configured</strong>
      <p>Add <code>SUPABASE_SERVICE_ROLE_KEY</code> to your <code>.env.local</code> to enable live data.</p>
    </div>
  );
}
