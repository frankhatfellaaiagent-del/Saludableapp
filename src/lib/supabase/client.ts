"use client";
import { createBrowserClient } from "@supabase/ssr";
import { publicEnv } from "../env";

/** Browser client. Uses the publishable key; every query is subject to RLS. */
export function createClient() {
  return createBrowserClient(publicEnv.supabaseUrl, publicEnv.supabaseKey);
}
