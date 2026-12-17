import { z } from "zod";

/**
 * Canonical shape of product data while it is in staging.
 * Produced by AI extraction, by research ingestion and by human review,
 * and consumed by the SQL function `publish_submission`.
 *
 * Rule: a field that is not printed on the label / present in the source
 * is `null`. Nothing is ever guessed.
 */

const nullableNumber = z.number().nonnegative().nullable();

export const ALLERGEN_CODES = [
  "gluten", "crustaceans", "eggs", "fish", "peanuts",
  "soy", "milk", "tree_nuts", "sesame", "sulfites",
] as const;

export const CATEGORY_SLUGS = [
  "bebidas", "lacteos", "snacks", "cereales", "panaderia", "dulces", "enlatados",
  "salsas", "granos-pastas", "carnes-embutidos", "congelados", "aceites-grasas",
  "infantil", "otros",
] as const;

export const NUTRIENT_KEYS = [
  "energy_kcal", "energy_kj", "fat_g", "saturated_fat_g", "trans_fat_g", "cholesterol_mg",
  "carbohydrates_g", "sugars_g", "added_sugars_g", "fiber_g", "protein_g", "sodium_mg",
] as const;
export type NutrientKey = (typeof NUTRIENT_KEYS)[number];

export const nutritionSchema = z.object({
  basis: z.enum(["per_100g", "per_100ml", "per_serving"]),
  serving_size: nullableNumber,
  serving_unit: z.string().max(20).nullable(),
  servings_per_container: nullableNumber,
  energy_kcal: nullableNumber,
  energy_kj: nullableNumber,
  fat_g: nullableNumber,
  saturated_fat_g: nullableNumber,
  trans_fat_g: nullableNumber,
  cholesterol_mg: nullableNumber,
  carbohydrates_g: nullableNumber,
  sugars_g: nullableNumber,
  added_sugars_g: nullableNumber,
  fiber_g: nullableNumber,
  protein_g: nullableNumber,
  sodium_mg: nullableNumber,
});
export type Nutrition = z.infer<typeof nutritionSchema>;

export const productDataSchema = z.object({
  gtin: z.string().nullable(),
  product: z.object({
    name: z.string().max(200).nullable(),
    brand: z.string().max(120).nullable(),
    manufacturer: z.string().max(200).nullable(),
    category_slug: z.enum(CATEGORY_SLUGS).nullable(),
    description: z.string().max(500).nullable(),
  }),
  variant: z.object({
    variant_name: z.string().max(120).nullable(),
    net_quantity: z.number().positive().nullable(),
    net_quantity_unit: z.enum(["g", "kg", "ml", "l", "unit"]).nullable(),
    packaging_type: z.string().max(60).nullable(),
  }),
  ingredients_text: z.string().max(6000).nullable(),
  ingredients: z.array(
    z.object({
      text: z.string().min(1).max(300),
      percentage: z.number().min(0).max(100).nullable(),
    }),
  ),
  nutrition: nutritionSchema.nullable(),
  allergens: z.object({
    contains: z.array(z.enum(ALLERGEN_CODES)),
    may_contain: z.array(z.enum(ALLERGEN_CODES)),
  }),
});
export type ProductData = z.infer<typeof productDataSchema>;

/** What the model returns: the data plus its own account of what it could not read. */
export const extractionSchema = productDataSchema.extend({
  unreadable_fields: z.array(z.string()),
  notes: z.string().nullable(),
  label_language: z.string().nullable(),
});
export type Extraction = z.infer<typeof extractionSchema>;

export function emptyProductData(gtin: string | null = null): ProductData {
  return {
    gtin,
    product: { name: null, brand: null, manufacturer: null, category_slug: null, description: null },
    variant: { variant_name: null, net_quantity: null, net_quantity_unit: null, packaging_type: null },
    ingredients_text: null,
    ingredients: [],
    nutrition: null,
    allergens: { contains: [], may_contain: [] },
  };
}

/**
 * Splits a label ingredient list into top-level items, keeping
 * parenthesised sub-ingredients attached to their parent.
 * Deterministic helper for reviewers; it does not interpret anything.
 */
export function splitIngredients(text: string): string[] {
  const cleaned = text.replace(/^\s*ingredientes?\s*:\s*/i, "").replace(/\.\s*$/, "");
  const items: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of cleaned) {
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    if ((ch === "," || ch === ";") && depth === 0) {
      if (current.trim()) items.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) items.push(current.trim());
  return items;
}
