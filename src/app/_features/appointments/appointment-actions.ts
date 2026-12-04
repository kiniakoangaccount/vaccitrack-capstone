"use server";

import { createAdminClient } from "@/lib/supabase-admin";
import { getAuthenticatedUser } from "@/lib/supabase-server";
import { logAudit } from "@/lib/audit";
import { insertInAppNotification, insertInAppNotifications, type InAppNotification } from "@/lib/in-app-notifications";
import { getManilaDateIso, todayLocalIso } from "@/lib/dates";
import { getVaccinationDueDate } from "@/lib/map-data";
import { createHash } from "node:crypto";
import { getLguSession } from "@/app/lgu/actions";

export type AppointmentStatus = "Scheduled" | "Awaiting owner confirmation" | "Completed" | "Cancelled" | "Missed";

export type AppointmentItem = {
  id: number;
  animalId: number;
  animalName: string;
  ownerName: string;
  assignedTo: string;
  assignedName: string;
  scheduledDate: string;
  status: AppointmentStatus;
  notes: string | null;
  createdAt: string;
  completionSubmittedAt: string | null;
  ownerConfirmedAt: string | null;
  ownerCanConfirm: boolean;
};

export type OwnerAppointmentItem = {
  id: number;
  animalName: string;
  assignedName: string;
  scheduledDate: string;
  status: AppointmentStatus;
  completionSubmittedAt: string | null;
  ownerConfirmedAt: string | null;
};

export type AutomaticScheduleOptions = {
  startDate: string;
  daysAhead: number;
  workingDays: number[];
  visitsPerStaffPerDay: number;
};

export type AutomaticScheduleStaff = { id: string; fullName: string; role: "staff" };

export type AutomaticAppointmentDraft = {
  animalId: number;
  animalName: string;
  ownerName: string;
  purok: string;
  dueDate: string;
  assignedTo: string;
  scheduledDate: string;
};

export type AutomaticSchedulePreview = {
  drafts: AutomaticAppointmentDraft[];
  staff: AutomaticScheduleStaff[];
  availableDates: string[];
  eligibleCount: number;
  alreadyScheduledCount: number;
  unscheduledCount: number;
  endDate: string;
  snapshotToken: string;
};

async function requireAppointmentReader() {
  const db = createAdminClient();
  if (!db) return { error: "Service unavailable." } as const;

  const lguSession = await getLguSession();
  if (lguSession) return { db, userId: null } as const;

  const { user, error: authError } = await getAuthenticatedUser();
  if (!user) return { error: authError ?? "You must be signed in." } as const;

  const { data: caller } = await db.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!caller || caller.role !== "staff") {
    return { error: "Only Staff or LGU accounts can view appointments." } as const;
  }

  return { db, userId: user.id } as const;
}

async function requireLguAppointmentManager() {
  const db = createAdminClient();
  if (!db) return { error: "Service unavailable." } as const;
  const session = await getLguSession();
  if (!session) return { error: "Only the LGU account can manage appointments." } as const;
  return { db, username: session.username } as const;
}

async function requireClientAppointmentOwner() {
  const db = createAdminClient();
  if (!db) return { error: "Service unavailable." } as const;
  const { user, error: authError } = await getAuthenticatedUser();
  if (!user) return { error: authError ?? "You must be signed in." } as const;
  const { data: caller, error } = await db.from("profiles").select("role, status").eq("id", user.id).maybeSingle();
  if (error) return { error: error.message } as const;
  if (!caller || caller.role !== "client" || caller.status !== "active") {
    return { error: "Only active pet-owner accounts can confirm appointments." } as const;
  }
  return { db, user } as const;
}

