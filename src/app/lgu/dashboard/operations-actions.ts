"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase-admin";
import { getLguSession } from "@/app/lgu/actions";
import { getAnimalStatus, getVaccinationDueDate, isWithinEstefaniaSearchArea } from "@/lib/map-data";
import { formatDueDate } from "@/app/_features/animals/animal-analytics";
import type { Animal } from "@/app/_features/workspace/workspace-types";
import type { VaccinationHistoryRow } from "@/app/_components/animals/AnimalDetailPanel";
import { logAudit } from "@/lib/audit";
import { addMonthsToDateIso, getManilaDateIso } from "@/lib/dates";

const DASH = "/lgu/dashboard";

async function requireLgu() {
  const session = await getLguSession();
  if (!session) return { error: "Your LGU session has expired. Sign in again." } as const;
  const db = createAdminClient();
  if (!db) return { error: "Supabase is not configured." } as const;
  return { db, username: session.username } as const;
}

export type LguAnimalInput = {
  name: string;
  species: string;
  classification: string;
  ownerName: string;
  contactNumber: string;
  purok: string;
  sex: string;
  breed: string;
  age: string;
  color: string;
  impoundArea: string;
  vaccineDate: string;
  nextDueDate: string;
  vaccineType: string;
  latitude: string;
  longitude: string;
  notes: string;
};

function isIsoDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export async function createLguAnimal(input: LguAnimalInput): Promise<{ error?: string; id?: number }> {
  const access = await requireLgu();
  if ("error" in access) return { error: access.error };
  if (!input || typeof input !== "object") return { error: "Animal details are required." };
  const textFields = Object.values(input);
  if (textFields.some((value) => typeof value !== "string")) return { error: "Animal details must be text values." };

  const name = input.name.trim();
  const ownerName = input.ownerName.trim();
  if (!name || name.length > 80) return { error: "Enter an animal name (up to 80 characters)." };
  if (!ownerName || ownerName.length > 120) return { error: "Enter an owner name (up to 120 characters)." };
  if (!["Dog", "Cat"].includes(input.species)) return { error: "Choose Dog or Cat." };
  if (!["Pet", "Stray"].includes(input.classification)) return { error: "Choose Pet or Stray." };
  if (!/^09\d{9}$/.test(input.contactNumber)) return { error: "Enter a valid Philippine mobile number (11 digits, starting with 09)." };
  if (input.age && (!/^\d+$/.test(input.age) || Number(input.age) > 360)) return { error: "Age must be between 0 and 360 months." };
  if (input.vaccineDate && (!isIsoDate(input.vaccineDate) || input.vaccineDate > getManilaDateIso(0))) return { error: "Enter a valid vaccination date that is not in the future." };
  if (input.nextDueDate && (!isIsoDate(input.nextDueDate) || (input.vaccineDate && input.nextDueDate < input.vaccineDate))) {
    return { error: "Next vaccination must be on or after the last vaccination date." };
  }
  const latitude = input.latitude ? Number(input.latitude) : null;
  const longitude = input.longitude ? Number(input.longitude) : null;
  if ((latitude === null) !== (longitude === null)
    || (latitude !== null && longitude !== null && !isWithinEstefaniaSearchArea(latitude, longitude))) {
    return { error: "Choose coordinates within the Barangay Estefania map area." };
  }
  if (input.breed.length > 100 || input.color.length > 60 || input.impoundArea.length > 120 || input.notes.length > 400) {
    return { error: "Breed, color, impound area, or notes exceed the allowed length." };
  }

  const { data: purok, error: purokError } = await access.db.from("puroks").select("id").eq("name", input.purok).maybeSingle();
  if (purokError) return { error: `Could not validate the purok: ${purokError.message}` };
  if (!purok) return { error: "Choose an available purok." };

  const vaccineDate = input.vaccineDate || null;
  const { data, error } = await access.db.from("animals").insert({
    name,
    species: input.species,
    classification: input.classification,
    owner_name: ownerName,
    contact_number: input.contactNumber,
    purok_id: purok.id,
    sex: input.sex || null,
    breed: input.breed.trim() || null,
    age: input.age ? Number(input.age) : 0,
    color: input.color.trim() || null,
    impound_area: input.impoundArea.trim() || null,
    vaccinated: Boolean(vaccineDate),
    vaccine_date: vaccineDate,
    next_due_date: input.nextDueDate || (vaccineDate ? addMonthsToDateIso(vaccineDate, 12) : null),
    vaccine_type: input.vaccineType || null,
    latitude,
    longitude,
    notes: input.notes.trim() || null,
    pound_status: input.classification === "Stray" ? "Under Observation" : null,
    user_id: null,
  }).select("id").single();
  if (error) return { error: error.message };

  await logAudit(access.db, {
    userId: null,
    action: "INSERT",
    tableName: "animals",
    recordId: data.id,
    notes: `LGU "${access.username}" registered animal "${name}".`,
  });
  revalidatePath(DASH);
  return { id: data.id };
}

