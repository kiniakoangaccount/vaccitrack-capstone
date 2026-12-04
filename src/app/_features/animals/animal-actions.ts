"use server";

import { createAdminClient } from "@/lib/supabase-admin";
import { getAuthenticatedUser } from "@/lib/supabase-server";
import { logAudit } from "@/lib/audit";
import { capitalizeFirstLetter } from "@/lib/animal-names";
import { getLguSession } from "@/app/lgu/actions";

async function requireStaffDb() {
  const db = createAdminClient();
  if (!db) return { error: "Service unavailable." } as const;

  const lguSession = await getLguSession();
  if (lguSession) return { db, userId: null, actor: `LGU "${lguSession.username}"` } as const;

  const { user, error: authError } = await getAuthenticatedUser();
  if (!user) return { error: authError ?? "You must be signed in." } as const;

  const { data: profile } = await db.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!profile || profile.role !== "staff") {
    return { error: "Only Staff or LGU accounts can manage animal records." } as const;
  }
  return { db, userId: user.id, actor: "Staff" } as const;
}

export async function deleteAnimalRecord(animalId: number): Promise<{ error?: string; warning?: string }> {
  const ctx = await requireStaffDb();
  if ("error" in ctx) return { error: ctx.error };

  const { data: animal, error: animalError } = await ctx.db
    .from("animals")
    .select("image_references")
    .eq("id", animalId)
    .maybeSingle();
  if (animalError) return { error: animalError.message };
  if (!animal) return { error: "Animal record not found." };

  const { error } = await ctx.db.from("animals").delete().eq("id", animalId);
  if (error) return { error: error.message };
  const imagePaths = (animal.image_references ?? []) as string[];
  let warning: string | undefined;
  if (imagePaths.length > 0) {
    const { error: imageError } = await ctx.db.storage.from("animal-images").remove(imagePaths);
    if (imageError) {
      console.error("Could not remove deleted animal photos:", imageError.message);
      warning = "The record was deleted, but its photos could not be removed from storage.";
    }
  }
  await logAudit(ctx.db, { userId: ctx.userId, action: "DELETE", tableName: "animals", recordId: animalId, notes: `${ctx.actor} deleted animal record.` });
  return { warning };
}

export interface AnimalEditFields {
  name: string;
  breed: string;
  age: string;
  sex: string;
  color: string;
  ownerName: string;
  contactNumber: string;
  impoundArea: string;
  notes: string;
}

export async function updateAnimalRecord(
  animalId: number,
  fields: AnimalEditFields
): Promise<{ error?: string }> {
  const ctx = await requireStaffDb();
  if ("error" in ctx) return { error: ctx.error };

  const name = capitalizeFirstLetter(fields.name.trim());
  const ownerName = fields.ownerName.trim();
  if (!name) return { error: "Animal name is required." };
  if (!ownerName) return { error: "Pet owner name is required." };

  const { error } = await ctx.db.from("animals").update({
    name,
    breed: fields.breed.trim() || null,
    // The animals.age column is not-null with no default on the deployed
    // database (schema.sql's default is not applied in production), so an
    // empty age silently 500s instead of saving — fall back to 0.
    age: fields.age ? Number(fields.age) : 0,
    sex: fields.sex.trim() || null,
    color: fields.color.trim() || null,
    owner_name: ownerName,
    contact_number: fields.contactNumber.trim() || null,
    impound_area: fields.impoundArea.trim() || null,
    notes: fields.notes.trim() || null,
  }).eq("id", animalId);
  if (error) return { error: error.message };
  await logAudit(ctx.db, { userId: ctx.userId, action: "UPDATE", tableName: "animals", recordId: animalId, notes: `${ctx.actor} updated animal record: "${name}".` });
  return {};
}
