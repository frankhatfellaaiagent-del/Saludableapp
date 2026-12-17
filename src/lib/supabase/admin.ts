import "server-only";
import { createClient } from "@supabase/supabase-js";
import { publicEnv } from "../env";

/**
 * Service client. BYPASSES RLS — use only in trusted server code
 * (ingestion API, usage logs, rate limiting). Never import from a
 * client component; `server-only` makes that a build error.
 */
export function createAdminClient() {
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!publicEnv.supabaseUrl || !secret) return null;
  return createClient(publicEnv.supabaseUrl, secret, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Best-effort operational logging; must never break the request. */
export async function logSystemError(context: string, error: unknown, details?: Record<string, unknown>) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[${context}]`, message, details ?? "");
  try {
    await createAdminClient()?.from("system_errors").insert({ context, message: message.slice(0, 2000), details });
  } catch {
    /* ignore */
  }
}
