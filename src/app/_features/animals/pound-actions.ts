"use server";

import { createAdminClient } from "@/lib/supabase-admin";
import { getAuthenticatedUser } from "@/lib/supabase-server";
import { logAudit } from "@/lib/audit";
import { getLguSession } from "@/app/lgu/actions";

const POUND_STATUSES = ["Under Observation", "Up for Adoption", "Reclaimed"] as const;
export type PoundStatus = (typeof POUND_STATUSES)[number];

export async function updatePoundStatus(
  animalId: number,
  status: PoundStatus
): Promise<{ error?: string }> {
  if (!POUND_STATUSES.includes(status)) return { error: "Invalid status." };

  const db = createAdminClient();
  if (!db) return { error: "Service unavailable." };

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
      return { error: "Only Staff or LGU accounts can update pound status." };
    }
    userId = user.id;
  }

  const { data: updated, error } = await db.from("animals").update({ pound_status: status })
    .eq("id", animalId)
    .eq("classification", "Stray")
    .select("id")
    .maybeSingle();
  if (error) return { error: error.message };
  if (!updated) return { error: "Stray animal record not found." };
  await logAudit(db, { userId, action: "UPDATE", tableName: "animals", recordId: animalId, notes: `${actor} changed pound status to "${status}".` });
  return {};
}
