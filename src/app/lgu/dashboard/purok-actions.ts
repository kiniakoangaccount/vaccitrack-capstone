"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase-admin";
import { logAudit } from "@/lib/audit";
import { getLguSession } from "../actions";

export type ManagedPurok = { id: number; name: string; latitude: number; longitude: number };

async function getLguDatabase() {
  const session = await getLguSession();
  if (!session) return { db: null, username: null, error: "Your LGU session has expired. Sign in again." };
  const db = createAdminClient();
  if (!db) return { db: null, username: session.username, error: "Database service is unavailable." };
  return { db, username: session.username, error: null };
}

function validPurok(input: { name: string; latitude: number; longitude: number }) {
  return typeof input?.name === "string" && input.name.trim().length > 0 && input.name.trim().length <= 100 &&
    Number.isFinite(input.latitude) && input.latitude >= -90 && input.latitude <= 90 &&
    Number.isFinite(input.longitude) && input.longitude >= -180 && input.longitude <= 180;
}

export async function saveLguPurok(input: {
  id: number | null;
  name: string;
  latitude: number;
  longitude: number;
}): Promise<{ row?: ManagedPurok; error?: string }> {
  const { db, username, error } = await getLguDatabase();
  if (!db) return { error: error ?? "Unauthorized." };
  if (!input || (input.id !== null && (!Number.isInteger(input.id) || input.id < 1)) || !validPurok(input)) {
    return { error: "Enter a purok name and valid latitude and longitude." };
  }

  const payload = { name: input.name.trim(), latitude: input.latitude, longitude: input.longitude };
  const result = input.id !== null
    ? await db.from("puroks").update(payload).eq("id", input.id).select("id, name, latitude, longitude").single()
    : await db.from("puroks").insert(payload).select("id, name, latitude, longitude").single();
  if (result.error || !result.data) return { error: result.error?.message ?? "Could not save this purok." };

  const row = result.data as ManagedPurok;
  await logAudit(db, {
    userId: null,
    action: input.id ? "UPDATE" : "INSERT",
    tableName: "puroks",
    recordId: row.id,
    notes: `LGU "${username}" ${input.id ? "updated" : "added"} purok "${row.name}".`,
  });
  revalidatePath("/");
  revalidatePath("/lgu/dashboard");
  return { row };
}

export async function deleteLguPurok(id: number): Promise<{ error?: string }> {
  const { db, username, error } = await getLguDatabase();
  if (!db) return { error: error ?? "Unauthorized." };
  if (!Number.isInteger(id) || id < 1) return { error: "Invalid purok." };
  const { data, error: deleteError } = await db.from("puroks").delete().eq("id", id).select("id, name").single();
  if (deleteError || !data) return { error: deleteError?.message ?? "Could not remove this purok." };

  await logAudit(db, {
    userId: null,
    action: "DELETE",
    tableName: "puroks",
    recordId: data.id,
    notes: `LGU "${username}" removed purok "${data.name}".`,
  });
  revalidatePath("/");
  revalidatePath("/lgu/dashboard");
  return {};
}
