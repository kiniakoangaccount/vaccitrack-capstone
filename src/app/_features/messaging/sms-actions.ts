"use server";

import { createHash } from "node:crypto";
import { getManilaDateIso } from "@/lib/dates";
import { normalizePhilippineNumber, sendSms, sendSmsBatch } from "@/lib/sms";
import { createAdminClient } from "@/lib/supabase-admin";
import { getAuthenticatedUser } from "@/lib/supabase-server";
import { completeMessageHistory, startMessageHistory } from "@/app/_features/messaging/message-history";
import { getLguSession } from "@/app/lgu/actions";

const RECIPIENT_PAGE_SIZE = 500;
const MAX_BATCH_RECIPIENTS = 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AdminDb = NonNullable<ReturnType<typeof createAdminClient>>;
type SmsAudience =
  | { mode: "individual"; recipientId: string }
  | { mode: "selected"; recipientIds: string[] }
  | { mode: "due-in-7-days" };

type SmsProfile = {
  id: string;
  full_name: string;
  username: string | null;
  role: string;
  status: string;
  contact_number: string | null;
};

type SmsTarget = { name: string; phone: string };
type SmsAccess = { db: AdminDb; userId: string | null; sender: string };
type SmsAccessResult = SmsAccess | { error: string };
type SmsTargetsResult =
  | { targets: SmsTarget[]; dueDate?: string }
  | { error: string };
type LguSmsAccess = { db: AdminDb; username: string };
type LguSmsAccessResult = LguSmsAccess | { error: string };

async function requireSmsAccess(): Promise<SmsAccessResult> {
  const db = createAdminClient();
  if (!db) return { error: "Service unavailable." };

  const lguSession = await getLguSession();
  if (lguSession) return { db, userId: null, sender: lguSession.username };

  const { user, error: authError } = await getAuthenticatedUser();
  if (!user) return { error: authError ?? "You must be signed in." };

  const { data: profile, error } = await db
    .from("profiles")
    .select("role, status, full_name, username")
    .eq("id", user.id)
    .maybeSingle();
  if (error) return { error: error.message };
  if (profile?.status !== "active" || profile.role !== "staff") {
    return { error: "Only active Staff accounts can send SMS." };
  }

  return {
    db,
    userId: user.id,
    sender: profile.full_name.trim() || profile.username?.trim() || user.id,
  };
}

async function requireLguSmsAccess(): Promise<LguSmsAccessResult> {
  const session = await getLguSession();
  if (!session) return { error: "Only the LGU account can send test SMS messages." };

  const db = createAdminClient();
  if (!db) return { error: "Service unavailable." };
  return { db, username: session.username };
}

function parseAudience(value: unknown): SmsAudience | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const audience = value as Record<string, unknown>;
  if (audience.mode === "due-in-7-days") return { mode: "due-in-7-days" };
  if (audience.mode === "individual" && typeof audience.recipientId === "string" && UUID_RE.test(audience.recipientId)) {
    return { mode: "individual", recipientId: audience.recipientId };
  }
  if (audience.mode === "selected" && Array.isArray(audience.recipientIds)) {
    const recipientIds = audience.recipientIds.filter(
      (recipientId): recipientId is string => typeof recipientId === "string" && UUID_RE.test(recipientId),
    );
    if (
      recipientIds.length !== audience.recipientIds.length
      || recipientIds.length === 0
      || recipientIds.length > MAX_BATCH_RECIPIENTS
      || new Set(recipientIds).size !== recipientIds.length
    ) {
      return null;
    }
    return { mode: "selected", recipientIds };
  }
  return null;
}

function profileName(profile: Pick<SmsProfile, "full_name" | "username">): string {
  return profile.full_name.trim() || profile.username?.trim() || "Client";
}

function fingerprintTargets(targets: SmsTarget[], dueDate?: string): string {
  const phones = targets.map((target) => target.phone).sort();
  return createHash("sha256").update(`${dueDate ?? ""}\n${phones.join("\n")}`).digest("hex");
}