function formatAppointmentDate(date: string) {
  return new Date(`${date.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-PH", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function isIsoDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());
}

function addDaysToIso(date: string, days: number) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function dateDayOfWeek(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

async function buildAutomaticSchedule(
  db: NonNullable<ReturnType<typeof createAdminClient>>,
  options: AutomaticScheduleOptions,
): Promise<{ preview: AutomaticSchedulePreview } | { error: string }> {
  const today = getManilaDateIso();
  const workingDays = Array.from(new Set(options.workingDays)).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  if (!isIsoDate(options.startDate) || options.startDate < today) return { error: "Choose a schedule start date of today or later." };
  if (!Number.isInteger(options.daysAhead) || options.daysAhead < 1 || options.daysAhead > 90) return { error: "The scheduling window must be between 1 and 90 days." };
  if (!workingDays.length) return { error: "Choose at least one working day." };
  if (!Number.isInteger(options.visitsPerStaffPerDay) || options.visitsPerStaffPerDay < 1 || options.visitsPerStaffPerDay > 12) return { error: "Daily visits per staff must be between 1 and 12." };

  const endDate = addDaysToIso(options.startDate, options.daysAhead - 1);
  const [{ data: animalRows, error: animalError }, { data: appointmentRows, error: appointmentError }, { data: staffRows, error: staffError }] = await Promise.all([
    db.from("animals").select("id, name, owner_name, user_id, vaccinated, vaccine_date, next_due_date, puroks(name)"),
    db.from("appointments").select("animal_id").in("status", ["Scheduled", "Awaiting owner confirmation"]),
    db.from("profiles").select("id, full_name, role").eq("role", "staff").eq("status", "active").order("full_name"),
  ]);
  if (animalError) return { error: animalError.message };
  if (appointmentError) return { error: appointmentError.message };
  if (staffError) return { error: staffError.message };

  const staff: AutomaticScheduleStaff[] = (staffRows ?? []).map((row) => ({ id: row.id, fullName: row.full_name, role: "staff" }));
  if (!staff.length) return { error: "No active Staff accounts are available for appointment assignment." };

  const alreadyScheduledIds = new Set((appointmentRows ?? []).map((row) => row.animal_id));
  const candidates = (animalRows ?? []).flatMap((animal) => {
    if (!animal.vaccine_date && !animal.vaccinated) return [];
    const dueDate = getVaccinationDueDate(animal.vaccine_date, animal.next_due_date);
    if (!dueDate || !isIsoDate(dueDate) || dueDate > endDate) return [];
    const purokRelation = animal.puroks as unknown as { name: string | null } | { name: string | null }[] | null;
    const purokName = Array.isArray(purokRelation) ? purokRelation[0]?.name : purokRelation?.name;
    return [{ animalId: animal.id, animalName: animal.name, ownerName: animal.owner_name, purok: purokName ?? "Unassigned", dueDate }];
  });

  const purokGroups = new Map<string, typeof candidates>();
  for (const candidate of candidates) {
    const group = purokGroups.get(candidate.purok) ?? [];
    group.push(candidate);
    purokGroups.set(candidate.purok, group);
  }
  const orderedGroups = Array.from(purokGroups.entries()).sort(([leftPurok, leftAnimals], [rightPurok, rightAnimals]) => {
    const leftDue = leftAnimals.reduce((earliest, animal) => animal.dueDate < earliest ? animal.dueDate : earliest, leftAnimals[0].dueDate);
    const rightDue = rightAnimals.reduce((earliest, animal) => animal.dueDate < earliest ? animal.dueDate : earliest, rightAnimals[0].dueDate);
    return leftDue.localeCompare(rightDue) || leftPurok.localeCompare(rightPurok);
  });
  const orderedCandidates = orderedGroups.flatMap(([, group]) => group.sort((left, right) => left.dueDate.localeCompare(right.dueDate) || left.animalName.localeCompare(right.animalName)));

  const candidatesToSchedule = candidates.filter((animal) => !alreadyScheduledIds.has(animal.animalId));
  const availableDates: string[] = [];
  for (let offset = 0; offset < options.daysAhead; offset += 1) {
    const date = addDaysToIso(options.startDate, offset);
    if (workingDays.includes(dateDayOfWeek(date))) availableDates.push(date);
  }
  if (!availableDates.length) return { error: "There are no working days in the selected date range." };

  const staffPerDate = new Map<string, Map<string, number>>();
  const staffTotal = new Map(staff.map((member) => [member.id, 0]));
  const drafts: AutomaticAppointmentDraft[] = [];
  for (const animal of orderedCandidates.filter((candidate) => !alreadyScheduledIds.has(candidate.animalId))) {
    let assigned: { date: string; staffId: string } | null = null;
    for (const date of availableDates) {
      const counts = staffPerDate.get(date) ?? new Map(staff.map((member) => [member.id, 0]));
      staffPerDate.set(date, counts);
      const availableStaff = staff.filter((member) => (counts.get(member.id) ?? 0) < options.visitsPerStaffPerDay)
        .sort((left, right) => (counts.get(left.id) ?? 0) - (counts.get(right.id) ?? 0) || (staffTotal.get(left.id) ?? 0) - (staffTotal.get(right.id) ?? 0) || left.fullName.localeCompare(right.fullName));
      if (!availableStaff.length) continue;
      const chosen = availableStaff[0];
      counts.set(chosen.id, (counts.get(chosen.id) ?? 0) + 1);
      staffTotal.set(chosen.id, (staffTotal.get(chosen.id) ?? 0) + 1);
      assigned = { date, staffId: chosen.id };
      break;
    }
    if (!assigned) continue;
    drafts.push({ animalId: animal.animalId, animalName: animal.animalName, ownerName: animal.ownerName, purok: animal.purok, dueDate: animal.dueDate, assignedTo: assigned.staffId, scheduledDate: assigned.date });
  }

  const snapshotToken = createHash("sha256").update(JSON.stringify({
    candidates: candidates.map((animal) => [animal.animalId, animal.dueDate, animal.purok]),
    scheduled: Array.from(alreadyScheduledIds).sort((left, right) => left - right),
    staff: staff.map((member) => [member.id, member.role]),
  })).digest("hex");

  return { preview: { drafts, staff, availableDates, eligibleCount: candidates.length, alreadyScheduledCount: candidates.length - candidatesToSchedule.length, unscheduledCount: candidatesToSchedule.length - drafts.length, endDate, snapshotToken } };
}

export async function previewAutomaticAppointmentSchedule(options: AutomaticScheduleOptions): Promise<{ preview?: AutomaticSchedulePreview; error?: string }> {
  const result = await requireLguAppointmentManager();
  if ("error" in result) return { error: result.error };
  const built = await buildAutomaticSchedule(result.db, options);
  if ("error" in built) return { error: built.error };
  return { preview: built.preview };
}

export async function confirmAutomaticAppointmentSchedule(
  options: AutomaticScheduleOptions,
  submittedDrafts: AutomaticAppointmentDraft[],
  snapshotToken: string,
): Promise<{ createdCount?: number; error?: string }> {
  const result = await requireLguAppointmentManager();
  if ("error" in result) return { error: result.error };
  const { db, username } = result;
  const built = await buildAutomaticSchedule(db, options);
  if ("error" in built) return { error: built.error };
  const current = built.preview;
  if (current.snapshotToken !== snapshotToken) return { error: "Animal eligibility or staff availability changed. Generate a fresh draft before confirming." };

  const expectedIds = current.drafts.map((draft) => draft.animalId).sort((left, right) => left - right);
  const submittedIds = submittedDrafts.map((draft) => draft.animalId).sort((left, right) => left - right);
  if (new Set(submittedIds).size !== submittedIds.length || expectedIds.length !== submittedIds.length || expectedIds.some((id, index) => id !== submittedIds[index])) {
    return { error: "The draft no longer matches the eligible animals. Generate a fresh draft before confirming." };
  }

  const staffIds = new Set(current.staff.map((member) => member.id));
  const dateSet = new Set(current.availableDates);
  const loadBySlot = new Map<string, number>();
  for (const draft of submittedDrafts) {
    if (!staffIds.has(draft.assignedTo) || !dateSet.has(draft.scheduledDate)) return { error: "Every assignment must use an active staff member and an available work date." };
    const slot = `${draft.scheduledDate}:${draft.assignedTo}`;
    const load = (loadBySlot.get(slot) ?? 0) + 1;
    if (load > options.visitsPerStaffPerDay) return { error: "The edited draft exceeds the daily visit limit for a staff member." };
    loadBySlot.set(slot, load);
  }
  if (!submittedDrafts.length) return { createdCount: 0 };

  const animalIds = submittedDrafts.map((draft) => draft.animalId);
  const { data: stillScheduled, error: scheduleCheckError } = await db.from("appointments").select("animal_id").in("animal_id", animalIds).in("status", ["Scheduled", "Awaiting owner confirmation"]);
  if (scheduleCheckError) return { error: scheduleCheckError.message };
  if ((stillScheduled ?? []).length) return { error: "One or more animals now have an active appointment. Generate a fresh draft." };

  const appointmentRows = submittedDrafts.map((draft) => ({
    animal_id: draft.animalId,
    assigned_to: draft.assignedTo,
    scheduled_date: draft.scheduledDate,
    notes: `Automatically scheduled for vaccination; due date ${draft.dueDate}.`,
    created_by: null,
  }));
  const { data: created, error: insertError } = await db.from("appointments").insert(appointmentRows)
    .select("id, animal_id, assigned_to, scheduled_date, created_at");
  if (insertError) return { error: insertError.message };

  const [{ data: animals }, { data: staff }] = await Promise.all([
    db.from("animals").select("id, name, user_id").in("id", animalIds),
    db.from("profiles").select("id").eq("role", "staff").eq("status", "active"),
  ]);
  const animalById = new Map((animals ?? []).map((animal) => [animal.id, animal]));
  const notificationRows: InAppNotification[] = [];
  for (const appointment of created ?? []) {
    const animal = animalById.get(appointment.animal_id);
    const date = formatAppointmentDate(appointment.scheduled_date);
    const eventKey = `${appointment.id}:${appointment.created_at}`;
    if (animal?.user_id) notificationRows.push({
      user_id: animal.user_id,
      title: "Vaccination appointment scheduled",
      message: `${animal.name}'s vaccination appointment is scheduled for ${date}.`,
      type: "info",
      dedupe_key: `appointment:${eventKey}:owner`,
    });
    notificationRows.push({
      user_id: appointment.assigned_to,
      title: "New vaccination appointment assigned",
      message: `${animal?.name ?? "An animal"}'s vaccination appointment is scheduled for ${date}.`,
      type: "info",
      dedupe_key: `appointment:${eventKey}:assignee`,
    });
    for (const member of staff ?? []) {
      if (member.id === animal?.user_id || member.id === appointment.assigned_to) continue;
      notificationRows.push({
        user_id: member.id,
        title: "New vaccination appointment",
        message: `${animal?.name ?? "An animal"}'s vaccination appointment is scheduled for ${date}.`,
        type: "info",
        dedupe_key: `appointment:${eventKey}:staff:${member.id}`,
      });
    }
  }
  if (notificationRows.length) {
    const { error: notificationError } = await db.from("notifications").insert(notificationRows);
    if (notificationError) console.error("Could not save automatic appointment notifications:", notificationError.message);
  }
  await logAudit(db, { userId: null, action: "INSERT", tableName: "appointments", notes: `LGU "${username}" automatically scheduled ${created?.length ?? 0} vaccination appointments from ${options.startDate} to ${current.endDate}.` });
  return { createdCount: created?.length ?? 0 };
}

