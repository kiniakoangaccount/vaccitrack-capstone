"use server";

import { randomUUID } from "node:crypto";
import { createAdminClient } from "@/lib/supabase-admin";
import { getAuthenticatedUser } from "@/lib/supabase-server";
import { generateOtpCode, hashOtpCode, OTP_TTL_MINUTES } from "@/lib/otp";
import { sendSms, normalizePhilippineNumber } from "@/lib/sms";
import { PROFILE_PICTURE_BUCKET, readProfilePicture } from "@/lib/profile-picture";

type OtpPurpose = "username_change" | "password_change";
export type ReminderLanguage = "en" | "tl" | "hil";

type ProfilePictureAccess =
  | { kind: "ineligible" }
  | { kind: "error"; message: string }
  | { kind: "eligible"; db: NonNullable<ReturnType<typeof createAdminClient>>; userId: string; picturePath: string | null };

async function getEligibleProfilePictureAccess(): Promise<ProfilePictureAccess> {
  const db = createAdminClient();
  if (!db) return { kind: "error", message: "Service unavailable." } as const;
  const { user, error: authError } = await getAuthenticatedUser();
  if (!user) return { kind: "error", message: authError ?? "You must be signed in." } as const;

  const { data: profile, error } = await db
    .from("profiles")
    .select("role, status, profile_picture_path")
    .eq("id", user.id)
    .maybeSingle();
  if (error) return { kind: "error", message: error.message } as const;
  if (!profile || profile.status !== "active" || !["client", "staff"].includes(profile.role)) {
    return { kind: "ineligible" } as const;
  }
  return { kind: "eligible", db, userId: user.id, picturePath: profile.profile_picture_path } as const;
}

export async function getOwnProfilePictureUrl(): Promise<{ url?: string | null; error?: string }> {
  const access = await getEligibleProfilePictureAccess();
  if (access.kind === "error") return { error: access.message };
  if (access.kind === "ineligible") return { url: null };
  if (!access.picturePath) return { url: null };

  const { data, error } = await access.db.storage
    .from(PROFILE_PICTURE_BUCKET)
    .createSignedUrl(access.picturePath, 60 * 60 * 24);
  if (error || !data) return { error: error?.message ?? "Could not load your profile picture." };
  return { url: data.signedUrl };
}

export async function uploadOwnProfilePicture(formData: FormData): Promise<{
  url?: string;
  warning?: string;
  error?: string;
}> {
  const access = await getEligibleProfilePictureAccess();
  if (access.kind === "error") return { error: access.message };
  if (access.kind === "ineligible") return { error: "Profile pictures are available to active client and Staff accounts." };

  const image = await readProfilePicture(formData.get("photo"));
  if ("error" in image) return { error: image.error };

  const path = `${access.userId}/${randomUUID()}`;
  const bucket = access.db.storage.from(PROFILE_PICTURE_BUCKET);
  const { error: uploadError } = await bucket.upload(path, image.bytes, {
    cacheControl: "3600",
    contentType: image.contentType,
  });
  if (uploadError) return { error: uploadError.message };

  const { error: updateError } = await access.db
    .from("profiles")
    .update({ profile_picture_path: path })
    .eq("id", access.userId);
  if (updateError) {
    const { error: cleanupError } = await bucket.remove([path]);
    return { error: cleanupError
      ? `${updateError.message} The uploaded image could not be cleaned up: ${cleanupError.message}`
      : updateError.message };
  }

  let warning: string | undefined;
  if (access.picturePath) {
    const { error: removeError } = await bucket.remove([access.picturePath]);
    if (removeError) warning = `The new picture was saved, but the previous image could not be removed: ${removeError.message}`;
  }

  const { data, error: urlError } = await bucket.createSignedUrl(path, 60 * 60 * 24);
  if (urlError || !data) {
    return {
      warning: `Your picture was saved, but its preview could not be loaded: ${urlError?.message ?? "unknown error"}`,
    };
  }
  return { url: data.signedUrl, warning };
}

export async function updateProfile(
  payload: { fullName?: string; contact?: string }
): Promise<{ error?: string }> {
  const db = createAdminClient();
  if (!db) return { error: "Service unavailable." };
  const { user, error: authError } = await getAuthenticatedUser();
  if (!user) return { error: authError ?? "You must be signed in." };

  const updates: Record<string, string> = {};
  if (payload.fullName !== undefined) updates.full_name = payload.fullName;
  if (payload.contact !== undefined) updates.contact_number = payload.contact;

  if (Object.keys(updates).length === 0) return {};

  const { error } = await db.from("profiles").update(updates).eq("id", user.id);
  if (error) return { error: error.message };
  return {};
}

