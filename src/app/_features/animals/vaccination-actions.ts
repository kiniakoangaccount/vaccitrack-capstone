"use server";

import { createAdminClient } from "@/lib/supabase-admin";
import { getAuthenticatedUser } from "@/lib/supabase-server";
import { addMonthsToDateIso, getManilaDateIso } from "@/lib/dates";
import { logAudit } from "@/lib/audit";
import { getLguSession } from "@/app/lgu/actions";

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export async function addVaccinationRecord(
  animalId: number,
  payload: {
    vaccineDate: string;
    nextDueDate?: string;
    vaccineType?: string;
    administeredBy?: string;
    notes?: string;
  }
): Promise<{ error?: string; id?: number }> {
  const db = createAdminClient();
  if (!db) return { error: "Service unavailable." };
  if (!Number.isSafeInteger(animalId) || animalId < 1) return { error: "Invalid animal record." };
  if (!payload || typeof payload.vaccineDate !== "string" || !isIsoDate(payload.vaccineDate)) {
    return { error: "Enter a valid vaccination date." };
  }
  if ([payload.nextDueDate, payload.vaccineType, payload.administeredBy, payload.notes].some((value) => value !== undefined && typeof value !== "string")) {
    return { error: "Vaccination details must be text values." };
  }
  if (payload.nextDueDate && (!isIsoDate(payload.nextDueDate) || payload.nextDueDate < payload.vaccineDate)) {
    return { error: "Next vaccination must be on or after the last vaccination date." };
  }

  const lguSession = await getLguSession();
  let userId: string | null = null;
  let actor = "Staff";
  if (lguSession) {
    actor = `LGU "${lguSession.username}"`;
  } else {
    const { user, error: authError } = await getAuthenticatedUser();
    if (!user) return { error: authError ?? "You must be signed in." };
    const { data: profile } = await db.from("profiles").select("role").eq("id", user.id).maybeSingle();
    if (!profile || profile.role !== "staff") {
      return { error: "Only Staff or LGU accounts can record vaccinations." };
    }
    userId = user.id;
  }

  // The date picker already enforces this client-side, but a server action
  // can be called directly, so it must hold here too.
  if (payload.vaccineDate > getManilaDateIso(0)) {
    return { error: "Vaccination date cannot be in the future." };
  }

  const nextDueDate = payload.nextDueDate || addMonthsToDateIso(payload.vaccineDate, 12);

  const { data, error } = await db
    .from("vaccination_history")
    .insert({
      animal_id: animalId,
      vaccine_date: payload.vaccineDate,
      next_due_date: nextDueDate,
      vaccine_type: payload.vaccineType || null,
      administered_by: payload.administeredBy || null,
      notes: payload.notes || null,
      recorded_by: userId,
    })
    .select("id")
    .single();

  if (error) return { error: error.message };

  // Only advance the animal's headline vaccination fields if this record is
  // not older than what's already on file, so back-filling an earlier dose
  // doesn't stomp a more recent one.
  const { data: animal } = await db.from("animals").select("vaccine_date").eq("id", animalId).maybeSingle();
  if (!animal?.vaccine_date || payload.vaccineDate >= animal.vaccine_date) {
    const { error: animalError } = await db.from("animals").update({
      vaccinated: true,
      vaccine_date: payload.vaccineDate,
      next_due_date: nextDueDate,
      vaccine_type: payload.vaccineType || null,
    }).eq("id", animalId);
    if (animalError) return { error: animalError.message };
  }

  await logAudit(db, {
    userId,
    action: "INSERT",
    tableName: "vaccination_history",
    recordId: data.id,
    notes: `${actor} recorded a vaccination for animal #${animalId}${payload.vaccineType ? ` (${payload.vaccineType})` : ""}.`,
  });

  return { id: data.id };
}