async function notifyAppointmentParticipants(
  db: NonNullable<ReturnType<typeof createAdminClient>>,
  input: {
    appointmentId: number;
    animalName: string;
    ownerId: string | null;
    assignedTo: string;
    actorId: string | null;
    scheduledDate: string;
    status: AppointmentStatus;
    updatedAt: string;
    rescheduled: boolean;
    created: boolean;
  },
) {
  const { data: staff } = await db.from("profiles").select("id").eq("role", "staff").eq("status", "active");
  const date = formatAppointmentDate(input.scheduledDate);
  const eventKey = `${input.appointmentId}:${input.updatedAt}`;
  const notifications: InAppNotification[] = [];

  if (input.ownerId) {
    const title = input.created
      ? "Vaccination appointment scheduled"
      : input.rescheduled ? "Vaccination appointment rescheduled" : "Vaccination appointment updated";
    const message = input.created
      ? `${input.animalName}'s vaccination appointment is scheduled for ${date}.`
      : input.rescheduled
      ? `${input.animalName}'s vaccination appointment has been rescheduled to ${date}.`
      : `${input.animalName}'s vaccination appointment is ${input.status.toLowerCase()} for ${date}.`;
    notifications.push({
      user_id: input.ownerId,
      title,
      message,
      type: input.status === "Cancelled" || input.status === "Missed" ? "warning" : "info",
      dedupe_key: `appointment:${eventKey}:owner`,
    });
  }

  {
    notifications.push({
      user_id: input.assignedTo,
      title: input.created ? "New vaccination appointment assigned" : input.rescheduled ? "Assigned appointment rescheduled" : "Assigned appointment updated",
      message: input.created
        ? `${input.animalName}'s vaccination appointment is scheduled for ${date}.`
        : `${input.animalName}'s vaccination appointment is ${input.status.toLowerCase()} for ${date}.`,
      type: input.status === "Cancelled" || input.status === "Missed" ? "warning" : "info",
      dedupe_key: `appointment:${eventKey}:assignee`,
    });
  }

  for (const member of staff ?? []) {
    if (member.id === input.actorId || member.id === input.ownerId || member.id === input.assignedTo) continue;
    notifications.push({
      user_id: member.id,
      title: input.created ? "New vaccination appointment" : input.rescheduled ? "Vaccination appointment rescheduled" : "Vaccination appointment updated",
      message: input.created
        ? `${input.animalName}'s vaccination appointment is scheduled for ${date}.`
        : `${input.animalName}'s appointment is ${input.status.toLowerCase()} for ${date}.`,
      type: input.status === "Cancelled" || input.status === "Missed" ? "warning" : "info",
      dedupe_key: `appointment:${eventKey}:staff:${member.id}`,
    });
  }

  const errors = await insertInAppNotifications(db, notifications);
  if (errors.length) console.error("Could not save appointment notifications:", errors.join("; "));
}

