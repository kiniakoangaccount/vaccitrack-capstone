import { redirect } from "next/navigation";
import Link from "next/link";
import { getLguSession, lguLogout } from "../actions";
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
  LogOut, MessageSquare, Clock, XCircle,
  UserPlus, MapPin, Menu, CalendarClock, Syringe,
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

type Tab = "overview" | "users" | "pending" | "feedback" | "audit" | "invites" | "map" | "puroks" | "vaccines" | "appointments" | "sms" | "messages";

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

  // ── Live stats (always fetched) ───────────────────────────
  const [totalAnimals, vaccAnimals, pendingUsers, totalUsers, feedbackNew] = supaCfg
    ? await Promise.all([
        db!.from("animals").select("id", { count: "exact", head: true }),
        db!.from("animals").select("id", { count: "exact", head: true }).eq("vaccinated", true),
        db!.from("profiles").select("id", { count: "exact", head: true }).eq("status", "pending").neq("role", "client"),
        db!.from("profiles").select("id", { count: "exact", head: true }),
        db!.from("feedback").select("id", { count: "exact", head: true }).eq("status", "New"),
      ])
    : [null, null, null, null, null];

  const stats = {
    animals: totalAnimals?.count ?? 0,
    vaccinated: vaccAnimals?.count ?? 0,
    pending: pendingUsers?.count ?? 0,
    users: totalUsers?.count ?? 0,
    feedback: feedbackNew?.count ?? 0,
  };

  // ── Tab data ──────────────────────────────────────────────
  let profiles: Profile[] = [];
  let pendingProfiles: PendingProfile[] = [];
  let feedbackRows: FeedbackRow[] = [];
  let invites: StaffInvite[] = [];
  let mapAnimals: MapAnimal[] = [];
  let managedPuroks: ManagedPurok[] = [];
  let managedVaccines: ManagedVaccine[] = [];
  let appointments: AppointmentItem[] = [];
  let appointmentAnimals: { id: number; name: string; ownerName: string }[] = [];
  let appointmentStaff: { id: string; fullName: string }[] = [];

  if (supaCfg && tab === "users") {
    const { data } = await db!.from("profiles")
      .select("id, full_name, username, role, status, contact_number, preferred_language, notify_sms, id_document_reference, created_at")
      .order("created_at", { ascending: false }).limit(100);
    profiles = (data as Profile[]) ?? [];
  }

  if (supaCfg && tab === "pending") {
    const { data } = await db!.from("profiles")
      .select("id, full_name, username, role, status, contact_number, id_document_reference, created_at")
      .eq("status", "pending").neq("role", "client").order("created_at", { ascending: false });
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

  if (supaCfg && tab === "vaccines") {
    const { data, error } = await db!.from("vaccines").select("id, name, species").order("name");
    if (error) throw new Error(`Could not load vaccines: ${error.message}`);
    managedVaccines = ((data ?? []) as ManagedVaccine[]);
  }

  if (supaCfg && tab === "appointments") {
    const [appointmentResult, animalResult, staffResult] = await Promise.all([
      db!.from("appointments").select("id, animal_id, assigned_to, scheduled_date, status, notes, created_at").order("scheduled_date"),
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
    }));
  }

  const navItems: { key: Tab; label: string; icon: React.ReactNode; badge?: number }[] = [
    { key: "overview",  label: "Overview",             icon: <Activity size={16} /> },
    { key: "users",     label: "User accounts",        icon: <Users size={16} />,          badge: stats.users },
    { key: "pending",   label: "Pending account review", icon: <Clock size={16} />,        badge: stats.pending > 0 ? stats.pending : undefined },
    { key: "invites",   label: "Invite staff",         icon: <UserPlus size={16} /> },
    { key: "feedback",  label: "Feedback",             icon: <MessageSquare size={16} />,  badge: stats.feedback > 0 ? stats.feedback : undefined },
    { key: "sms",       label: "SMS messaging",         icon: <MessageSquare size={16} /> },
    { key: "messages",  label: "Sent messages",         icon: <Clock size={16} /> },
    { key: "map",       label: "Coverage map",         icon: <MapPin size={16} /> },
    { key: "puroks",    label: "Purok areas",           icon: <MapPin size={16} /> },
    { key: "vaccines",  label: "Vaccine types",         icon: <Syringe size={16} /> },
    { key: "appointments", label: "Appointments",       icon: <CalendarClock size={16} /> },
    { key: "audit",     label: "Audit log",            icon: <ShieldCheck size={16} /> },
  ];

  return (
    <main className="admin-shell">
      <input type="checkbox" id="admin-nav-toggle" className="admin-nav-toggle-checkbox" />
      {/* ── Sidebar ── */}
      <aside className="admin-sidebar">
        <div className="admin-sidebar-brand">
          <span className="brand-mark brand-mark-admin"><PawPrint size={17} /></span>
          <span>VacciTrack</span>
        </div>
        <p className="admin-sidebar-label">LGU account</p>
        <nav className="admin-sidebar-nav">
          {navItems.map((item) => (
            <a
              key={item.key}
              href={`/lgu/dashboard?tab=${item.key}`}
              className={`admin-nav-item admin-nav-link${tab === item.key ? " admin-nav-item-active" : ""}`}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.badge !== undefined && (
                <span className={`admin-nav-badge${item.key === "pending" ? " admin-nav-badge-warn" : ""}`}>
                  {item.badge}
                </span>
              )}
            </a>
          ))}
        </nav>
        <div className="admin-sidebar-footer">
          <div className="admin-user-row">
            <span className={`admin-avatar${lguPictureUrl ? " admin-avatar-photo" : ""}`}>
              {lguPictureUrl ? <img src={lguPictureUrl} alt="" /> : session.username.slice(0, 2).toUpperCase()}
            </span>
            <span>
              <strong>{session.username}</strong>
              <small>LGU official</small>
            </span>
          </div>
          <form action={lguLogout}>
            <button className="admin-logout-btn" type="submit" title="Sign out">
              <LogOut size={15} />
            </button>
          </form>
        </div>
      </aside>
      <label htmlFor="admin-nav-toggle" className="admin-sidebar-backdrop" aria-hidden="true" />

      {/* ── Content ── */}
      <section className="admin-content">
        <header className="admin-topbar">
          <label htmlFor="admin-nav-toggle" className="admin-mobile-nav-toggle" aria-label="Open navigation"><Menu size={20} /></label>
          <div className="admin-crumb">
            LGU <span>/</span> {navItems.find((n) => n.key === tab)?.label}
          </div>
          <div className="admin-topbar-badge">
            <ShieldCheck size={14} /> LGU account session
          </div>
        </header>

        <div className="admin-page-content">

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
                <Link href="/lgu/dashboard?tab=users" className="admin-stat-card admin-stat-hoverable admin-stat-link">
                  <span className="admin-stat-icon blue"><Users size={17} /></span>
                  <p className="admin-stat-number">{supaCfg ? stats.users : "—"}</p>
                  <p className="admin-stat-label">Registered users</p>
                </Link>
                <Link href="/?tab=Registry" className="admin-stat-card admin-stat-hoverable admin-stat-link">
                  <span className="admin-stat-icon green"><PawPrint size={17} /></span>
                  <p className="admin-stat-number">{supaCfg ? stats.animals : "—"}</p>
                  <p className="admin-stat-label">Animal records</p>
                </Link>
                <Link href="/lgu/dashboard?tab=pending" className="admin-stat-card admin-stat-hoverable admin-stat-link">
                  <span className="admin-stat-icon amber"><Clock size={17} /></span>
                  <p className="admin-stat-number">{supaCfg ? stats.pending : "—"}</p>
                  <p className="admin-stat-label">Pending account approvals</p>
                </Link>
                <Link href="/lgu/dashboard?tab=feedback" className="admin-stat-card admin-stat-hoverable admin-stat-link">
                  <span className="admin-stat-icon red"><MessageSquare size={17} /></span>
                  <p className="admin-stat-number">{supaCfg ? stats.feedback : "—"}</p>
                  <p className="admin-stat-label">New feedback items</p>
                </Link>
              </div>

              <div className="admin-quick-grid">
                <Link href="/lgu/dashboard?tab=pending" className="admin-quick-card admin-quick-warn">
                  <Clock size={20} />
                  <div>
                    <strong>Pending account approvals</strong>
                    <p>{stats.pending} account{stats.pending !== 1 ? "s" : ""} awaiting review</p>
                  </div>
                  <span>Review →</span>
                </Link>
                <Link href="/lgu/dashboard?tab=feedback" className="admin-quick-card admin-quick-blue">
                  <MessageSquare size={20} />
                  <div>
                    <strong>Unread feedback</strong>
                    <p>{stats.feedback} new message{stats.feedback !== 1 ? "s" : ""} from users</p>
                  </div>
                  <span>View →</span>
                </Link>
                <Link href="/lgu/dashboard?tab=audit" className="admin-quick-card admin-quick-green">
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
                  <Link href="/lgu/dashboard?tab=audit" className="admin-link">View audit log <span>→</span></Link>
                </div>
                <div className="admin-info-card">
                  <div className="admin-info-head"><MessageSquare size={16} /><span>SMS messaging</span></div>
                  <p className="admin-muted">Send a custom message to one active client or clients with vaccinations due in 7 days.</p>
                  <Link href="/lgu/dashboard?tab=sms" className="admin-link">Open SMS messaging <span>→</span></Link>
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
                  <p className="heading-sub">Edit role and status, or permanently delete any account.</p>
                </div>
                {supaCfg && <CreateUserAccountForm createAccount={createLguUser} />}
              </div>
              {!supaCfg ? <NotConfigured /> : <>
                <UsersPanel profiles={profiles} />
              </>}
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
              {!supaCfg ? <NotConfigured /> : <AdminMapPanel animals={mapAnimals} puroks={purokOptions} />}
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
                      <p>Send a custom message to one active client or clients with vaccinations due in 7 days.</p>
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