async function getSmsTargets(db: AdminDb, audience: SmsAudience): Promise<SmsTargetsResult> {
  if (audience.mode === "individual" || audience.mode === "selected") {
    const recipientIds = audience.mode === "individual" ? [audience.recipientId] : audience.recipientIds;
    const profilesById = new Map<string, SmsProfile>();
    for (let offset = 0; offset < recipientIds.length; offset += RECIPIENT_PAGE_SIZE) {
      const ids = recipientIds.slice(offset, offset + RECIPIENT_PAGE_SIZE);
      const { data, error } = await db
        .from("profiles")
        .select("id, full_name, username, role, status, contact_number")
        .in("id", ids)
        .eq("role", "client")
        .eq("status", "active");
      if (error) return { error: error.message };
      for (const profile of (data ?? []) as SmsProfile[]) profilesById.set(profile.id, profile);
    }

    if (profilesById.size !== recipientIds.length) {
      return {
        error: audience.mode === "individual"
          ? "That active client could not be found."
          : "One or more selected clients are no longer active. Review the recipients and try again.",
      };
    }

    const targetsByPhone = new Map<string, SmsTarget>();
    for (const recipientId of recipientIds) {
      const profile = profilesById.get(recipientId);
      if (!profile) continue;
      const phone = normalizePhilippineNumber(profile.contact_number ?? "");
      if (!phone) {
        return {
          error: audience.mode === "individual"
            ? "That client does not have a valid mobile number."
            : "One or more selected clients no longer have a valid mobile number. Review the recipients and try again.",
        };
      }
      if (!targetsByPhone.has(phone)) targetsByPhone.set(phone, { name: profileName(profile), phone });
    }
    return { targets: [...targetsByPhone.values()] };
  }

  const dueDate = getManilaDateIso(7);
  const animals: { user_id: string | null; contact_number: string | null }[] = [];
  for (let offset = 0; ; offset += RECIPIENT_PAGE_SIZE) {
    const { data, error } = await db
      .from("animals")
      .select("user_id, contact_number")
      .eq("vaccinated", true)
      .eq("next_due_date", dueDate)
      .not("user_id", "is", null)
      .range(offset, offset + RECIPIENT_PAGE_SIZE - 1);
    if (error) return { error: error.message };
    const rows = (data ?? []) as typeof animals;
    animals.push(...rows);
    if (rows.length < RECIPIENT_PAGE_SIZE) break;
  }

  const userIds = [...new Set(animals.flatMap((animal) => animal.user_id ? [animal.user_id] : []))];
  const profilesById = new Map<string, SmsProfile>();
  for (let offset = 0; offset < userIds.length; offset += RECIPIENT_PAGE_SIZE) {
    const ids = userIds.slice(offset, offset + RECIPIENT_PAGE_SIZE);
    const { data, error } = await db
      .from("profiles")
      .select("id, full_name, username, role, status, contact_number")
      .in("id", ids);
    if (error) return { error: error.message };
    for (const profile of (data ?? []) as SmsProfile[]) profilesById.set(profile.id, profile);
  }

  const targetsByPhone = new Map<string, SmsTarget>();
  for (const animal of animals) {
    if (!animal.user_id) continue;
    const profile = profilesById.get(animal.user_id);
    if (!profile || profile.role !== "client" || profile.status !== "active") continue;
    const phone = normalizePhilippineNumber(profile.contact_number ?? "")
      ?? normalizePhilippineNumber(animal.contact_number ?? "");
    if (!phone || targetsByPhone.has(phone)) continue;
    targetsByPhone.set(phone, { name: profileName(profile), phone });
  }

  return { targets: [...targetsByPhone.values()], dueDate };
}

export async function getSmsRecipientOptions(): Promise<{
  recipients: { id: string; label: string }[];
  error?: string;
}> {
  const access = await requireSmsAccess();
  if ("error" in access) return { recipients: [], error: access.error };

  const recipients: { id: string; label: string }[] = [];
  for (let offset = 0; ; offset += RECIPIENT_PAGE_SIZE) {
    const { data, error } = await access.db
      .from("profiles")
      .select("id, full_name, username, role, status, contact_number")
      .eq("role", "client")
      .eq("status", "active")
      .order("full_name", { ascending: true })
      .range(offset, offset + RECIPIENT_PAGE_SIZE - 1);
    if (error) return { recipients: [], error: error.message };

    const rows = (data ?? []) as SmsProfile[];
    for (const profile of rows) {
      const phone = normalizePhilippineNumber(profile.contact_number ?? "");
      if (phone) recipients.push({ id: profile.id, label: `${profileName(profile)} · •••• ${phone.slice(-4)}` });
    }
    if (rows.length < RECIPIENT_PAGE_SIZE) break;
  }

  return { recipients };
}

