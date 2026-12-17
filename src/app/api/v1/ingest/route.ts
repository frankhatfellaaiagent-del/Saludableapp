import { NextResponse } from "next/server";
import { createAdminClient, logSystemError } from "@/lib/supabase/admin";
import { parseApiKey, verifyApiKey } from "@/lib/ingest/api-key";
import { ingestBatchSchema, validateBatch } from "@/lib/ingest/schema";
import { csvRowToRecord, parseCsv } from "@/lib/ingest/csv";
import { completeness, DRAFT_RULES } from "@/lib/scoring";

export const maxDuration = 60;
const MAX_BODY_BYTES = 2_000_000;

const json = (body: unknown, status: number, headers?: Record<string, string>) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

/**
 * POST /api/v1/ingest — research data intake (JSON or CSV).
 *
 * Everything lands in `submissions` with status `needs_review`. This
 * endpoint cannot create or modify verified catalogue records.
 * Contract: docs/API_SPEC.md.
 */
export async function POST(request: Request) {
  const admin = createAdminClient();
  if (!admin) return json({ error: "service_unavailable" }, 503);

  // --- authentication -------------------------------------------------
  const parsedKey = parseApiKey(request.headers.get("authorization"));
  if (!parsedKey) return json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
  const { data: client } = await admin.from("api_clients")
    .select("id, key_hash, scopes, is_active, rate_limit_per_minute").eq("key_prefix", parsedKey.prefix).maybeSingle();
  if (!client || !client.is_active || !verifyApiKey(parsedKey.key, client.key_hash)) {
    return json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
  }
  if (!client.scopes.includes("ingest:write")) return json({ error: "forbidden" }, 403);

  const { data: allowed } = await admin.rpc("check_rate_limit", {
    p_key: `ingest:${client.id}`, p_limit: client.rate_limit_per_minute, p_window_seconds: 60,
  });
  if (allowed === false) return json({ error: "rate_limited" }, 429, { "Retry-After": "60" });

  // --- body -----------------------------------------------------------
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return json({ error: "payload_too_large", max_bytes: MAX_BODY_BYTES }, 413);
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) return json({ error: "payload_too_large", max_bytes: MAX_BODY_BYTES }, 413);

  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  const isCsv = contentType.includes("text/csv");
  let envelope: unknown;
  if (isCsv) {
    const taskId = new URL(request.url).searchParams.get("task_id");
    envelope = { task_id: taskId, records: parseCsv(text).map(csvRowToRecord) };
  } else if (contentType.includes("application/json")) {
    try { envelope = JSON.parse(text); } catch { return json({ error: "invalid_json" }, 400); }
  } else {
    return json({ error: "unsupported_media_type", accepted: ["application/json", "text/csv"] }, 415);
  }

  const batch = ingestBatchSchema.safeParse(envelope);
  if (!batch.success) {
    return json({ error: "invalid_batch", details: batch.error.issues.map((i) => `${i.path.join(".") || "(body)"}: ${i.message}`) }, 400);
  }

  try {
    const { valid, invalid } = validateBatch(batch.data.records);
    const gtins = valid.map((v) => v.record.gtin);

    // --- duplicate detection --------------------------------------------
    const [{ data: inCatalogue }, { data: inStaging }, { data: markets }] = await Promise.all([
      gtins.length ? admin.from("barcodes").select("gtin, variant_id").in("gtin", gtins) : { data: [] },
      gtins.length ? admin.from("submissions").select("gtin, id").in("gtin", gtins).in("status", ["uploaded", "extracting", "extracted", "needs_review"]) : { data: [] },
      admin.from("countries").select("code"),
    ]);
    const existing = new Map((inCatalogue ?? []).map((b) => [b.gtin, b.variant_id]));
    const pending = new Map((inStaging ?? []).map((s) => [s.gtin, s.id]));
    const knownMarkets = new Set((markets ?? []).map((m) => m.code));

    const { data: batchRow, error: batchError } = await admin.from("ingestion_batches").insert({
      api_client_id: client.id, format: isCsv ? "csv" : "json", task_id: batch.data.task_id, total: batch.data.records.length,
    }).select("id").single();
    if (batchError) throw batchError;

    const results: { index: number; gtin: string | null; status: "accepted" | "rejected"; submission_id?: string; notes?: string[]; errors?: string[] }[] =
      invalid.map((i) => ({ index: i.index, gtin: i.gtin, status: "rejected", errors: i.errors }));
    const rows = [];
    for (const v of valid) {
      if (!knownMarkets.has(v.record.market)) {
        results.push({ index: v.index, gtin: v.record.gtin, status: "rejected", errors: [`market: unknown country code ${v.record.market}`] });
        continue;
      }
      const notes = [...v.warnings];
      if (existing.has(v.record.gtin)) notes.push("gtin already in the verified catalogue; will be reviewed as a possible reformulation");
      if (pending.has(v.record.gtin)) notes.push(`gtin already awaiting review in submission ${pending.get(v.record.gtin)}`);
      const score = completeness({
        gtin: v.data.gtin, product_name: v.data.product.name, brand: v.data.product.brand,
        net_quantity: v.data.variant.net_quantity, ingredients_text: v.data.ingredients_text,
        nutrition: v.data.nutrition ? [v.data.nutrition] : [],
      }, DRAFT_RULES);
      rows.push({
        row: {
          channel: isCsv ? "csv_import" : "research_api", status: "needs_review", api_client_id: client.id,
          ingestion_batch_id: batchRow.id, research_task_id: batch.data.task_id, gtin: v.record.gtin,
          country_code: v.record.market, collected_at: new Date(v.record.source.retrieved_at).toISOString(),
          raw_payload: v.data, confidence: v.record.confidence ?? null, completeness: score.score,
          known_limitations: [v.record.known_limitations, ...v.warnings].filter(Boolean).join(" | ") || null,
          duplicate_of_variant_id: existing.get(v.record.gtin) ?? null,
        },
        index: v.index, notes,
      });
    }

    let duplicates = 0;
    if (rows.length) {
      const { data: inserted, error } = await admin.from("submissions").insert(rows.map((r) => r.row)).select("id");
      if (error) throw error;
      rows.forEach((r, i) => {
        if (r.row.duplicate_of_variant_id) duplicates++;
        results.push({ index: r.index, gtin: r.row.gtin, status: "accepted", submission_id: inserted[i].id, ...(r.notes.length ? { notes: r.notes } : {}) });
      });
    }
    results.sort((a, b) => a.index - b.index);
    const rejected = results.filter((r) => r.status === "rejected");

    await Promise.all([
      admin.from("ingestion_batches").update({
        accepted: rows.length, rejected: rejected.length, duplicates,
        errors: rejected.map((r) => ({ index: r.index, gtin: r.gtin, errors: r.errors })),
      }).eq("id", batchRow.id),
      admin.from("api_clients").update({ last_used_at: new Date().toISOString() }).eq("id", client.id),
      admin.from("research_queue").update({ status: "submitted" }).eq("task_id", batch.data.task_id).in("status", ["open", "in_progress"]),
    ]);

    return json({
      batch_id: batchRow.id, task_id: batch.data.task_id,
      total: batch.data.records.length, accepted: rows.length, rejected: rejected.length, possible_duplicates: duplicates,
      results,
    }, rows.length > 0 ? 201 : 422);
  } catch (error) {
    await logSystemError("ingest", error, { client_id: client.id, task_id: batch.data.task_id });
    return json({ error: "internal_error" }, 500);
  }
}
