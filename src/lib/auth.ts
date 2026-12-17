import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { createClient } from "./supabase/server";
import { isSupabaseConfigured } from "./env";

export type AppRole = "admin" | "collector" | "researcher" | "consumer";
export type SessionUser = { id: string; email: string | null; role: AppRole; fullName: string | null };

/** Current user with role, verified against the auth server. Null when signed out. */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  // Always evaluated per request: a session must never be baked into a static page.
  await connection();
  if (!isSupabaseConfigured()) return null;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: profile } = await supabase.from("profiles").select("role, full_name").eq("id", user.id).maybeSingle();
  return {
    id: user.id,
    email: user.email ?? null,
    role: (profile?.role as AppRole) ?? "consumer",
    fullName: profile?.full_name ?? null,
  };
});

/**
 * Page/action guard. RLS is the real enforcement; this gives a clean
 * redirect instead of an empty screen.
 */
export async function requireRole(roles: AppRole[], next: string): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);
  if (!roles.includes(user.role)) redirect("/perfil?sin-permiso=1");
  return user;
}

export const STAFF_COLLECT: AppRole[] = ["admin", "collector"];
