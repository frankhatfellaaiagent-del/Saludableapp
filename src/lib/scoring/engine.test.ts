import { describe, expect, it } from "vitest";
import { assess, completeness, per100, DRAFT_RULES, type AssessmentInput } from "./index";
import type { Nutrition } from "../schemas/product-data";

const nutrition = (over: Partial<Nutrition> = {}): Nutrition => ({
  basis: "per_100g", serving_size: null, serving_unit: null, servings_per_container: null,
  energy_kcal: null, energy_kj: null, fat_g: null, saturated_fat_g: null, trans_fat_g: null,
  cholesterol_mg: null, carbohydrates_g: null, sugars_g: null, added_sugars_g: null,
  fiber_g: null, protein_g: null, sodium_mg: null, ...over,
});

const base: AssessmentInput = {
  gtin: "7441001600012", product_name: "Galletas", brand: "Marca", net_quantity: 200,
  ingredients_text: "Harina, azúcar", ingredients: [], nutrition: [], nova_group: 4, verified: true,
};

const ing = (name: string, flags: Partial<NonNullable<AssessmentInput["ingredients"][number]["matched"]>> = {}) => ({
  raw_text: name,
  matched: { name_es: name, is_sweetener: false, is_added_sugar: false, is_upf_marker: false, is_additive: false, ...flags },
});
const byKey = (a: ReturnType<typeof assess>, key: string) => a.nutrition.criteria.find((c) => c.key === key)!;

describe("nutrition (PAHO-based draft)", () => {
  const cookie = nutrition({
    energy_kcal: 450, fat_g: 18, saturated_fat_g: 6, trans_fat_g: 0, carbohydrates_g: 65,
    sugars_g: 22, added_sugars_g: 20, fiber_g: 4, protein_g: 7, sodium_mg: 380,
  });

  it("flags each critical nutrient against its threshold", () => {
    const a = assess({ ...base, nutrition: [cookie], ingredients: [ing("harina"), ing("azúcar", { is_added_sugar: true })] }, DRAFT_RULES);
    expect(byKey(a, "sugars")).toMatchObject({ status: "excess", value: 0.1778 });          // 20*4/450
    expect(byKey(a, "total_fat")).toMatchObject({ status: "excess", value: 0.36 });         // 18*9/450
    expect(byKey(a, "saturated_fat")).toMatchObject({ status: "excess", value: 0.12 });
    expect(byKey(a, "trans_fat")).toMatchObject({ status: "ok", value: 0 });
    expect(byKey(a, "sodium")).toMatchObject({ status: "ok", value: 0.8444 });              // 380/450 < 1
    expect(byKey(a, "sweeteners").status).toBe("ok");
    expect(a.nutrition.status).toBe("evaluated");
    expect(a.nutrition.excess_count).toBe(3);
    expect(a.nutrition.level?.key).toBe("varios_excesos");
    expect(a.nutrition.positives.map((p) => p.key)).toEqual(["fiber_source", "protein_source"]);
  });

  it("treats the threshold itself as excess (≥)", () => {
    const a = assess({ ...base, nutrition: [nutrition({ energy_kcal: 100, sodium_mg: 100 })] }, DRAFT_RULES);
    expect(byKey(a, "sodium").status).toBe("excess");
  });

  it("falls back to total sugars and says so", () => {
    const a = assess({ ...base, nutrition: [{ ...cookie, added_sugars_g: null }] }, DRAFT_RULES);
    expect(byKey(a, "sugars")).toMatchObject({ status: "excess", value: 0.1956 });
    expect(a.nutrition.limitations_es.join(" ")).toMatch(/azúcares totales como aproximación/);
  });

  it("never claims 'no excess' when criteria are missing", () => {
    const a = assess({ ...base, nutrition: [nutrition({ energy_kcal: 40, sodium_mg: 5 })] }, DRAFT_RULES);
    expect(a.nutrition.status).toBe("partial");
    expect(a.nutrition.excess_count).toBe(0);
    expect(a.nutrition.level).toBeNull();
    expect(byKey(a, "sugars").status).toBe("not_evaluable");
  });

  it("does not assert absence of sweeteners with unidentified ingredients", () => {
    const a = assess({ ...base, nutrition: [cookie], ingredients: [{ raw_text: "E-999", matched: null }] }, DRAFT_RULES);
    expect(byKey(a, "sweeteners").status).toBe("not_evaluable");
    const b = assess({ ...base, nutrition: [cookie], ingredients: [ing("sucralosa", { is_sweetener: true }), { raw_text: "x", matched: null }] }, DRAFT_RULES);
    expect(byKey(b, "sweeteners")).toMatchObject({ status: "excess", note_es: "sucralosa" });
  });

  it("handles zero-calorie products without dividing by zero", () => {
    const a = assess({ ...base, nutrition: [nutrition({ basis: "per_100ml", energy_kcal: 0, fat_g: 0, saturated_fat_g: 0, trans_fat_g: 0, sugars_g: 0, sodium_mg: 12 })] }, DRAFT_RULES);
    expect(byKey(a, "total_fat").status).toBe("ok");
    expect(byKey(a, "sodium").status).toBe("not_evaluable");
  });

  it("reports insufficient data instead of guessing", () => {
    expect(assess(base, DRAFT_RULES).nutrition.status).toBe("insufficient_data");
    expect(assess({ ...base, nutrition: [nutrition({ protein_g: 3 })] }, DRAFT_RULES).nutrition.status).toBe("insufficient_data");
  });

  it("derives per-100 values from a serving in grams", () => {
    const serving = nutrition({ basis: "per_serving", serving_size: 30, serving_unit: "g", energy_kcal: 135, fiber_g: 2, sodium_mg: 150 });
    const r = per100([serving]);
    expect(r.basis).toBe("derived_from_serving");
    expect(r.values).toMatchObject({ basis: "per_100g", energy_kcal: 450, fiber_g: 6.667, sodium_mg: 500 });
    const a = assess({ ...base, nutrition: [serving] }, DRAFT_RULES);
    expect(a.nutrition.positives[0].key).toBe("fiber_high");
    expect(byKey(a, "sodium").status).toBe("excess");
  });

  it("still evaluates ratios for household-unit servings", () => {
    const a = assess({ ...base, nutrition: [nutrition({ basis: "per_serving", serving_size: 1, serving_unit: "taza", energy_kcal: 100, fat_g: 1, saturated_fat_g: 0, trans_fat_g: 0, sugars_g: 12, sodium_mg: 50 })] }, DRAFT_RULES);
    expect(byKey(a, "sugars").status).toBe("excess");
    expect(a.nutrition.positives).toEqual([]);
  });

  it("is deterministic", () => {
    const input = { ...base, nutrition: [cookie] };
    expect(assess(input, DRAFT_RULES)).toEqual(assess(structuredClone(input), DRAFT_RULES));
  });

  it("follows the rules document, not hard-coded numbers", () => {
    const strict = structuredClone(DRAFT_RULES);
    (strict.nutrition.criteria.find((c) => c.key === "sodium") as { threshold: number }).threshold = 0.5;
    expect(byKey(assess({ ...base, nutrition: [cookie] }, strict), "sodium").status).toBe("excess");
  });
});

