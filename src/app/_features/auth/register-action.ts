"use server";

import { createAdminClient } from "@/lib/supabase-admin";
import { generateOtpCode, hashOtpCode, OTP_TTL_MINUTES } from "@/lib/otp";
import { createAccountFromForm } from "@/lib/register-account";
import { normalizePhilippineNumber, sendSms } from "@/lib/sms";

const OTP_RESEND_COOLDOWN_MS = 60_000;

async function sendRegistrationOtp(userId: string, contact: string): Promise<{ error?: string }> {
  const db = createAdminClient();
  if (!db) return { error: "SMS verification is not available yet — the system is not connected to Supabase." };
  const target = normalizePhilippineNumber(contact);
  if (!target) return { error: "Enter a valid mobile number to receive the verification code." };

  const { data: matchingProfiles, error: profileLookupError } = await db
    .from("profiles")
    .select("id")
    .eq("contact_number", contact);
  if (profileLookupError) return { error: "Could not prepare a verification code. Please try again." };
  const matchingUserIds = (matchingProfiles ?? []).map((profile) => profile.id);
  if (!matchingUserIds.includes(userId)) return { error: "The mobile number does not match this registration." };

  const { data: latestOtp, error: lookupError } = await db
    .from("account_otps")
    .select("created_at")
    .in("user_id", matchingUserIds)
    .eq("purpose", "account_verification")
    .order("created_at", { ascending: false })
    .limit(5);
  if (lookupError) return { error: "Could not prepare a verification code. Please try again." };
  const recentOtpTimes = (latestOtp ?? [])
    .map((otp) => new Date(otp.created_at).getTime())
    .filter((createdAt) => Date.now() - createdAt < 60 * 60_000);
  if (recentOtpTimes.length >= 5) {
    return { error: "Too many verification codes were requested for this mobile number. Try again in an hour." };
  }
  if (recentOtpTimes.some((createdAt) => Date.now() - createdAt < OTP_RESEND_COOLDOWN_MS)) {
    return { error: "Please wait a minute before requesting another verification code." };
  }

  const { error: expireError } = await db
    .from("account_otps")
    .update({ consumed_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("purpose", "account_verification")
    .is("consumed_at", null);
  if (expireError) return { error: "Could not prepare a verification code. Please try again." };

  const code = generateOtpCode();
  const { error: insertError } = await db.from("account_otps").insert({
    user_id: userId,
    purpose: "account_verification",
    channel: "sms",
    code_hash: hashOtpCode(code),
    expires_at: new Date(Date.now() + OTP_TTL_MINUTES * 60_000).toISOString(),
  });
  if (insertError) return { error: "Could not prepare a verification code. Please try again." };

  const delivery = await sendSms(
    target,
    `Your VacciTrack account verification code is ${code}. It expires in ${OTP_TTL_MINUTES} minutes.`,
  );
  if (delivery.error) return { error: `Could not send the SMS code: ${delivery.error}` };
  return {};
}

export async function registerUser(
  formData: FormData
): Promise<{ error?: string; otpDeliveryError?: string; resumingPending?: boolean }> {
  const result = await createAccountFromForm(formData, "client", "pending");
  if (result.error) {
    if (result.error === "That username is already taken. Please choose another.") {
      const db = createAdminClient();
      if (!db) return { error: "Registration is not available yet — the system is not connected to Supabase." };
      const username = (formData.get("username") as string | null)?.trim() ?? "";
      const contact = (formData.get("contact") as string | null)?.trim() ?? "";
      const { data: pendingProfile, error } = await db
        .from("profiles")
        .select("id")
        .eq("username", username)
        .eq("contact_number", contact)
        .eq("role", "client")
        .eq("status", "pending")
        .maybeSingle();
      if (error) return { error: "Could not check the pending registration. Please try again." };
      if (pendingProfile) {
        const delivery = await sendRegistrationOtp(pendingProfile.id, contact);
        return { otpDeliveryError: delivery.error, resumingPending: true };
      }
    }
    return { error: result.error };
  }
  if (!result.userId) return { error: "Registration failed. Please try again." };
  const contact = (formData.get("contact") as string | null)?.trim() ?? "";
  const delivery = await sendRegistrationOtp(result.userId, contact);
  return { otpDeliveryError: delivery.error };
}

export async function resendRegistrationOtp(
  username: string,
  contact: string
): Promise<{ error?: string }> {
  const db = createAdminClient();
  if (!db) return { error: "SMS verification is not available yet — the system is not connected to Supabase." };
  const normalizedUsername = username.trim();
  if (!/^[a-zA-Z0-9_.-]{3,80}$/.test(normalizedUsername) || !/^09\d{9}$/.test(contact)) {
    return { error: "Check your username and mobile number, then try again." };
  }

  const { data: profile, error } = await db
    .from("profiles")
    .select("id")
    .eq("username", normalizedUsername)
    .eq("contact_number", contact)
    .eq("role", "client")
    .eq("status", "pending")
    .maybeSingle();
  if (error || !profile) return { error: "Could not find a pending registration matching those details." };
  return sendRegistrationOtp(profile.id, contact);
}

export async function verifyRegistrationOtp(
  username: string,
  contact: string,
  code: string
): Promise<{ error?: string }> {
  const db = createAdminClient();
  if (!db) return { error: "Service unavailable." };
  const normalizedUsername = username.trim();
  if (!/^[a-zA-Z0-9_.-]{3,80}$/.test(normalizedUsername)
    || !/^09\d{9}$/.test(contact)
    || !/^\d{6}$/.test(code)) {
    return { error: "Enter the six-digit code sent to your mobile number." };
  }

  const { data: verified, error } = await db.rpc("verify_registration_otp", {
    p_username: normalizedUsername,
    p_contact: contact,
    p_code_hash: hashOtpCode(code),
  });
  if (error) return { error: "Could not verify the code. Please try again." };
  if (!verified) return { error: "That code is invalid or expired. Request a new code and try again." };
  return {};
}
