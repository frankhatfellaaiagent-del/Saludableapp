/** Minimal RFC 4180 CSV reader + mapping of flat research rows to ingest records. */

export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()])));
}

export const CSV_COLUMNS = [
  "gtin", "market", "product_name", "brand", "manufacturer", "category_slug", "description",
  "variant_name", "net_quantity", "net_quantity_unit", "packaging_type", "ingredients_text",
  "nutrition_basis", "serving_size", "serving_unit", "servings_per_container",
  "energy_kcal", "energy_kj", "fat_g", "saturated_fat_g", "trans_fat_g", "cholesterol_mg",
  "carbohydrates_g", "sugars_g", "added_sugars_g", "fiber_g", "protein_g", "sodium_mg",
  "allergens_contains", "allergens_may_contain",
  "source_type", "source_title", "source_url", "source_publisher", "source_retrieved_at",
  "source_license", "source_usage_permission", "confidence", "known_limitations",
] as const;

const str = (v: string | undefined) => (v === undefined || v === "" ? undefined : v);
// A non-numeric cell stays a string so schema validation reports it instead of silently dropping it.
const num = (v: string | undefined): number | string | undefined => {
  if (v === undefined || v === "") return undefined;
  const parsed = Number(v.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : v;
};
const list = (v: string | undefined) => (v ? v.split("|").map((s) => s.trim()).filter(Boolean) : []);

export function csvRowToRecord(row: Record<string, string>): unknown {
  const nutritionKeys = [
    "energy_kcal", "energy_kj", "fat_g", "saturated_fat_g", "trans_fat_g", "cholesterol_mg",
    "carbohydrates_g", "sugars_g", "added_sugars_g", "fiber_g", "protein_g", "sodium_mg",
  ];
  const hasNutrition = !!row.nutrition_basis || nutritionKeys.some((k) => row[k]);
  return {
    gtin: row.gtin ?? "",
    market: str(row.market),
    product: {
      name: row.product_name ?? "",
      brand: str(row.brand), manufacturer: str(row.manufacturer),
      category_slug: str(row.category_slug), description: str(row.description),
    },
    variant: {
      variant_name: str(row.variant_name), net_quantity: num(row.net_quantity),
      net_quantity_unit: str(row.net_quantity_unit), packaging_type: str(row.packaging_type),
    },
    ingredients_text: str(row.ingredients_text),
    nutrition: hasNutrition ? {
      basis: row.nutrition_basis,
      serving_size: num(row.serving_size), serving_unit: str(row.serving_unit),
      servings_per_container: num(row.servings_per_container),
      ...Object.fromEntries(nutritionKeys.map((k) => [k, num(row[k])])),
    } : undefined,
    allergens: { contains: list(row.allergens_contains), may_contain: list(row.allergens_may_contain) },
    source: {
      type: row.source_type, title: row.source_title ?? "", url: str(row.source_url),
      publisher: str(row.source_publisher), retrieved_at: row.source_retrieved_at ?? "",
      license: str(row.source_license), usage_permission: str(row.source_usage_permission),
    },
    confidence: num(row.confidence),
    known_limitations: str(row.known_limitations),
  };
}