// Staff can read appointments; only the separate LGU portal can manage them.
export async function getAppointments(): Promise<{ items?: AppointmentItem[]; error?: string }> {
  const result = await requireAppointmentReader();
  if ("error" in result) return { error: result.error };
  const { db } = result;

  const query = db
    .from("appointments")
    .select("id, animal_id, assigned_to, scheduled_date, status, notes, created_at, completion_submitted_at, owner_confirmed_at")
    .order("scheduled_date", { ascending: true });
  const { data, error } = await query;
  if (error) return { error: error.message };

  const rows = data ?? [];
  if (rows.length === 0) return { items: [] };

  const animalIds = Array.from(new Set(rows.map((row) => row.animal_id)));
  const assignedIds = Array.from(new Set(rows.map((row) => row.assigned_to)));

  const [{ data: animals, error: animalError }, { data: profiles, error: profileError }] = await Promise.all([
    db.from("animals").select("id, name, owner_name, user_id").in("id", animalIds),
    db.from("profiles").select("id, full_name").in("id", assignedIds),
  ]);
  if (animalError) return { error: animalError.message };
  if (profileError) return { error: profileError.message };
  const animalById = new Map((animals ?? []).map((animal) => [animal.id, animal]));
  const nameById = new Map((profiles ?? []).map((profile) => [profile.id, profile.full_name]));
  const ownerIds = Array.from(new Set((animals ?? []).flatMap((animal) => animal.user_id ? [animal.user_id] : [])));
  const { data: ownerProfiles, error: ownerProfileError } = ownerIds.length
    ? await db.from("profiles").select("id, role, status").in("id", ownerIds)
    : { data: [], error: null };
  if (ownerProfileError) return { error: ownerProfileError.message };
  const confirmableOwnerIds = new Set((ownerProfiles ?? [])
    .filter((profile) => profile.role === "client" && profile.status === "active")
    .map((profile) => profile.id));

  return {
    items: rows.map((row) => ({
      id: row.id,
      animalId: row.animal_id,
      animalName: animalById.get(row.animal_id)?.name ?? "Unknown animal",
      ownerName: animalById.get(row.animal_id)?.owner_name ?? "—",
      assignedTo: row.assigned_to,
      assignedName: nameById.get(row.assigned_to) ?? "Unknown staff",
      scheduledDate: row.scheduled_date,
      status: row.status as AppointmentStatus,
      notes: row.notes,
      createdAt: row.created_at,
      completionSubmittedAt: row.completion_submitted_at,
      ownerConfirmedAt: row.owner_confirmed_at,
      ownerCanConfirm: confirmableOwnerIds.has(animalById.get(row.animal_id)?.user_id ?? ""),
    })),
  };
}

