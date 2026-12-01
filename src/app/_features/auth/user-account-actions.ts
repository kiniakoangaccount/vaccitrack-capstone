"use server";

import { createAuthenticatedClient } from "@/lib/supabase-server";
import { createManagedAccount, type ManagedAccountInput } from "@/lib/managed-account";

export async function createStaffManagedAccount(input: ManagedAccountInput) {
  const client = await createAuthenticatedClient();
  if (!client) return { error: "Account creation is unavailable." };
  const { data: { user } } = await client.auth.getUser();
  if (!user) return { error: "Sign in with a staff account to continue." };

  const { data: profile } = await client.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profile?.role !== "staff") return { error: "Only staff accounts can create user accounts." };
  const account = input.role === "staff" ? { ...input, status: "pending" as const } : input;
  return createManagedAccount(account, { userId: user.id, label: `Staff ${user.id}` });
}
