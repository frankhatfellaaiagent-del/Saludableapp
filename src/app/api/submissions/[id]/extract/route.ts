import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient, logSystemError } from "@/lib/supabase/admin";
import { isExtractionRunning } from "@/lib/submissions";
import { extractLabel, isExtractionConfigured, type LabelImage } from "@/lib/ai/extract-label";
import { checkGtin } from "@/lib/gtin";
import { completeness, DRAFT_RULES } from "@/lib/scoring";

export const maxDuration = 120;

/**
 * Runs AI extraction for one submission.
 * Reads go through the caller's session (RLS decides what they can see);
 * the result is written with the service client because `extracted` is a
 * server-only field.
 */
export async function POST(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return NextResponse.json({ error: "invalid_id" }, { status: 400 });

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const admin = createAdminClient();
  if (!admin || !isExtractionConfigured()) {
    return NextResponse.json({ error: "extraction_not_configured" }, { status: 503 });
  }

  const { data: submission } = await supabase.from("submissions")
    .select("id, status, gtin, submitted_by, created_at, updated_at").eq("id", id.data).maybeSingle();
  if (!submission) return NextResponse.json({ error: "not_found" }, { status: 404 });
  // "extracting" may only be retried once it has clearly stalled.
  const stalled = submission.status === "extracting" && !isExtractionRunning(submission);
  if (!stalled && !["uploaded", "error", "extracted"].includes(submission.status)) {
    return NextResponse.json({ error: "invalid_status", status: submission.status }, { status: 409 });
  }

  const { data: allowed } = await admin.rpc("check_rate_limit", { p_key: `extract:${user.id}`, p_limit: 60, p_window_seconds: 3600 });
  if (allowed === false) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  const { data: photos } = await supabase.from("product_photos").select("kind, storage_path").eq("submission_id", submission.id);
  if (!photos?.length) return NextResponse.json({ error: "no_photos" }, { status: 422 });

  await admin.from("submissions").update({ status: "extracting", ai_error: null }).eq("id", submission.id);

  try {
    const images: LabelImage[] = [];
    for (const kind of ["front", "barcode", "ingredients", "nutrition", "other"]) {
      for (const photo of photos.filter((p) => p.kind === kind)) {
        const { data: blob, error } = await supabase.storage.from("product-photos").download(photo.storage_path);
        if (error || !blob) throw new Error(`No se pudo leer la foto (${photo.kind}).`);
        images.push({ kind: photo.kind, mediaType: "image/jpeg", base64: Buffer.from(await blob.arrayBuffer()).toString("base64") });
      }
    }

    const result = await extractLabel(images, submission.gtin);
    await admin.from("ai_usage_logs").insert({
      submission_id: submission.id, purpose: "label_extraction", model: result.model,
      input_tokens: result.usage?.inputTokens ?? 0, output_tokens: result.usage?.outputTokens ?? 0,
      cost_usd: result.usage?.costUsd ?? 0, duration_ms: result.usage?.durationMs ?? null,
      success: result.ok, error: result.ok ? null : result.error,
    });

    if (!result.ok) {
      await admin.from("submissions").update({ status: "error", ai_error: result.error, ai_model: result.model }).eq("id", submission.id);
      return NextResponse.json({ error: "extraction_failed", message: result.error }, { status: 502 });
    }

    const data = result.data;
    // A scanned code is more reliable than one read from a photo.
    const gtinCheck = checkGtin(submission.gtin ?? data.gtin);
    const gtin = gtinCheck.ok ? gtinCheck.gtin : null;
    const score = completeness({
      gtin, product_name: data.product.name, brand: data.product.brand, net_quantity: data.variant.net_quantity,
      ingredients_text: data.ingredients_text, nutrition: data.nutrition ? [data.nutrition] : [],
    }, DRAFT_RULES);

    await admin.from("submissions").update({
      status: "extracted", extracted: { ...data, gtin }, gtin, ai_model: result.model, ai_error: null,
      completeness: score.score,
      known_limitations: [data.notes, data.unreadable_fields.length ? `No legible: ${data.unreadable_fields.join(", ")}` : null].filter(Boolean).join(" ") || null,
    }).eq("id", submission.id);

    return NextResponse.json({ ok: true, completeness: score.score });
  } catch (error) {
    await logSystemError("extract", error, { submission_id: submission.id });
    await admin.from("submissions").update({ status: "error", ai_error: error instanceof Error ? error.message : "Error inesperado" }).eq("id", submission.id);
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
}