export async function getLguAnimalDetail(animalId: number): Promise<{
  animal?: Animal;
  history?: VaccinationHistoryRow[];
  error?: string;
}> {
  const access = await requireLgu();
  if ("error" in access) return { error: access.error };
  if (!Number.isSafeInteger(animalId) || animalId < 1) return { error: "Invalid animal record." };

  const animalRequest = access.db.from("animals")
    .select("id, name, species, classification, neutered, breed, age, sex, color, owner_name, contact_number, impound_area, vaccinated, vaccine_date, next_due_date, vaccine_type, latitude, longitude, notes, image_references, pound_status, puroks(name)")
    .eq("id", animalId)
    .maybeSingle()
    .then((result) => result);
  const historyRequest = access.db.from("vaccination_history")
    .select("id, vaccine_date, next_due_date, vaccine_type, administered_by, notes, created_at")
    .eq("animal_id", animalId)
    .order("vaccine_date", { ascending: false })
    .then((result) => result);
  const signedImageRequest = animalRequest.then(({ data: row, error }) => {
    if (error || !row || !row.image_references?.length) return null;
    return access.db.storage.from("animal-images").createSignedUrls(row.image_references, 3600);
  });
  const [animalResult, historyResult, signedImageResult] = await Promise.all([
    animalRequest,
    historyRequest,
    signedImageRequest,
  ]);
  const { data: row, error: animalError } = animalResult;
  if (animalError) return { error: animalError.message };
  if (!row) return { error: "Animal record not found." };
  if (historyResult.error) return { error: historyResult.error.message };
  if (signedImageResult?.error) return { error: `Could not load animal photos: ${signedImageResult.error.message}` };

  const vaccineDate = row.vaccine_date ?? null;
  const nextDueDate = getVaccinationDueDate(vaccineDate, row.next_due_date ?? null);
  const purokRelation = row.puroks as { name: string | null } | { name: string | null }[] | null;
  const purok = Array.isArray(purokRelation) ? purokRelation[0]?.name : purokRelation?.name;
  const animal: Animal = {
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
    purok: purok ?? "Unassigned",
    vaccinated: Boolean(row.vaccinated),
    vaccineDate,
    nextDueDate,
    nextDue: formatDueDate(nextDueDate),
    status: getAnimalStatus(Boolean(row.vaccinated), nextDueDate, new Date(), vaccineDate),
    vaccineType: row.vaccine_type ?? undefined,
    latitude: row.latitude ?? undefined,
    longitude: row.longitude ?? undefined,
    notes: row.notes ?? undefined,
    imageReferences: row.image_references ?? [],
    imageUrls: (signedImageResult?.data ?? []).flatMap((image) => image.signedUrl ? [image.signedUrl] : []),
    poundStatus: row.pound_status ?? null,
  };
  return { animal, history: (historyResult.data ?? []) as VaccinationHistoryRow[] };
}