export async function getOwnerAppointments(): Promise<{ items?: OwnerAppointmentItem[]; error?: string }> {
  const result = await requireClientAppointmentOwner();
  if ("error" in result) return { error: result.error };
  const { db, user } = result;

  const { data: animals, error: animalError } = await db.from("animals").select("id, name").eq("user_id", user.id);
  if (animalError) return { error: animalError.message };
  const animalById = new Map((animals ?? []).map((animal) => [animal.id, animal]));
  if (!animalById.size) return { items: [] };

  const { data: rows, error: appointmentError } = await db.from("appointments")
    .select("id, animal_id, assigned_to, scheduled_date, status, completion_submitted_at, owner_confirmed_at")
    .in("animal_id", Array.from(animalById.keys()))
    .order("scheduled_date", { ascending: false })
    .limit(50);
  if (appointmentError) return { error: appointmentError.message };
  if (!rows?.length) return { items: [] };

  const assignedIds = Array.from(new Set(rows.map((row) => row.assigned_to)));
  const { data: staff, error: staffError } = await db.from("profiles").select("id, full_name").in("id", assignedIds);
  if (staffError) return { error: staffError.message };
  const staffById = new Map((staff ?? []).map((member) => [member.id, member.full_name]));

  return {
    items: rows.map((row) => ({
      id: row.id,
      animalName: animalById.get(row.animal_id)?.name ?? "Animal",
      assignedName: staffById.get(row.assigned_to) ?? "Staff",
      scheduledDate: row.scheduled_date,
      status: row.status as AppointmentStatus,
      completionSubmittedAt: row.completion_submitted_at,
      ownerConfirmedAt: row.owner_confirmed_at,
    })),
  };
}