export async function updateNotificationPreferences(payload: {
  preferredLanguage: ReminderLanguage;
  notifySms: boolean;
}): Promise<{ error?: string }> {
  const db = createAdminClient();
  if (!db) return { error: "Service unavailable." };
  const { user, error: authError } = await getAuthenticatedUser();
  if (!user) return { error: authError ?? "You must be signed in." };

  if (!payload
    || !["en", "tl", "hil"].includes(payload.preferredLanguage)
    || typeof payload.notifySms !== "boolean") {
    return { error: "Invalid reminder preferences." };
  }

  const { error } = await db.from("profiles").update({
    preferred_language: payload.preferredLanguage,
    notify_sms: payload.notifySms,
  }).eq("id", user.id);
  if (error) return { error: error.message };
  return {};
}

export async function requestAccountOtp(purpose: OtpPurpose): Promise<{ error?: string }> {
  const db = createAdminClient();
  if (!db) return { error: "Service unavailable." };
  const { user, client, error: authError } = await getAuthenticatedUser();
  if (!user || !client) return { error: authError ?? "You must be signed in." };

  const { data: profile } = await db.from("profiles").select("contact_number").eq("id", user.id).maybeSingle();
  const target = normalizePhilippineNumber(profile?.contact_number ?? "");
  if (!target) return { error: "No valid mobile number on file for this account." };

  const code = generateOtpCode();
  const { error: insertError } = await db.from("account_otps").insert({
    user_id: user.id,
    purpose,
    channel: "sms",
    code_hash: hashOtpCode(code),
    expires_at: new Date(Date.now() + OTP_TTL_MINUTES * 60_000).toISOString(),
  });
  if (insertError) return { error: insertError.message };

  const result = await sendSms(target, `Your VacciTrack verification code is ${code}. It expires in ${OTP_TTL_MINUTES} minutes.`);
  if (result.error) return { error: `Could not send the SMS code: ${result.error}` };
  return {};
}

async function consumeOtp(purpose: OtpPurpose, code: string): Promise<{ error?: string }> {
  const db = createAdminClient();
  if (!db) return { error: "Service unavailable." };
  const { user, client, error: authError } = await getAuthenticatedUser();
  if (!user || !client) return { error: authError ?? "You must be signed in." };

  const { data: otp } = await db
    .from("account_otps")
    .select("id, code_hash, expires_at")
    .eq("user_id", user.id)
    .eq("purpose", purpose)
    .eq("channel", "sms")
    .is("consumed_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!otp || new Date(otp.expires_at) < new Date() || otp.code_hash !== hashOtpCode(code)) {
    return { error: "That code is invalid or expired." };
  }
  await db.from("account_otps").update({ consumed_at: new Date().toISOString() }).eq("id", otp.id);
  return {};
}

export async function changeUsernameWithOtp(
  newUsername: string,
  code: string
): Promise<{ error?: string }> {
  if (!/^[a-zA-Z0-9_.-]{3,80}$/.test(newUsername)) {
    return { error: "Username must be 3–80 characters and use only letters, numbers, dots, underscores, or hyphens." };
  }
  const verify = await consumeOtp("username_change", code);
  if (verify.error) return verify;

  const db = createAdminClient();
  if (!db) return { error: "Service unavailable." };
  const { user, error: authError } = await getAuthenticatedUser();
  if (!user) return { error: authError ?? "You must be signed in." };

  const { error } = await db.from("profiles").update({ username: newUsername }).eq("id", user.id);
  if (error) return { error: error.code === "23505" ? "That username is already taken." : error.message };
  return {};
}

export async function changePasswordWithOtp(
  newPassword: string,
  code: string
): Promise<{ error?: string }> {
  if (newPassword.length < 8) return { error: "Password must be at least 8 characters long." };
  const verify = await consumeOtp("password_change", code);
  if (verify.error) return verify;

  const db = createAdminClient();
  if (!db) return { error: "Service unavailable." };
  const { user, error: authError } = await getAuthenticatedUser();
  if (!user) return { error: authError ?? "You must be signed in." };

  const { error } = await db.auth.admin.updateUserById(user.id, { password: newPassword });
  if (error) return { error: error.message };
  return {};
}
