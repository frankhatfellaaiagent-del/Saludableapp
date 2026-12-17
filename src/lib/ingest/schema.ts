import { z } from "zod";
import { checkGtin, GTIN_ERROR_ES } from "../gtin";
import {
  ALLERGEN_CODES, CATEGORY_SLUGS, NUTRIENT_KEYS, splitIngredients,
  type ProductData,
} from "../schemas/product-data";

/**
 * Contract for research ingestion (JSON API and CSV).
 * See docs/RESEARCH_PROTOCOL.md and docs/API_SPEC.md.
 */

const optNum = z.number().nonnegative().nullish();
const optStr = (max: number) => z.string().trim().max(max).nullish();

export const SOURCE_TYPES = [
  "manufacturer_website", "manufacturer_catalog", "manufacturer_direct",
  "retailer_catalog", "gs1", "government", "other",
] as const;

export const sourceSchema = z.object({
  type: z.enum(SOURCE_TYPES),
  title: z.string().trim().min(3).max(300),
  url: z.url().max(2000).nullish(),
  publisher: optStr(200),
  retrieved_at: z.iso.datetime({ offset: true }).or(z.iso.date()),
  license: optStr(200),
  usage_permission: optStr(300),
}).refine((s) => s.type === "manufacturer_direct" || s.type === "other" || !!s.url, {
  message: "source.url is required for published sources",
  path: ["url"],
});

const nutritionInput = z.object({
  basis: z.enum(["per_100g", "per_100ml", "per_serving"]),
  serving_size: optNum,
  serving_unit: optStr(20),
  servings_per_container: optNum,
  ...Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, optNum])) as Record<(typeof NUTRIENT_KEYS)[number], typeof optNum>,
});

export const ingestRecordSchema = z.object({
  gtin: z.string().trim(),
  market: z.string().length(2).toUpperCase().default("CR"),
  product: z.object({
    name: z.string().trim().min(2).max(200),
    brand: optStr(120),
    manufacturer: optStr(200),
    category_slug: z.enum(CATEGORY_SLUGS).nullish(),
    description: optStr(500),
  }),
  variant: z.object({
    variant_name: optStr(120),
    net_quantity: z.number().positive().nullish(),
    net_quantity_unit: z.enum(["g", "kg", "ml", "l", "unit"]).nullish(),
    packaging_type: optStr(60),
  }).default({}),
  ingredients_text: optStr(6000),
  ingredients: z.array(z.object({
    text: z.string().trim().min(1).max(300),
    percentage: z.number().min(0).max(100).nullish(),
  })).max(200).nullish(),
  nutrition: nutritionInput.nullish(),
  allergens: z.object({
    contains: z.array(z.enum(ALLERGEN_CODES)).default([]),
    may_contain: z.array(z.enum(ALLERGEN_CODES)).default([]),
  }).default({ contains: [], may_contain: [] }),
  source: sourceSchema,
  // Research can never self-certify data as verified.
  verification_status: z.enum(["unverified", "preliminary"]).default("preliminary"),
  confidence: z.number().min(0).max(1).nullish(),
  known_limitations: optStr(1000),
});
export type IngestRecord = z.infer<typeof ingestRecordSchema>;

export const ingestBatchSchema = z.object({
  task_id: z.string().trim().regex(/^[A-Z]{2,5}-\d{4}-\d{3,6}$/, "task_id must look like RH-2026-0001"),
  records: z.array(z.unknown()).min(1).max(500),
});

export type RecordError = { index: number; gtin: string | null; errors: string[] };
export type ValidRecord = { index: number; record: IngestRecord; data: ProductData & { source: IngestRecord["source"] } };

const n = <T>(v: T | null | undefined): T | null => v ?? null;

