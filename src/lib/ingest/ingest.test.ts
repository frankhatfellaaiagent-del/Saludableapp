import { describe, expect, it } from "vitest";
import { validateBatch, ingestBatchSchema } from "./schema";
import { csvRowToRecord, parseCsv, CSV_COLUMNS } from "./csv";
import { generateApiKey, parseApiKey, verifyApiKey, hashApiKey } from "./api-key";
import { splitIngredients } from "../schemas/product-data";

const source = { type: "manufacturer_website", title: "Catálogo 2026", url: "https://example.com/catalogo", retrieved_at: "2026-12-01" };
const record = (over: Record<string, unknown> = {}) => ({
  gtin: "7441001600012",
  product: { name: "Galletas de avena", brand: "Marca" },
  ingredients_text: "Harina de trigo, avena (20%), azúcar",
  nutrition: { basis: "per_100g", energy_kcal: 450, fat_g: 18, saturated_fat_g: 6, carbohydrates_g: 65, sugars_g: 22, protein_g: 7, sodium_mg: 380 },
  source,
  ...over,
});

describe("ingest validation", () => {
  it("accepts a well-formed record and normalises it", () => {
    const { valid, invalid } = validateBatch([record()]);
    expect(invalid).toEqual([]);
    expect(valid[0].record.market).toBe("CR");
    expect(valid[0].record.verification_status).toBe("preliminary");
    expect(valid[0].data.ingredients.map((i) => i.text)).toEqual(["Harina de trigo", "avena (20%)", "azúcar"]);
    expect(valid[0].data.nutrition?.fiber_g).toBeNull();
    expect(valid[0].warnings).toEqual([]);
  });

  it("rejects bad GTINs, missing sources and in-batch duplicates", () => {
    const { valid, invalid } = validateBatch([
      record({ gtin: "7441001600013" }),
      record({ source: undefined }),
      record({ source: { ...source, url: undefined } }),
      record(),
      record(),
      "not an object",
    ]);
    expect(valid.map((v) => v.index)).toEqual([3]);
    expect(invalid.map((i) => i.index)).toEqual([0, 1, 2, 4, 5]);
    expect(invalid[0].errors[0]).toMatch(/dígito verificador/);
    expect(invalid[2].errors[0]).toMatch(/source\.url/);
    expect(invalid[3].errors[0]).toMatch(/duplicated inside this batch/);
  });

  it("research cannot self-certify as verified", () => {
    expect(validateBatch([record({ verification_status: "verified" })]).invalid).toHaveLength(1);
  });

  it("rejects negative or non-numeric nutrition", () => {
    expect(validateBatch([record({ nutrition: { basis: "per_100g", sodium_mg: -1 } })]).invalid).toHaveLength(1);
    expect(validateBatch([record({ nutrition: { basis: "per_100g", sodium_mg: "380" } })]).invalid).toHaveLength(1);
  });

  it("warns about implausible nutrition without rejecting", () => {
    const { valid } = validateBatch([record({ nutrition: { basis: "per_100g", energy_kcal: 45, fat_g: 18, saturated_fat_g: 30, carbohydrates_g: 65, sugars_g: 80, protein_g: 7 } })]);
    expect(valid[0].warnings).toEqual(expect.arrayContaining([
      expect.stringMatching(/saturated_fat_g exceeds fat_g/),
      expect.stringMatching(/sugars_g exceeds carbohydrates_g/),
      expect.stringMatching(/differs >30%/),
    ]));
  });

  it("validates the batch envelope", () => {
    expect(ingestBatchSchema.safeParse({ task_id: "RH-2026-0001", records: [{}] }).success).toBe(true);
    expect(ingestBatchSchema.safeParse({ task_id: "whatever", records: [{}] }).success).toBe(false);
    expect(ingestBatchSchema.safeParse({ task_id: "RH-2026-0001", records: [] }).success).toBe(false);
  });
});

describe("csv", () => {
  it("parses quoted fields, embedded commas, quotes and newlines", () => {
    const rows = parseCsv('\uFEFFgtin,product_name,ingredients_text\r\n7441001600012,"Galletas ""María""","Harina, azúcar\nsal"\r\n\r\n');
    expect(rows).toEqual([{ gtin: "7441001600012", product_name: 'Galletas "María"', ingredients_text: "Harina, azúcar\nsal" }]);
  });

  it("maps a flat row into a valid ingest record", () => {
    const header = CSV_COLUMNS.join(",");
    const cells: Record<string, string> = {
      gtin: "7441001600012", product_name: "Galletas", brand: "Marca", net_quantity: "200", net_quantity_unit: "g",
      ingredients_text: '"Harina de trigo, azúcar"', nutrition_basis: "per_100g", energy_kcal: "450", sodium_mg: '"380,5"',
      allergens_contains: "gluten|milk", source_type: "manufacturer_website", source_title: "Catálogo",
      source_url: "https://example.com", source_retrieved_at: "2026-12-01",
    };
    const line = CSV_COLUMNS.map((c) => cells[c] ?? "").join(",");
    const { valid, invalid } = validateBatch(parseCsv(`${header}\n${line}`).map(csvRowToRecord));
    expect(invalid).toEqual([]);
    expect(valid[0].data.nutrition).toMatchObject({ energy_kcal: 450, sodium_mg: 380.5, fat_g: null });
    expect(valid[0].data.allergens.contains).toEqual(["gluten", "milk"]);
    expect(valid[0].data.variant.net_quantity).toBe(200);
  });

  it("reports non-numeric cells instead of dropping them", () => {
    const { invalid } = validateBatch(parseCsv("gtin,product_name,nutrition_basis,energy_kcal,source_type,source_title,source_url,source_retrieved_at\n7441001600012,X Y,per_100g,abc,gs1,T T T,https://e.com,2026-12-01").map(csvRowToRecord));
    expect(invalid[0].errors.join()).toMatch(/nutrition\.energy_kcal/);
  });
});

describe("api keys", () => {
  it("round-trips and never matches a different key", () => {
    const k = generateApiKey();
    expect(parseApiKey(`Bearer ${k.key}`)).toEqual({ key: k.key, prefix: k.prefix });
    expect(verifyApiKey(k.key, k.hash)).toBe(true);
    expect(verifyApiKey(k.key + "x", k.hash)).toBe(false);
    expect(k.hash).toBe(hashApiKey(k.key));
    expect(k.hash).not.toContain(k.key);
  });
  it("rejects malformed headers", () => {
    expect(parseApiKey(null)).toBeNull();
    expect(parseApiKey("Bearer abc")).toBeNull();
    expect(parseApiKey("fi_deadbeef_aaaaaaaaaaaaaaaaaaaaaaaa")).toBeNull();
  });
});

describe("splitIngredients", () => {
  it("keeps parenthesised sub-ingredients together", () => {
    expect(splitIngredients("Ingredientes: Harina de trigo (gluten, hierro), azúcar; sal [yodada, flúor]."))
      .toEqual(["Harina de trigo (gluten, hierro)", "azúcar", "sal [yodada, flúor]"]);
  });
});