export async function previewSmsRecipients(audienceInput: unknown): Promise<{
  count?: number;
  dueDate?: string;
  fingerprint?: string;
  names?: string[];
  error?: string;
}> {
  const access = await requireSmsAccess();
  if ("error" in access) return { error: access.error };
  const audience = parseAudience(audienceInput);
  if (!audience) return { error: "Choose a valid SMS audience." };

  const result = await getSmsTargets(access.db, audience);
  if ("error" in result) return { error: result.error };
  if (result.targets.length > MAX_BATCH_RECIPIENTS) {
    return { error: `This batch has ${result.targets.length} recipients. Semaphore allows up to ${MAX_BATCH_RECIPIENTS} per message.` };
  }
  return {
    count: result.targets.length,
    dueDate: result.dueDate,
    fingerprint: fingerprintTargets(result.targets, result.dueDate),
    names: result.targets.slice(0, 5).map((target) => target.name),
  };
}

export async function sendCustomSms(
  audienceInput: unknown,
  messageInput: unknown,
  expectedCount: unknown,
  expectedFingerprint: unknown,
): Promise<{ sent: number; failed: number; error?: string; detail?: string; warning?: string }> {
  const access = await requireSmsAccess();
  if ("error" in access) return { sent: 0, failed: 0, error: access.error };

  const audience = parseAudience(audienceInput);
  if (!audience) return { sent: 0, failed: 0, error: "Choose a valid SMS audience." };
  if (typeof messageInput !== "string") return { sent: 0, failed: 0, error: "Enter a message." };
  const message = messageInput.trim();
  if (!message || message.length > 320) return { sent: 0, failed: 0, error: "Enter a message up to 320 characters." };
  if (typeof expectedCount !== "number" || !Number.isInteger(expectedCount) || expectedCount < 1 || expectedCount > MAX_BATCH_RECIPIENTS) {
    return { sent: 0, failed: 0, error: "Preview the recipients before sending." };
  }
  if (typeof expectedFingerprint !== "string" || !/^[0-9a-f]{64}$/.test(expectedFingerprint)) {
    return { sent: 0, failed: 0, error: "Review the recipients before sending." };
  }

  const targetResult = await getSmsTargets(access.db, audience);
  if ("error" in targetResult) return { sent: 0, failed: 0, error: targetResult.error };
  const targets = targetResult.targets;
  if (targets.length === 0) return { sent: 0, failed: 0, error: "There are no eligible recipients." };
  if (targets.length !== expectedCount) {
    return { sent: 0, failed: 0, error: "The recipient list changed. Review the recipients again before sending." };
  }
  if (fingerprintTargets(targets, targetResult.dueDate) !== expectedFingerprint) {
    return { sent: 0, failed: 0, error: "The recipient list changed. Review the recipients again before sending." };
  }

  const audienceLabel = audience.mode === "individual"
    ? `client ${targets[0].name}`
    : audience.mode === "selected"
      ? "selected clients"
      : `clients with vaccinations due on ${targetResult.dueDate}`;
  const notes = `Custom SMS attempt to ${targets.length} ${audienceLabel}.`;
  const { data: auditEntry, error: auditInsertError } = await access.db
    .from("audit_log")
    .insert({
      user_id: access.userId,
      action: "SMS_ATTEMPT",
      table_name: "sms",
      notes,
    })
    .select("id")
    .single();
  if (auditInsertError) {
    console.error("Could not record SMS attempt:", auditInsertError.message);
    return { sent: 0, failed: 0, error: "Could not record the SMS attempt; nothing was sent." };
  }

  const history = await startMessageHistory(access.db, targets.map((target) => ({
    channel: "sms",
    message_type: "custom",
    recipient_name: target.name,
    recipient_address: target.phone,
    sent_by: access.sender,
  })));
  if ("error" in history) return { sent: 0, failed: 0, error: history.error };

  const delivery = await sendSmsBatch(targets.map((target) => target.phone), message);
  const delivered = targets.map((_, index) => !delivery.error && !delivery.results[index]?.error);
  const sent = delivered.filter(Boolean).length;
  const failed = targets.length - sent;
  const providerError = delivery.error ?? delivery.results.find((result) => result.error)?.error;
  const historySaved = await completeMessageHistory(access.db, history.ids, delivered);
  const outcome = `Custom SMS: ${sent} sent, ${failed} failed out of ${targets.length}.${providerError ? ` Error: ${providerError.slice(0, 120)}` : ""}`;
  const { error: auditUpdateError } = await access.db
    .from("audit_log")
    .update({
      action: sent > 0 ? "SMS_SENT" : "SMS_ATTEMPT",
      notes: outcome,
    })
    .eq("id", auditEntry.id);
  const warnings = [
    auditUpdateError ? "SMS results were returned, but the audit record could not be updated." : undefined,
    !historySaved ? "SMS results were returned, but sent-message history could not be updated." : undefined,
  ].filter(Boolean);
  if (auditUpdateError) {
    console.error("Could not update SMS audit result:", auditUpdateError.message);
  }

  return {
    sent,
    failed,
    error: sent === 0 ? providerError ?? "Semaphore did not accept the SMS." : undefined,
    detail: sent > 0 && failed > 0 ? providerError : undefined,
    warning: warnings.length > 0 ? warnings.join(" ") : undefined,
  };
}