export async function submitAppointmentCompletion(
  appointmentId: number,
): Promise<{ error?: string; submittedAt?: string }> {
  const db = createAdminClient();
  if (!db) return { error: "Service unavailable." };
  const { user, error: authError } = await getAuthenticatedUser();
  if (!user) return { error: authError ?? "You must be signed in." };

  const { data: staff, error: staffError } = await db.from("profiles")
    .select("role, status").eq("id", user.id).maybeSingle();
  if (staffError) return { error: staffError.message };
  if (!staff || staff.role !== "staff" || staff.status !== "active") {
    return { error: "Only active Staff accounts can submit appointment completion." };
  }
  if (!Number.isInteger(appointmentId) || appointmentId < 1) return { error: "Invalid appointment." };

  const { data: appointment, error: appointmentError } = await db.from("appointments")
    .select("id, animal_id, assigned_to, scheduled_date, status")
    .eq("id", appointmentId)
    .maybeSingle();
  if (appointmentError) return { error: appointmentError.message };
  if (!appointment) return { error: "Appointment not found." };
  if (appointment.assigned_to !== user.id) return { error: "Only the assigned BHW can submit this appointment." };
  if (appointment.status !== "Scheduled") return { error: "Only scheduled appointments can be submitted for owner confirmation." };
  if (appointment.scheduled_date > getManilaDateIso()) return { error: "You can submit completion on or after the scheduled date." };

  const { data: animal, error: animalError } = await db.from("animals")
    .select("id, name, user_id")
    .eq("id", appointment.animal_id)
    .maybeSingle();
  if (animalError) return { error: animalError.message };
  if (!animal?.user_id) return { error: "This animal is not linked to a client account, so the owner cannot confirm completion in the app." };

  const { data: owner, error: ownerError } = await db.from("profiles")
    .select("role, status").eq("id", animal.user_id).maybeSingle();
  if (ownerError) return { error: ownerError.message };
  if (!owner || owner.role !== "client" || owner.status !== "active") {
    return { error: "The linked owner account is not active and cannot confirm completion." };
  }

  const submittedAt = new Date().toISOString();
  const { data: updated, error: updateError } = await db.from("appointments")
    .update({
      status: "Awaiting owner confirmation",
      completion_submitted_at: submittedAt,
      completion_submitted_by: user.id,
      owner_confirmed_at: null,
      owner_confirmed_by: null,
    })
    .eq("id", appointmentId)
    .eq("assigned_to", user.id)
    .eq("status", "Scheduled")
    .select("id")
    .maybeSingle();
  if (updateError) return { error: updateError.message };
  if (!updated) return { error: "This appointment has already changed. Refresh the list and try again." };

  const notificationError = await insertInAppNotification(db, {
    user_id: animal.user_id,
    title: "Confirm a vaccination visit",
    message: `The BHW reported ${animal.name}'s appointment on ${formatAppointmentDate(appointment.scheduled_date)} as completed. Please confirm the visit in your Appointments page.`,
    type: "info",
    dedupe_key: `appointment-completion-request:${appointmentId}:${submittedAt}:owner`,
  });
  if (notificationError.error) console.error("Could not notify the owner about appointment completion:", notificationError.error);
  await logAudit(db, {
    userId: user.id,
    action: "UPDATE",
    tableName: "appointments",
    recordId: appointmentId,
    notes: `Assigned Staff submitted appointment completion for owner confirmation.`,
  });
  return { submittedAt };
}

export async function confirmAppointmentCompletion(
  appointmentId: number,
): Promise<{ error?: string; confirmedAt?: string }> {
  const result = await requireClientAppointmentOwner();
  if ("error" in result) return { error: result.error };
  const { db, user } = result;
  if (!Number.isInteger(appointmentId) || appointmentId < 1) return { error: "Invalid appointment." };

  const { data: appointment, error: appointmentError } = await db.from("appointments")
    .select("id, animal_id, assigned_to, status")
    .eq("id", appointmentId)
    .maybeSingle();
  if (appointmentError) return { error: appointmentError.message };
  if (!appointment) return { error: "Appointment not found." };

  const { data: animal, error: animalError } = await db.from("animals")
    .select("id, user_id")
    .eq("id", appointment.animal_id)
    .maybeSingle();
  if (animalError) return { error: animalError.message };
  if (animal?.user_id !== user.id) return { error: "You can only confirm appointments for your own animals." };
  if (appointment.status !== "Awaiting owner confirmation") return { error: "This appointment is not awaiting owner confirmation." };

  const { data: staff, error: staffError } = await db.from("profiles")
    .select("id").eq("id", appointment.assigned_to).eq("role", "staff").eq("status", "active").maybeSingle();
  if (staffError) return { error: staffError.message };

  const confirmedAt = new Date().toISOString();
  const { data: updated, error: updateError } = await db.from("appointments")
    .update({
      status: "Completed",
      owner_confirmed_at: confirmedAt,
      owner_confirmed_by: user.id,
    })
    .eq("id", appointmentId)
    .eq("status", "Awaiting owner confirmation")
    .is("owner_confirmed_at", null)
    .select("id")
    .maybeSingle();
  if (updateError) return { error: updateError.message };
  if (!updated) return { error: "This appointment has already changed. Refresh the page and try again." };

  if (staff) {
    const notificationError = await insertInAppNotification(db, {
      user_id: staff.id,
      title: "Appointment confirmed by owner",
      message: "The pet owner confirmed the BHW-reported vaccination visit.",
      type: "success",
      dedupe_key: `appointment-completion-confirmed:${appointmentId}:${confirmedAt}:staff`,
    });
    if (notificationError.error) console.error("Could not notify Staff about owner confirmation:", notificationError.error);
  }
  await logAudit(db, {
    userId: user.id,
    action: "UPDATE",
    tableName: "appointments",
    recordId: appointmentId,
    notes: "Pet owner confirmed the Staff-reported appointment completion in the app.",
  });
  return { confirmedAt };
}

