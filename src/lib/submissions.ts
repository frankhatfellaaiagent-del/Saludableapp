import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { emptyProductData, productDataSchema, splitIngredients, type ProductData } from "./schemas/product-data";
import { checkGtin, GTIN_ERROR_ES } from "./gtin";
import { completeness, DRAFT_RULES } from "./scoring";

export type SubmissionRow = {
  id: string; channel: string; status: string; gtin: string | null; created_at: string; updated_at: string; collected_at: string;
  price: number | null; currency: string | null; store_location: string | null; submitted_by: string | null;
  raw_payload: unknown; extracted: unknown; reviewed: unknown; ai_error: string | null; ai_model: string | null;
  completeness: number | null; confidence: number | null; known_limitations: string | null; review_notes: string | null;
  research_task_id: string | null; duplicate_of_variant_id: string | null; published_variant_id: string | null;
  retailer: { name: string } | null;
};

export const STATUS_ES: Record<string, { label: string; tone: string }> = {
  draft: { label: "Borrador", tone: "bg-paper text-muted ring-1 ring-line" },
  uploaded: { label: "En cola", tone: "bg-paper text-muted ring-1 ring-line" },
  extracting: { label: "Leyendo etiqueta…", tone: "bg-mango-soft text-ink" },
  extracted: { label: "Listo para revisar", tone: "bg-mango text-ink" },
  needs_review: { label: "En verificación", tone: "bg-leaf-soft text-leaf-dark" },
  approved: { label: "Publicado", tone: "bg-leaf text-white" },
  rejected: { label: "Rechazado", tone: "bg-achiote-soft text-achiote" },
  duplicate: { label: "Duplicado", tone: "bg-paper text-muted ring-1 ring-line" },
  error: { label: "Error de lectura", tone: "bg-achiote-soft text-achiote" },
};

/** Best current view of a submission's data: human review wins over AI, AI over raw research. */
export function currentData(s: Pick<SubmissionRow, "reviewed" | "extracted" | "raw_payload" | "gtin">): ProductData {
  const base = emptyProductData(s.gtin);
  const raw = (s.reviewed ?? s.extracted ?? s.raw_payload) as Partial<ProductData> | null;
  if (!raw) return base;
  return {
    gtin: s.gtin ?? raw.gtin ?? null,
    product: { ...base.product, ...raw.product },
    variant: { ...base.variant, ...raw.variant },
    ingredients_text: raw.ingredients_text ?? null,
    ingredients: raw.ingredients ?? [],
    nutrition: raw.nutrition ?? null,
    allergens: { ...base.allergens, ...raw.allergens },
  };
}

export function unreadableFields(s: Pick<SubmissionRow, "extracted" | "reviewed">): string[] {
  if (s.reviewed) return [];
  const list = (s.extracted as { unreadable_fields?: unknown } | null)?.unreadable_fields;
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
}

/** Validates form data coming from a client and rebuilds derived fields server-side. */
export function normalizeReview(input: unknown):
  | { ok: true; data: ProductData; completeness: number }
  | { ok: false; error: string } {
  const parsed = productDataSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: `Dato inválido en ${issue.path.join(".")}: ${issue.message}` };
  }
  const data = parsed.data;
  if (data.gtin) {
    const gtin = checkGtin(data.gtin);
    if (!gtin.ok) return { ok: false, error: GTIN_ERROR_ES[gtin.reason] };
    data.gtin = gtin.gtin;
  }
  data.ingredients = data.ingredients_text
    ? splitIngredients(data.ingredients_text).map((text) => ({ text: text.slice(0, 300), percentage: null }))
    : [];
  const score = completeness({
    gtin: data.gtin, product_name: data.product.name, brand: data.product.brand,
    net_quantity: data.variant.net_quantity, ingredients_text: data.ingredients_text,
    nutrition: data.nutrition ? [data.nutrition] : [],
  }, DRAFT_RULES);
  return { ok: true, data, completeness: score.score };
}

export async function signedPhotoUrls(supabase: SupabaseClient, submissionId: string) {
  const { data: photos } = await supabase.from("product_photos").select("kind, storage_path").eq("submission_id", submissionId);
  if (!photos?.length) return [];
  const { data: signed } = await supabase.storage.from("product-photos").createSignedUrls(photos.map((p) => p.storage_path), 3600);
  return photos.map((p, i) => ({ kind: p.kind as string, url: signed?.[i]?.signedUrl ?? null })).filter((p): p is { kind: string; url: string } => !!p.url);
}

/**
 * True while label reading is (probably) still running. A submission that has
 * been waiting too long is treated as stalled so the person can type the data
 * instead of being stuck on a spinner (extraction not configured, lost request…).
 */
export function isExtractionRunning(s: { status: string; created_at: string; updated_at?: string | null }, now = Date.now()) {
  if (s.status === "uploaded") return now - new Date(s.created_at).getTime() < 45_000;
  if (s.status === "extracting") return now - new Date(s.updated_at ?? s.created_at).getTime() < 180_000;
  return false;
}