export async function sendLguTestSms(
  recipientInput: unknown,
  messageInput: unknown,
): Promise<{ messageId?: string; error?: string; providerDetail?: string; warning?: string }> {
  const access = await requireLguSmsAccess();
  if ("error" in access) return { error: access.error };
  if (typeof recipientInput !== "string") return { error: "Enter a valid Philippine mobile number." };
  if (typeof messageInput !== "string") return { error: "Enter a message." };

  const recipient = normalizePhilippineNumber(recipientInput);
  if (!recipient) return { error: "Enter a valid Philippine mobile number." };
  const message = messageInput.trim();
  if (!message || message.length > 320) return { error: "Enter a message up to 320 characters." };

  const attemptNotes = `LGU test SMS to number ending ${recipient.slice(-4)} by "${access.username}".`;
  const { data: auditEntry, error: auditInsertError } = await access.db
    .from("audit_log")
    .insert({
      user_id: null,
      action: "SMS_ATTEMPT",
      table_name: "sms",
      notes: attemptNotes,
    })
    .select("id")
    .single();
  if (auditInsertError) {
    console.error("Could not record LGU test SMS attempt:", auditInsertError.message);
    return { error: "Could not record the SMS attempt; nothing was sent." };
  }

  const history = await startMessageHistory(access.db, [{
    channel: "sms",
    message_type: "test",
    recipient_name: null,
    recipient_address: recipient,
    sent_by: access.username,
  }]);
  if ("error" in history) return { error: history.error };

  const delivery = await sendSms(recipient, message);
  const providerDetail = delivery.providerDetail ? ` Provider response: ${delivery.providerDetail}` : "";
  const historySaved = await completeMessageHistory(access.db, history.ids, [!delivery.error]);
  const notes = delivery.error
    ? `LGU test SMS failed to number ending ${recipient.slice(-4)}. Error: ${delivery.error.slice(0, 120)}${providerDetail}`
    : `LGU test SMS sent to number ending ${recipient.slice(-4)}.`;
  const { error: auditUpdateError } = await access.db
    .from("audit_log")
    .update({
      action: delivery.error ? "SMS_ATTEMPT" : "SMS_SENT",
      notes,
    })
    .eq("id", auditEntry.id);
  if (auditUpdateError) {
    console.error("Could not update LGU test SMS audit result:", auditUpdateError.message);
  }

  return {
    messageId: delivery.messageId,
    error: delivery.error,
    providerDetail: delivery.providerDetail,
    warning: [
      auditUpdateError ? "The SMS result could not be saved to the audit log." : undefined,
      !historySaved ? "The SMS result could not be saved to sent-message history." : undefined,
    ].filter(Boolean).join(" ") || undefined,
  };
}