export async function createAppointment(payload: {
  animalId: number;
  assignedTo: string;
  scheduledDate: string;
  notes?: string;
}): Promise<{ error?: string; id?: number }> {
  const result = await requireLguAppointmentManager();
  if ("error" in result) return { error: result.error };
  const { db, username } = result;

  if (!isIsoDate(payload.scheduledDate) || payload.scheduledDate < todayLocalIso()) return { error: "Choose a valid appointment date of today or later." };
  if (payload.notes && payload.notes.length > 1000) return { error: "Appointment notes cannot exceed 1,000 characters." };

  const { data: animal, error: animalError } = await db.from("animals")
    .select("id, name, user_id")
    .eq("id", payload.animalId)
    .maybeSingle();
  if (animalError) return { error: animalError.message };
  if (!animal) return { error: "Animal record not found." };

  const { data: existingSchedule, error: existingScheduleError } = await db.from("appointments")
    .select("id")
    .eq("animal_id", payload.animalId)
    .in("status", ["Scheduled", "Awaiting owner confirmation"])
    .limit(1);
  if (existingScheduleError) return { error: existingScheduleError.message };
  if (existingSchedule?.length) return { error: "This animal already has an active scheduled appointment." };

  const { data: assignee, error: assigneeError } = await db.from("profiles").select("role, status").eq("id", payload.assignedTo).maybeSingle();
  if (assigneeError) return { error: assigneeError.message };
  if (!assignee || assignee.role !== "staff" || assignee.status !== "active") {
    return { error: "Appointments can only be assigned to active Staff accounts." };
  }

  const { data, error } = await db
    .from("appointments")
    .insert({
      animal_id: payload.animalId,
      assigned_to: payload.assignedTo,
      scheduled_date: payload.scheduledDate,
      notes: payload.notes?.trim() || null,
      created_by: null,
    })
    .select("id")
    .single();
  if (error) return { error: error.message };

  await notifyAppointmentParticipants(db, {
    appointmentId: data.id,
    animalName: animal.name,
    ownerId: animal.user_id,
    assignedTo: payload.assignedTo,
    actorId: null,
    scheduledDate: payload.scheduledDate,
    status: "Scheduled",
    updatedAt: `${payload.scheduledDate}:${data.id}`,
    rescheduled: false,
    created: true,
  });

  await logAudit(db, { userId: null, action: "INSERT", tableName: "appointments", recordId: data.id, notes: `LGU "${username}" scheduled an appointment for ${payload.scheduledDate}.` });

  return { id: data.id };
}

