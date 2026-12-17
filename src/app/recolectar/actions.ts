"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { normalizeReview } from "@/lib/submissions";
import type { FormResult } from "@/components/ProductDataForm";

/** Collector/consumer confirms or corrects the extracted data and sends it to verification. */
export async function submitReview(submissionId: string, backTo: "/recolectar" | "/aportar", input: unknown): Promise<FormResult> {
  const user = await getSessionUser();
  if (!user) return { ok: false, error: "Tu sesión venció. Ingresá de nuevo." };
  if (!z.uuid().safeParse(submissionId).success) return { ok: false, error: "Envío inválido." };
  const review = normalizeReview(input);
  if (!review.ok) return review;

  const supabase = await createClient();
  // RLS + the guard trigger ensure this only touches the caller's open submissions.
  const { data, error } = await supabase.from("submissions")
    .update({ reviewed: review.data, gtin: review.data.gtin, completeness: review.completeness, status: "needs_review" })
    .eq("id", submissionId).select("id");
  if (error || !data?.length) return { ok: false, error: "No se pudo guardar. Puede que el envío ya esté cerrado." };

  revalidatePath("/recolectar");
  redirect(`${backTo === "/aportar" ? "/aportar" : "/recolectar"}?revisado=${submissionId}`);
}

export async function deleteSubmission(form: FormData) {
  const id = z.uuid().safeParse(form.get("id"));
  if (!id.success) return;
  const supabase = await createClient();
  const { data: photos } = await supabase.from("product_photos").select("storage_path").eq("submission_id", id.data);
  const { data: deleted } = await supabase.from("submissions").delete().eq("id", id.data).select("id");
  if (deleted?.length && photos?.length) {
    await supabase.storage.from("product-photos").remove(photos.map((p) => p.storage_path));
  }
  revalidatePath("/recolectar");
}
