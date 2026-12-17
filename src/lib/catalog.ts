import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Nutrition } from "./schemas/product-data";
import { assess, DRAFT_RULES, type Assessment, type AssessmentInput, type ScoringRules } from "./scoring";

export type VariantSummary = {
  variant_id: string;
  product_id: string;
  product_name: string;
  brand_name: string | null;
  manufacturer_name: string | null;
  category_slug: string | null;
  category_name: string | null;
  variant_name: string | null;
  net_quantity: number | null;
  net_quantity_unit: string | null;
  market_country_code: string;
  verification_status: string;
  gtin: string | null;
  current_formulation_id: string | null;
};

export type ProductDetail = {
  summary: VariantSummary;
  formulation: {
    id: string; version: number; ingredients_text: string | null; nova_group: 1 | 2 | 3 | 4 | null;
    valid_from: string; verification_status: string; retrieved_at: string;
  } | null;
  ingredients: { position: number; raw_text: string; percentage: number | null; ingredient: IngredientRow | null }[];
  nutrition: Nutrition[];
  allergens: { presence: string; name_es: string }[];
  sources: { title: string; url: string | null; source_type: string; retrieved_at: string; license: string | null }[];
  formulationCount: number;
  assessment: Assessment;
  methodologyStatus: "draft" | "approved";
};

type IngredientRow = {
  name_es: string; is_sweetener: boolean; is_added_sugar: boolean; is_upf_marker: boolean; additive_id: string | null;
};

export function formatQuantity(v: Pick<VariantSummary, "net_quantity" | "net_quantity_unit">): string | null {
  if (!v.net_quantity) return null;
  return `${Number(v.net_quantity)} ${v.net_quantity_unit === "unit" ? "unidades" : (v.net_quantity_unit ?? "")}`.trim();
}

/** Rules to score with: the newest approved methodology, else the bundled draft. */
export async function getActiveRules(supabase: SupabaseClient): Promise<{ rules: ScoringRules; id: string | null; status: "draft" | "approved" }> {
  const { data } = await supabase
    .from("scoring_methodology_versions")
    .select("id, rules, status, effective_from")
    .in("status", ["approved", "draft"])
    .order("created_at", { ascending: false });
  const approved = data?.find((r) => r.status === "approved");
  if (approved) return { rules: approved.rules as ScoringRules, id: approved.id, status: "approved" };
  const draft = data?.find((r) => r.status === "draft");
  return { rules: (draft?.rules as ScoringRules) ?? DRAFT_RULES, id: draft?.id ?? null, status: "draft" };
}

export async function getProductByGtin(supabase: SupabaseClient, gtin: string): Promise<ProductDetail | null> {
  const { data: summary } = await supabase.from("variant_summary").select("*").eq("gtin", gtin).maybeSingle<VariantSummary>();
  if (!summary) return null;

  const fid = summary.current_formulation_id;
  const [formulation, ingredients, nutrition, allergens, sources, versions, active] = await Promise.all([
    fid ? supabase.from("product_formulations")
      .select("id, version, ingredients_text, nova_group, valid_from, verification_status, retrieved_at")
      .eq("id", fid).maybeSingle() : null,
    fid ? supabase.from("product_ingredients")
      .select("position, raw_text, percentage, ingredient:ingredients(name_es, is_sweetener, is_added_sugar, is_upf_marker, additive_id)")
      .eq("formulation_id", fid).order("position") : null,
    fid ? supabase.from("nutrition_facts").select("*").eq("formulation_id", fid) : null,
    fid ? supabase.from("formulation_allergens").select("presence, allergen:allergens(name_es)").eq("formulation_id", fid) : null,
    supabase.from("product_sources").select("source:sources(title, url, source_type, retrieved_at, license)").eq("variant_id", summary.variant_id),
    supabase.from("product_formulations").select("id", { count: "exact", head: true }).eq("variant_id", summary.variant_id),
    getActiveRules(supabase),
  ]);

  type IngRow = ProductDetail["ingredients"][number];
  const ingredientRows = ((ingredients?.data ?? []) as unknown as IngRow[]).map((r) => ({
    ...r, ingredient: Array.isArray(r.ingredient) ? (r.ingredient[0] ?? null) : r.ingredient,
  }));
  const nutritionRows = ((nutrition?.data ?? []) as Record<string, unknown>[]).map(toNutrition);
  const f = (formulation?.data ?? null) as ProductDetail["formulation"];

  const input: AssessmentInput = {
    gtin: summary.gtin,
    product_name: summary.product_name,
    brand: summary.brand_name,
    net_quantity: summary.net_quantity,
    ingredients_text: f?.ingredients_text ?? null,
    ingredients: ingredientRows.map((r) => ({
      raw_text: r.raw_text,
      matched: r.ingredient ? { ...r.ingredient, is_additive: r.ingredient.additive_id !== null } : null,
    })),
    nutrition: nutritionRows,
    nova_group: f?.nova_group ?? null,
    verified: summary.verification_status === "verified" && f?.verification_status === "verified",
  };

  const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);
  return {
    summary,
    formulation: f,
    ingredients: ingredientRows,
    nutrition: nutritionRows,
    allergens: ((allergens?.data ?? []) as unknown as { presence: string; allergen: { name_es: string } | { name_es: string }[] | null }[])
      .map((a) => ({ presence: a.presence, name_es: one(a.allergen)?.name_es ?? "" })).filter((a) => a.name_es),
    sources: ((sources.data ?? []) as unknown as { source: ProductDetail["sources"][number] | ProductDetail["sources"] | null }[])
      .map((s) => one(s.source)).filter((s): s is ProductDetail["sources"][number] => s !== null),
    formulationCount: versions.count ?? (f ? 1 : 0),
    assessment: assess(input, active.rules),
    methodologyStatus: active.status,
  };
}

const NUM_KEYS = [
  "serving_size", "servings_per_container", "energy_kcal", "energy_kj", "fat_g", "saturated_fat_g", "trans_fat_g",
  "cholesterol_mg", "carbohydrates_g", "sugars_g", "added_sugars_g", "fiber_g", "protein_g", "sodium_mg",
] as const;

/** PostgREST returns numeric columns as numbers or strings depending on precision; normalise. */
function toNutrition(row: Record<string, unknown>): Nutrition {
  const out: Record<string, unknown> = { basis: row.basis, serving_unit: row.serving_unit ?? null };
  for (const k of NUM_KEYS) out[k] = row[k] === null || row[k] === undefined ? null : Number(row[k]);
  return out as Nutrition;
}