export async function updateAppointment(
  id: number,
  payload: { assignedTo: string; scheduledDate: string; status: AppointmentStatus; notes: string }
): Promise<{ error?: string }> {
  const result = await requireLguAppointmentManager();
  if ("error" in result) return { error: result.error };
  const { db, username } = result;

  if (!Number.isInteger(id) || id < 1) return { error: "Invalid appointment." };
  if (!isIsoDate(payload.scheduledDate) || payload.scheduledDate < todayLocalIso()) return { error: "Choose a valid appointment date of today or later." };
  if (!["Scheduled", "Awaiting owner confirmation", "Completed", "Cancelled", "Missed"].includes(payload.status)) return { error: "Invalid appointment status." };
  if (payload.notes.length > 1000) return { error: "Appointment notes cannot exceed 1,000 characters." };

  const { data: appointment, error: appointmentError } = await db.from("appointments")
    .select("id, animal_id, assigned_to, scheduled_date, status, notes, owner_confirmed_at")
    .eq("id", id)
    .maybeSingle();
  if (appointmentError) return { error: appointmentError.message };
  if (!appointment) return { error: "Appointment not found." };
  if (payload.status === "Completed" && appointment.status !== "Completed" && !appointment.owner_confirmed_at) {
    return { error: "An appointment can only be marked Completed after the owner confirms the visit." };
  }
  if (payload.status === "Awaiting owner confirmation" && appointment.status !== "Awaiting owner confirmation") {
    return { error: "Only the assigned Staff member can submit a visit for owner confirmation." };
  }
  if (appointment.status === "Awaiting owner confirmation" && payload.status === "Awaiting owner confirmation"
    && (payload.scheduledDate !== appointment.scheduled_date || payload.assignedTo !== appointment.assigned_to)) {
    return { error: "Return the appointment to Scheduled before changing its date or assigned Staff member." };
  }
  if (appointment.status === "Completed" && appointment.owner_confirmed_at && payload.status === "Completed"
    && (payload.scheduledDate !== appointment.scheduled_date || payload.assignedTo !== appointment.assigned_to)) {
    return { error: "Return the appointment to Scheduled before changing a confirmed appointment's date or assigned Staff member." };
  }
  const { data: assignee, error: assigneeError } = await db.from("profiles")
    .select("role, status").eq("id", payload.assignedTo).maybeSingle();
  if (assigneeError) return { error: assigneeError.message };
  if (!assignee || assignee.role !== "staff" || assignee.status !== "active") {
    return { error: "Appointments can only be assigned to active Staff accounts." };
  }
  if (payload.status === "Scheduled") {
    const { data: conflicts, error: conflictError } = await db.from("appointments")
      .select("id").eq("animal_id", appointment.animal_id).in("status", ["Scheduled", "Awaiting owner confirmation"]).neq("id", id).limit(1);
    if (conflictError) return { error: conflictError.message };
    if (conflicts?.length) return { error: "This animal already has another active scheduled appointment." };
  }

  const { data: animal, error: animalError } = await db.from("animals")
    .select("id, name, user_id")
    .eq("id", appointment.animal_id)
    .maybeSingle();
  if (animalError) return { error: animalError.message };

  const rescheduled = payload.scheduledDate !== appointment.scheduled_date;
  const { data: updated, error } = await db.from("appointments")
    .update({
      status: payload.status,
      scheduled_date: payload.scheduledDate,
      assigned_to: payload.assignedTo,
      notes: payload.notes.trim() || null,
      ...(payload.status === "Scheduled" ? {
        completion_submitted_at: null,
        completion_submitted_by: null,
        owner_confirmed_at: null,
        owner_confirmed_by: null,
      } : {}),
    })
    .eq("id", id)
    .select("updated_at")
    .single();
  if (error) return { error: error.message };

  const { error: staleReminderError } = await db.from("notifications")
    .update({ is_read: true })
    .eq("is_read", false)
    .like("dedupe_key", `appointment-reminder:${id}:%`);
  if (staleReminderError) console.error("Could not clear stale appointment reminders:", staleReminderError.message);

  if (animal) {
    await notifyAppointmentParticipants(db, {
      appointmentId: id,
      animalName: animal.name,
      ownerId: animal.user_id,
      assignedTo: payload.assignedTo,
      actorId: null,
      scheduledDate: payload.scheduledDate,
      status: payload.status,
      updatedAt: updated.updated_at,
      rescheduled,
      created: false,
    });
  }
  const assignmentChanged = appointment.assigned_to !== payload.assignedTo;
  await logAudit(db, {
    userId: null,
    action: "UPDATE",
    tableName: "appointments",
    recordId: id,
    notes: `LGU "${username}" updated appointment${rescheduled ? ` date to ${payload.scheduledDate}` : ""}${assignmentChanged ? " and reassigned Staff" : ""} with status "${payload.status}".`,
  });
  return {};
}

export async function deleteAppointment(id: number): Promise<{ error?: string }> {
  const result = await requireLguAppointmentManager();
  if ("error" in result) return { error: result.error };
  const { db, username } = result;

  if (!Number.isInteger(id) || id < 1) return { error: "Invalid appointment." };
  const { data: appointment, error: loadError } = await db.from("appointments")
    .select("id, scheduled_date").eq("id", id).maybeSingle();
  if (loadError) return { error: loadError.message };
  if (!appointment) return { error: "Appointment not found." };

  const { error: deleteError } = await db.from("appointments").delete().eq("id", id);
  if (deleteError) return { error: deleteError.message };

  const { error: notificationError } = await db.from("notifications").update({ is_read: true })
    .eq("is_read", false).like("dedupe_key", `appointment-reminder:${id}:%`);
  if (notificationError) console.error("Could not clear deleted appointment reminders:", notificationError.message);

  await logAudit(db, {
    userId: null,
    action: "DELETE",
    tableName: "appointments",
    recordId: id,
    notes: `LGU "${username}" deleted an appointment scheduled for ${appointment.scheduled_date}.`,
  });
  return {};
}