describe("processing", () => {
  it("uses the reviewed NOVA group when present", () => {
    expect(assess(base, DRAFT_RULES).processing).toMatchObject({ nova_group: 4, basis: "reviewed", label_es: "Ultraprocesado" });
  });
  it("only hints from markers, never classifies", () => {
    const a = assess({ ...base, nova_group: null, ingredients: [ing("jarabe de maíz de alta fructosa", { is_upf_marker: true })] }, DRAFT_RULES);
    expect(a.processing).toMatchObject({ nova_group: null, basis: "marker_hint" });
    expect(assess({ ...base, nova_group: null }, DRAFT_RULES).processing.basis).toBe("unknown");
  });
});

describe("data quality", () => {
  it("scores completeness with the rule weights", () => {
    expect(completeness({ gtin: null, product_name: null, brand: null, net_quantity: null, ingredients_text: null, nutrition: [] }, DRAFT_RULES).score).toBe(0);
    const full = completeness({ ...base, nutrition: [nutrition({ energy_kcal: 1, fat_g: 1, carbohydrates_g: 1, protein_g: 1, sodium_mg: 1, saturated_fat_g: 1, trans_fat_g: 0, sugars_g: 1, fiber_g: 1 })] }, DRAFT_RULES);
    expect(full).toEqual({ score: 1, missing: [] });
    const partial = completeness({ ...base, ingredients_text: null, nutrition: [] }, DRAFT_RULES);
    expect(partial.score).toBe(0.3);
    expect(partial.missing).toContain("ingredientes");
  });
  it("unverified data is always low confidence", () => {
    expect(assess({ ...base, verified: false }, DRAFT_RULES).data_quality.confidence).toBe("baja");
  });
  it("weights add up to 1", () => {
    const sum = Object.values(DRAFT_RULES.data_quality.weights).reduce((a, b) => a + b, 0);
    expect(Math.abs(sum - 1)).toBeLessThan(1e-9);
  });
});
