"use server";

import { createAdminClient } from "@/lib/supabase-admin";
import { PROFILE_PICTURE_BUCKET, readProfilePicture } from "@/lib/profile-picture";
import { getLguSession } from "../actions";

const LGU_PICTURE_PATH = "lgu/profile-picture";

async function requireLguDatabase() {
  const session = await getLguSession();
  if (!session) return { error: "Your LGU session has expired. Sign in again." } as const;
  const db = createAdminClient();
  if (!db) return { error: "Database service is unavailable." } as const;
  return { db } as const;
}

export async function getLguProfilePictureUrl(): Promise<{ url?: string | null; error?: string }> {
  const access = await requireLguDatabase();
  if ("error" in access) return { error: access.error };

  const bucket = access.db.storage.from(PROFILE_PICTURE_BUCKET);
  const { data: files, error: listError } = await bucket.list("lgu", { limit: 10 });
  if (listError) return { error: listError.message };
  if (!files?.some((file) => file.name === "profile-picture")) return { url: null };

  const { data, error } = await bucket.createSignedUrl(LGU_PICTURE_PATH, 60 * 60 * 24);
  if (error || !data) return { error: error?.message ?? "Could not load the LGU profile picture." };
  return { url: data.signedUrl };
}

export async function uploadLguProfilePicture(formData: FormData): Promise<{ url?: string; warning?: string; error?: string }> {
  const access = await requireLguDatabase();
  if ("error" in access) return { error: access.error };

  const image = await readProfilePicture(formData.get("photo"));
  if ("error" in image) return { error: image.error };

  const bucket = access.db.storage.from(PROFILE_PICTURE_BUCKET);
  const { error: uploadError } = await bucket.upload(LGU_PICTURE_PATH, image.bytes, {
    cacheControl: "3600",
    contentType: image.contentType,
    upsert: true,
  });
  if (uploadError) return { error: uploadError.message };

  const { data, error } = await bucket.createSignedUrl(LGU_PICTURE_PATH, 60 * 60 * 24);
  if (error || !data) {
    return { warning: `Picture saved, but its preview could not be loaded: ${error?.message ?? "unknown error"}` };
  }
  return { url: data.signedUrl };
}