export function toProductData(r: IngestRecord): ValidRecord["data"] {
  const nut = r.nutrition;
  return {
    gtin: r.gtin,
    product: {
      name: r.product.name, brand: n(r.product.brand), manufacturer: n(r.product.manufacturer),
      category_slug: n(r.product.category_slug), description: n(r.product.description),
    },
    variant: {
      variant_name: n(r.variant.variant_name), net_quantity: n(r.variant.net_quantity),
      net_quantity_unit: n(r.variant.net_quantity_unit), packaging_type: n(r.variant.packaging_type),
    },
    ingredients_text: n(r.ingredients_text),
    ingredients: r.ingredients?.map((i) => ({ text: i.text, percentage: n(i.percentage) }))
      ?? (r.ingredients_text ? splitIngredients(r.ingredients_text).map((text) => ({ text, percentage: null })) : []),
    nutrition: nut ? {
      basis: nut.basis, serving_size: n(nut.serving_size), serving_unit: n(nut.serving_unit),
      servings_per_container: n(nut.servings_per_container),
      energy_kcal: n(nut.energy_kcal), energy_kj: n(nut.energy_kj), fat_g: n(nut.fat_g),
      saturated_fat_g: n(nut.saturated_fat_g), trans_fat_g: n(nut.trans_fat_g),
      cholesterol_mg: n(nut.cholesterol_mg), carbohydrates_g: n(nut.carbohydrates_g),
      sugars_g: n(nut.sugars_g), added_sugars_g: n(nut.added_sugars_g), fiber_g: n(nut.fiber_g),
      protein_g: n(nut.protein_g), sodium_mg: n(nut.sodium_mg),
    } : null,
    allergens: r.allergens,
    source: r.source,
  };
}

/** Internal-consistency checks that catch transcription errors. */
export function plausibilityWarnings(r: IngestRecord): string[] {
  const w: string[] = [];
  const x = r.nutrition;
  if (!x) return w;
  const le = (a: number | null | undefined, b: number | null | undefined, msg: string) => {
    if (a != null && b != null && a > b + 0.5) w.push(msg);
  };
  le(x.saturated_fat_g, x.fat_g, "nutrition: saturated_fat_g exceeds fat_g");
  le(x.trans_fat_g, x.fat_g, "nutrition: trans_fat_g exceeds fat_g");
  le(x.sugars_g, x.carbohydrates_g, "nutrition: sugars_g exceeds carbohydrates_g");
  le(x.added_sugars_g, x.sugars_g, "nutrition: added_sugars_g exceeds sugars_g");
  if (x.basis !== "per_serving") {
    const macros = (x.fat_g ?? 0) + (x.carbohydrates_g ?? 0) + (x.protein_g ?? 0);
    if (macros > 100.5) w.push("nutrition: fat + carbohydrates + protein exceed 100 g per 100 g/ml");
    if (x.energy_kcal != null && x.energy_kcal > 900) w.push("nutrition: energy_kcal above 900 per 100 g/ml");
  }
  if (x.energy_kcal != null && x.fat_g != null && x.carbohydrates_g != null && x.protein_g != null) {
    const est = x.fat_g * 9 + x.carbohydrates_g * 4 + x.protein_g * 4;
    if (est > 50 && Math.abs(est - x.energy_kcal) / est > 0.3) {
      w.push(`nutrition: energy_kcal (${x.energy_kcal}) differs >30% from macro estimate (${Math.round(est)})`);
    }
  }
  return w;
}

export function validateBatch(records: unknown[]): {
  valid: (ValidRecord & { warnings: string[] })[];
  invalid: RecordError[];
} {
  const valid: (ValidRecord & { warnings: string[] })[] = [];
  const invalid: RecordError[] = [];
  const seen = new Map<string, number>();

  records.forEach((raw, index) => {
    const rawGtin = typeof (raw as { gtin?: unknown })?.gtin === "string" ? (raw as { gtin: string }).gtin : null;
    const parsed = ingestRecordSchema.safeParse(raw);
    const errors: string[] = [];
    if (!parsed.success) {
      for (const issue of parsed.error.issues) errors.push(`${issue.path.join(".") || "(record)"}: ${issue.message}`);
    }
    const gtin = checkGtin(rawGtin);
    if (!gtin.ok) errors.push(`gtin: ${GTIN_ERROR_ES[gtin.reason]}`);
    else if (seen.has(gtin.gtin)) errors.push(`gtin: duplicated inside this batch (first at index ${seen.get(gtin.gtin)})`);

    if (errors.length > 0 || !parsed.success || !gtin.ok) {
      invalid.push({ index, gtin: rawGtin, errors });
      return;
    }
    seen.set(gtin.gtin, index);
    const record = { ...parsed.data, gtin: gtin.gtin };
    valid.push({ index, record, data: toProductData(record), warnings: plausibilityWarnings(record) });
  });
  return { valid, invalid };
}
