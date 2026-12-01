"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase-admin";
import { logAudit } from "@/lib/audit";
import { getLguSession } from "../actions";

export type ManagedVaccine = { id: number; name: string; species: string };

async function getLguDatabase() {
  const session = await getLguSession();
  if (!session) return { db: null, username: null, error: "Your LGU session has expired. Sign in again." };
  const db = createAdminClient();
  if (!db) return { db: null, username: session.username, error: "Database service is unavailable." };
  return { db, username: session.username, error: null };
}

function validVaccine(input: { name: string; species: string }) {
  return typeof input?.name === "string" && input.name.trim().length > 0 && input.name.trim().length <= 120 &&
    ["Dog", "Cat", "Both"].includes(input.species);
}

export async function saveLguVaccine(input: {
  id: number | null;
  name: string;
  species: string;
}): Promise<{ row?: ManagedVaccine; error?: string }> {
  const { db, username, error } = await getLguDatabase();
  if (!db || !username) return { error: error ?? "Unauthorized." };
  if (!input || (input.id !== null && (!Number.isInteger(input.id) || input.id < 1)) || !validVaccine(input)) {
    return { error: "Enter a vaccine name and choose Dog, Cat, or Both." };
  }

  const payload = { name: input.name.trim(), species: input.species };
  const result = input.id !== null
    ? await db.from("vaccines").update(payload).eq("id", input.id).select("id, name, species").single()
    : await db.from("vaccines").insert(payload).select("id, name, species").single();
  if (result.error || !result.data) return { error: result.error?.message ?? "Could not save this vaccine." };

  const row = result.data as ManagedVaccine;
  await logAudit(db, {
    userId: null,
    action: input.id ? "UPDATE" : "INSERT",
    tableName: "vaccines",
    recordId: row.id,
    notes: `LGU "${username}" ${input.id ? "updated" : "added"} vaccine "${row.name}" for ${row.species}.`,
  });
  revalidatePath("/");
  revalidatePath("/lgu/dashboard");
  return { row };
}

export async function deleteLguVaccine(id: number): Promise<{ error?: string }> {
  const { db, username, error } = await getLguDatabase();
  if (!db || !username) return { error: error ?? "Unauthorized." };
  if (!Number.isInteger(id) || id < 1) return { error: "Invalid vaccine." };

  const { data, error: deleteError } = await db.from("vaccines").delete().eq("id", id).select("id, name").single();
  if (deleteError || !data) return { error: deleteError?.message ?? "Could not remove this vaccine." };
  await logAudit(db, {
    userId: null,
    action: "DELETE",
    tableName: "vaccines",
    recordId: data.id,
    notes: `LGU "${username}" removed vaccine "${data.name}".`,
  });
  revalidatePath("/");
  revalidatePath("/lgu/dashboard");
  return {};
}
