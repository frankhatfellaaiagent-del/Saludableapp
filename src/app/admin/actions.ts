"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { normalizeReview } from "@/lib/submissions";
import { getActiveRules, getProductByGtin } from "@/lib/catalog";
import { generateApiKey } from "@/lib/ingest/api-key";
import { logSystemError } from "@/lib/supabase/admin";
import type { FormResult } from "@/components/ProductDataForm";

async function requireAdmin() {
  const user = await getSessionUser();
  return user?.role === "admin" ? user : null;
}

/**
 * Verify → publish. The database function `publish_submission` re-checks
 * the admin role, so this action cannot be used to bypass it.
 */
export async function approveSubmission(
  submissionId: string, input: unknown, extra: { novaGroup: number | null; notes: string },
): Promise<FormResult> {
  if (!(await requireAdmin())) return { ok: false, error: "Solo administración puede publicar." };
  if (!z.uuid().safeParse(submissionId).success) return { ok: false, error: "Envío inválido." };
  const nova = z.number().int().min(1).max(4).nullable().safeParse(extra?.novaGroup ?? null);
  if (!nova.success) return { ok: false, error: "Nivel NOVA inválido." };
  const review = normalizeReview(input);
  if (!review.ok) return review;
  if (!review.data.gtin) return { ok: false, error: "Para publicar se necesita un código de barras válido." };

  const supabase = await createClient();
  const { error: saveError } = await supabase.from("submissions")
    .update({ reviewed: review.data, gtin: review.data.gtin, completeness: review.completeness }).eq("id", submissionId);
  if (saveError) return { ok: false, error: "No se pudo guardar la revisión." };

  const { data: published, error } = await supabase.rpc("publish_submission", {
    p_submission_id: submissionId, p_nova_group: nova.data, p_notes: extra?.notes?.trim().slice(0, 1000) || null,
  });
  if (error) return { ok: false, error: `No se pudo publicar: ${error.message}` };

  // Store the assessment snapshot for this formulation + methodology.
  try {
    const [detail, active] = await Promise.all([getProductByGtin(supabase, review.data.gtin), getActiveRules(supabase)]);
    if (detail && active.id) {
      await supabase.from("product_scores").upsert({
        formulation_id: (published as { formulation_id: string }).formulation_id,
        methodology_version_id: active.id,
        nutrition: detail.assessment.nutrition, processing: detail.assessment.processing,
        ingredients: detail.assessment.ingredients, data_quality: detail.assessment.data_quality,
        computed_at: new Date().toISOString(),
      }, { onConflict: "formulation_id,methodology_version_id" });
    }
  } catch (e) {
    await logSystemError("score_after_publish", e, { submissionId });
  }

  revalidatePath("/admin");
  redirect(`/admin/revision?publicado=${review.data.gtin}`);
}

export async function rejectSubmission(form: FormData) {
  if (!(await requireAdmin())) return;
  const parsed = z.object({
    id: z.uuid(), reason: z.string().trim().min(3).max(500), duplicate: z.literal("1").optional(),
  }).safeParse({ id: form.get("id"), reason: form.get("reason"), duplicate: form.get("duplicate") ?? undefined });
  if (!parsed.success) redirect(`/admin/revision/${form.get("id")}?error=motivo`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("reject_submission", {
    p_submission_id: parsed.data.id, p_reason: parsed.data.reason, p_duplicate: parsed.data.duplicate === "1",
  });
  if (error) redirect(`/admin/revision/${parsed.data.id}?error=rechazo`);
  revalidatePath("/admin");
  redirect("/admin/revision?rechazado=1");
}

export type KeyState = { key?: string; error?: string };

/** Creates an ingestion API key. The key is returned once and only its hash is stored. */
export async function createApiClient(_: KeyState, form: FormData): Promise<KeyState> {
  const user = await requireAdmin();
  if (!user) return { error: "Solo administración." };
  const name = z.string().trim().min(3).max(80).safeParse(form.get("name"));
  if (!name.success) return { error: "Indicá un nombre de al menos 3 caracteres." };
  const { key, prefix, hash } = generateApiKey();
  const supabase = await createClient();
  const { error } = await supabase.from("api_clients").insert({ name: name.data, key_prefix: prefix, key_hash: hash, created_by: user.id });
  if (error) return { error: "No se pudo crear la clave." };
  revalidatePath("/admin/claves");
  return { key };
}

export async function setApiClientActive(form: FormData) {
  if (!(await requireAdmin())) return;
  const id = z.uuid().safeParse(form.get("id"));
  if (!id.success) return;
  const supabase = await createClient();
  await supabase.from("api_clients").update({ is_active: form.get("active") === "1" }).eq("id", id.data);
  revalidatePath("/admin/claves");
}
