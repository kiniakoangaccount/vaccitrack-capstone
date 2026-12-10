"use server";

import { revalidatePath } from "next/cache";
import { randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase-admin";
import { createManagedAccount, type ManagedAccountInput } from "@/lib/managed-account";
import { logAudit } from "@/lib/audit";
import { getLguSession } from "../actions";

const DASH = "/lgu/dashboard";
const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireLgu() {
  const session = await getLguSession();
  if (!session) throw new Error("Unauthorized");
  const db = createAdminClient();
  if (!db) throw new Error("Supabase not configured");
  return db;
}

async function ensureUserNotArchived(db: Awaited<ReturnType<typeof requireLgu>>, userId: string): Promise<string | null> {
  if (!USER_ID_PATTERN.test(userId)) return "Invalid user account.";
  const { data, error } = await db.from("profiles")
    .select("id")
    .eq("id", userId)
    .is("archived_at", null)
    .maybeSingle();
  if (error) return error.message;
  return data ? null : "Account not found or archived.";
}

// ── STAFF INVITES ────────────────────────────────────────────────────────

export interface StaffInvite {
  id: number;
  token: string;
  role: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

const INVITABLE_ROLES = ["staff"];

export async function createLguUser(input: ManagedAccountInput) {
  try {
    const session = await getLguSession();
    if (!session) return { error: "Your LGU session has expired. Sign in again." };
    const result = await createManagedAccount(input, { userId: null, label: `LGU ${session.username}` });
    if (!result.error) revalidatePath(DASH);
    return result;
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function createStaffInvite(role: string): Promise<{ token?: string; error?: string }> {
  try {
    const db = await requireLgu();
    const session = await getLguSession();
    if (!INVITABLE_ROLES.includes(role)) return { error: "Invalid role." };

    const token = randomBytes(18).toString("base64url");
    const { error } = await db.from("staff_invites").insert({
      token,
      role,
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    });
    if (error) return { error: error.message };

    await db.from("audit_log").insert({
      user_id: null,
      action: "INSERT",
      table_name: "staff_invites",
      notes: `LGU "${session?.username}" generated a ${role} invite link.`,
    });

    revalidatePath(DASH);
    return { token };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function listStaffInvites(): Promise<{ invites?: StaffInvite[]; error?: string }> {
  try {
    const db = await requireLgu();
    const { data, error } = await db
      .from("staff_invites")
      .select("id, token, role, expires_at, used_at, created_at")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) return { error: error.message };
    return { invites: (data as StaffInvite[]) ?? [] };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function revokeStaffInvite(id: number): Promise<{ error?: string }> {
  try {
    const db = await requireLgu();
    const { error } = await db.from("staff_invites").delete().eq("id", id).is("used_at", null);
    if (error) return { error: error.message };
    revalidatePath(DASH);
    return {};
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// ── USERS ─────────────────────────────────────────────────────────────────

export async function updateUserRole(userId: string, role: string): Promise<{ error?: string }> {
  try {
    const db = await requireLgu();
    const validRoles = ["staff", "client", "viewer"];
    if (!validRoles.includes(role)) return { error: "Invalid role." };
    if (!USER_ID_PATTERN.test(userId)) return { error: "Invalid user account." };
    const { data, error } = await db.from("profiles").update({ role })
      .eq("id", userId).is("archived_at", null).select("id").maybeSingle();
    if (error) return { error: error.message };
    if (!data) return { error: "Account not found or archived." };
    revalidatePath(DASH);
    return {};
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function updateUserStatus(userId: string, status: string): Promise<{ error?: string }> {
  try {
    const db = await requireLgu();
    const validStatuses = ["active", "disabled", "pending"];
    if (!validStatuses.includes(status)) return { error: "Invalid status." };
    if (!USER_ID_PATTERN.test(userId)) return { error: "Invalid user account." };
    const { data, error } = await db.from("profiles").update({ status })
      .eq("id", userId).is("archived_at", null).select("id").maybeSingle();
    if (error) return { error: error.message };
    if (!data) return { error: "Account not found or archived." };
    revalidatePath(DASH);
    return {};
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function updateUserReminderPreferences(
  userId: string,
  preferences: { preferredLanguage: "en" | "tl" | "hil"; notifySms: boolean }
): Promise<{ error?: string }> {
  try {
    const db = await requireLgu();
    if (!USER_ID_PATTERN.test(userId)) return { error: "Invalid user account." };
    if (!["en", "tl", "hil"].includes(preferences.preferredLanguage)
      || typeof preferences.notifySms !== "boolean") {
      return { error: "Invalid reminder preferences." };
    }

    const { data, error } = await db.from("profiles").update({
      preferred_language: preferences.preferredLanguage,
      notify_sms: preferences.notifySms,
    }).eq("id", userId).is("archived_at", null).select("id").maybeSingle();
    if (error) return { error: error.message };
    if (!data) return { error: "Account not found or archived." };
    revalidatePath(DASH);
    return {};
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function resetUserPassword(userId: string): Promise<{ password?: string; error?: string }> {
  try {
    const db = await requireLgu();
    const archivedError = await ensureUserNotArchived(db, userId);
    if (archivedError) return { error: archivedError };
    const session = await getLguSession();
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#%*-_";
    const bytes = randomBytes(16);
    const password = Array.from(bytes, (b) => chars[b % chars.length]).join("");

    const { error } = await db.auth.admin.updateUserById(userId, { password });
    if (error) return { error: error.message };

    await db.from("audit_log").insert({
      user_id: null,
      action: "UPDATE",
      table_name: "auth.users",
      notes: `LGU "${session?.username}" reset the password for account ${userId}.`,
    });

    revalidatePath(DASH);
    return { password };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function setUserPassword(userId: string, password: string): Promise<{ error?: string }> {
  if (password.length < 8) return { error: "Password must be at least 8 characters long." };

  try {
    const db = await requireLgu();
    const archivedError = await ensureUserNotArchived(db, userId);
    if (archivedError) return { error: archivedError };
    const session = await getLguSession();

    const { error } = await db.auth.admin.updateUserById(userId, { password });
    if (error) return { error: error.message };

    await db.from("audit_log").insert({
      user_id: null,
      action: "UPDATE",
      table_name: "auth.users",
      notes: `LGU "${session?.username}" set a new password for account ${userId}.`,
    });

    revalidatePath(DASH);
    return {};
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function archiveUser(userId: string): Promise<{ error?: string }> {
  try {
    const db = await requireLgu();
    if (!USER_ID_PATTERN.test(userId)) return { error: "Invalid user account." };
    const session = await getLguSession();
    const { data: profile, error: profileError } = await db.from("profiles")
      .select("status")
      .eq("id", userId)
      .is("archived_at", null)
      .maybeSingle();
    if (profileError) return { error: profileError.message };
    if (!profile) return { error: "Account not found or already archived." };

    const { data, error } = await db.from("profiles")
      .update({
        archived_at: new Date().toISOString(),
        archived_status: profile.status,
        status: "disabled",
      })
      .eq("id", userId)
      .eq("status", profile.status)
      .is("archived_at", null)
      .select("id")
      .maybeSingle();
    if (error) return { error: error.message };
    if (!data) return { error: "Account changed while archiving. Refresh and try again." };
    await logAudit(db, {
      userId: null,
      action: "UPDATE",
      tableName: "profiles",
      notes: `LGU "${session?.username}" archived account ${userId}.`,
    });
    revalidatePath(DASH);
    return {};
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function restoreUser(userId: string): Promise<{ error?: string }> {
  try {
    const db = await requireLgu();
    if (!USER_ID_PATTERN.test(userId)) return { error: "Invalid user account." };
    const session = await getLguSession();
    const { data: profile, error: profileError } = await db.from("profiles")
      .select("archived_at, archived_status")
      .eq("id", userId)
      .not("archived_at", "is", null)
      .maybeSingle();
    if (profileError) return { error: profileError.message };
    if (!profile) return { error: "Archived account not found." };

    const { data, error } = await db.from("profiles")
      .update({
        archived_at: null,
        archived_status: null,
        status: profile.archived_status ?? "disabled",
      })
      .eq("id", userId)
      .eq("archived_at", profile.archived_at)
      .select("id")
      .maybeSingle();
    if (error) return { error: error.message };
    if (!data) return { error: "Account changed while restoring. Refresh and try again." };
    await logAudit(db, {
      userId: null,
      action: "UPDATE",
      tableName: "profiles",
      notes: `LGU "${session?.username}" restored account ${userId}.`,
    });
    revalidatePath(DASH);
    return {};
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// ── PENDING VERIFICATION ──────────────────────────────────────────────────

export async function approveUser(userId: string): Promise<{ error?: string }> {
  return updateUserStatus(userId, "active");
}

export async function rejectUser(userId: string): Promise<{ error?: string }> {
  return updateUserStatus(userId, "disabled");
}

// ── FEEDBACK ──────────────────────────────────────────────────────────────

export async function updateFeedbackStatus(
  feedbackId: number,
  status: "New" | "Reviewed" | "Resolved"
): Promise<{ error?: string }> {
  try {
    if (!Number.isInteger(feedbackId) || feedbackId < 1 || !["New", "Reviewed", "Resolved"].includes(status)) {
      return { error: "Invalid feedback update." };
    }
    const db = await requireLgu();
    const session = await getLguSession();
    const { data, error } = await db.from("feedback").update({ status }).eq("id", feedbackId).select("id").single();
    if (error || !data) return { error: error?.message ?? "Feedback record not found." };
    await logAudit(db, {
      userId: null,
      action: "UPDATE",
      tableName: "feedback",
      recordId: data.id,
      notes: `LGU "${session?.username}" changed feedback status to "${status}".`,
    });
    revalidatePath(DASH);
    return {};
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function deleteFeedback(feedbackId: number): Promise<{ error?: string }> {
  try {
    if (!Number.isInteger(feedbackId) || feedbackId < 1) return { error: "Invalid feedback record." };
    const db = await requireLgu();
    const session = await getLguSession();
    const { data, error } = await db.from("feedback").delete().eq("id", feedbackId).select("id").single();
    if (error) return { error: error.message };
    await logAudit(db, {
      userId: null,
      action: "DELETE",
      tableName: "feedback",
      recordId: data.id,
      notes: `LGU "${session?.username}" deleted feedback.`,
    });
    revalidatePath(DASH);
    return {};
  } catch (e) {
    return { error: (e as Error).message };
  }
}
