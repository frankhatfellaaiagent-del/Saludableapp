/**
 * Food assessment engine.
 *
 * Deterministic: same input + same rules → same output. No AI, no I/O.
 * Every threshold, weight and label comes from a `ScoringRules` document
 * stored in `scoring_methodology_versions.rules`; changing the
 * methodology means inserting a new version, not editing this file.
 *
 * It produces four independent assessments (a fifth, personal
 * preferences, is evaluated per user in `preferences.ts`):
 *   nutrition    – evidence-based nutritional quality
 *   processing   – degree of processing (NOVA)
 *   ingredients  – ingredient-specific considerations
 *   data_quality – completeness and confidence of the underlying data
 *
 * When data is missing the engine says so; it never fills gaps.
 */
import type { Nutrition, NutrientKey } from "../schemas/product-data";

// ---------- rules document ---------------------------------------------
type EnergyShareCriterion = {
  key: string;
  label_es: string;
  type: "energy_share";
  nutrient: NutrientKey;
  fallback_nutrient?: NutrientKey;
  fallback_note_es?: string;
  kcal_per_g: number;
  threshold: number;
};
type PerKcalCriterion = {
  key: string;
  label_es: string;
  type: "per_kcal";
  nutrient: NutrientKey;
  threshold: number;
};
type IngredientFlagCriterion = {
  key: string;
  label_es: string;
  type: "ingredient_flag";
  flag: "is_sweetener" | "is_added_sugar" | "is_upf_marker";
};
export type Criterion = EnergyShareCriterion | PerKcalCriterion | IngredientFlagCriterion;

export type ScoringRules = {
  version: string;
  name: string;
  disclaimer_es: string;
  nutrition: {
    model: string;
    scope_note_es: string;
    applies_to_nova_groups: number[];
    criteria: Criterion[];
    positives: {
      key: string;
      label_es: string;
      nutrient: NutrientKey;
      basis: "per_100g" | "per_100ml";
      min: number;
      supersedes?: string;
    }[];
    levels: { key: string; max_excess: number; label_es: string }[];
  };
  processing: {
    classification: string;
    labels_es: Record<string, string>;
    marker_note_es: string;
    min_markers_for_hint: number;
  };
  data_quality: {
    weights: Record<
      "gtin" | "product_name" | "brand" | "net_quantity" | "ingredients" | "nutrition_core" | "nutrition_detail",
      number
    >;
    nutrition_core: NutrientKey[];
    nutrition_detail: NutrientKey[];
  };
  references: { key: string; citation: string; status: string }[];
};

// ---------- input -------------------------------------------------------
export type IngredientInput = {
  raw_text: string;
  /** Present only when the line was matched to a reviewed ingredient record. */
  matched?: {
    name_es: string;
    is_sweetener: boolean;
    is_added_sugar: boolean;
    is_upf_marker: boolean;
    is_additive: boolean;
  } | null;
};

export type AssessmentInput = {
  gtin: string | null;
  product_name: string | null;
  brand: string | null;
  net_quantity: number | null;
  ingredients_text: string | null;
  ingredients: IngredientInput[];
  /** Any bases available; the engine picks per-100 values, or derives them from a serving in g/ml. */
  nutrition: Nutrition[];
  /** NOVA group assigned by a human reviewer, if any. */
  nova_group: 1 | 2 | 3 | 4 | null;
  /** True when every fact used here is human-verified. */
  verified: boolean;
};

// ---------- output ------------------------------------------------------
export type CriterionResult = {
  key: string;
  label_es: string;
  status: "excess" | "ok" | "not_evaluable";
  value: number | null;
  threshold: number | null;
  unit: "energy_share" | "mg_per_kcal" | "presence";
  note_es?: string;
};

export type Assessment = {
  methodology_version: string;
  disclaimer_es: string;
  nutrition: {
    status: "evaluated" | "partial" | "insufficient_data";
    level: { key: string; label_es: string } | null;
    excess_count: number;
    criteria: CriterionResult[];
    positives: { key: string; label_es: string; value: number }[];
    basis_used: "per_100g" | "per_100ml" | "derived_from_serving" | null;
    limitations_es: string[];
  };
  processing: {
    nova_group: number | null;
    label_es: string | null;
    basis: "reviewed" | "marker_hint" | "unknown";
    markers: string[];
    note_es: string | null;
  };
  ingredients: {
    total: number;
    matched: number;
    additives: string[];
    added_sugars: string[];
    sweeteners: string[];
    unmatched: string[];
  };
  data_quality: {
    completeness: number;
    confidence: "alta" | "media" | "baja";
    verified: boolean;
    missing: string[];
  };
};

const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

/** Returns per-100 g/ml values, deriving them from a g/ml serving when needed. */
export function per100(nutrition: Nutrition[]): {
  values: Nutrition | null;
  basis: Assessment["nutrition"]["basis_used"];
} {
  const direct = nutrition.find((n) => n.basis === "per_100g") ?? nutrition.find((n) => n.basis === "per_100ml");
  if (direct) return { values: direct, basis: direct.basis as "per_100g" | "per_100ml" };

  const serving = nutrition.find((n) => n.basis === "per_serving");
  const unit = serving?.serving_unit?.trim().toLowerCase();
  if (serving && serving.serving_size && serving.serving_size > 0 && (unit === "g" || unit === "ml")) {
    const factor = 100 / serving.serving_size;
    const scale = (v: number | null) => (v === null ? null : round(v * factor, 3));
    return {
      basis: "derived_from_serving",
      values: {
        ...serving,
        basis: unit === "g" ? "per_100g" : "per_100ml",
        energy_kcal: scale(serving.energy_kcal),
        energy_kj: scale(serving.energy_kj),
        fat_g: scale(serving.fat_g),
        saturated_fat_g: scale(serving.saturated_fat_g),
        trans_fat_g: scale(serving.trans_fat_g),
        cholesterol_mg: scale(serving.cholesterol_mg),
        carbohydrates_g: scale(serving.carbohydrates_g),
        sugars_g: scale(serving.sugars_g),
        added_sugars_g: scale(serving.added_sugars_g),
        fiber_g: scale(serving.fiber_g),
        protein_g: scale(serving.protein_g),
        sodium_mg: scale(serving.sodium_mg),
      },
    };
  }
  return { values: null, basis: null };
}

function assessNutrition(input: AssessmentInput, rules: ScoringRules): Assessment["nutrition"] {
  const { values, basis } = per100(input.nutrition);
  const limitations: string[] = [];
  // Ratios (share of energy, mg per kcal) are basis-independent, so a
  // per-serving table in household units still works for the criteria.
  const ratioSource = values ?? input.nutrition[0] ?? null;

  if (!ratioSource) {
    return {
      status: "insufficient_data", level: null, excess_count: 0, criteria: [], positives: [],
      basis_used: null, limitations_es: ["No hay información nutricional para este producto."],
    };
  }

  const kcal = ratioSource.energy_kcal ?? (ratioSource.energy_kj !== null ? ratioSource.energy_kj / 4.184 : null);
  const flagged = (flag: IngredientFlagCriterion["flag"]) =>
    input.ingredients.filter((i) => i.matched?.[flag]).map((i) => i.matched!.name_es);
  const allMatched = input.ingredients.length > 0 && input.ingredients.every((i) => i.matched);

  const criteria: CriterionResult[] = rules.nutrition.criteria.map((c) => {
    if (c.type === "ingredient_flag") {
      const hits = flagged(c.flag);
      if (hits.length > 0) {
        return { key: c.key, label_es: c.label_es, status: "excess", value: hits.length, threshold: null, unit: "presence", note_es: hits.join(", ") };
      }
      // Absence can only be asserted when every ingredient line is identified.
      return allMatched
        ? { key: c.key, label_es: c.label_es, status: "ok", value: 0, threshold: null, unit: "presence" }
        : { key: c.key, label_es: c.label_es, status: "not_evaluable", value: null, threshold: null, unit: "presence",
            note_es: "No todos los ingredientes han sido identificados." };
    }

    const unit = c.type === "energy_share" ? "energy_share" : "mg_per_kcal";
    let amount = ratioSource[c.nutrient];
    let note: string | undefined;
    if (amount === null && c.type === "energy_share" && c.fallback_nutrient) {
      amount = ratioSource[c.fallback_nutrient];
      if (amount !== null) note = c.fallback_note_es;
    }
    if (amount === null) {
      return { key: c.key, label_es: c.label_es, status: "not_evaluable", value: null, threshold: c.threshold, unit,
               note_es: "La etiqueta no declara este nutriente." };
    }
    if (kcal === null) {
      return { key: c.key, label_es: c.label_es, status: "not_evaluable", value: null, threshold: c.threshold, unit,
               note_es: "La etiqueta no declara la energía." };
    }
    if (kcal === 0) {
      if (amount === 0) return { key: c.key, label_es: c.label_es, status: "ok", value: 0, threshold: c.threshold, unit };
      return { key: c.key, label_es: c.label_es, status: "not_evaluable", value: null, threshold: c.threshold, unit,
               note_es: "El producto declara 0 kcal; este criterio se calcula en relación con la energía." };
    }
    const value = c.type === "energy_share" ? (amount * c.kcal_per_g) / kcal : amount / kcal;
    return {
      key: c.key, label_es: c.label_es,
      status: value >= c.threshold ? "excess" : "ok",
      value: round(value), threshold: c.threshold, unit,
      ...(note ? { note_es: note } : {}),
    };
  });

  for (const c of criteria) if (c.note_es && c.status !== "not_evaluable" && c.unit !== "presence") limitations.push(c.note_es);

  const positives: Assessment["nutrition"]["positives"] = [];
  if (values) {
    const superseded = new Set<string>();
    for (const p of rules.nutrition.positives) {
      if (superseded.has(p.key) || p.basis !== values.basis) continue;
      const v = values[p.nutrient];
      if (v !== null && v >= p.min) {
        positives.push({ key: p.key, label_es: p.label_es, value: v });
        if (p.supersedes) superseded.add(p.supersedes);
      }
    }
  } else {
    limitations.push("La tabla nutricional solo está por porción en medidas caseras; no se evaluaron los aspectos positivos por 100 g/ml.");
  }

  const evaluable = criteria.filter((c) => c.status !== "not_evaluable");
  const numeric = criteria.filter((c) => c.unit !== "presence");
  const numericEvaluated = numeric.filter((c) => c.status !== "not_evaluable");
  const excess = criteria.filter((c) => c.status === "excess").length;

  if (numericEvaluated.length === 0) {
    return { status: "insufficient_data", level: null, excess_count: excess, criteria, positives, basis_used: basis,
             limitations_es: [...limitations, "Faltan datos para evaluar los nutrientes críticos."] };
  }

  if (input.nova_group === null) {
    limitations.push(rules.nutrition.scope_note_es);
  } else if (!rules.nutrition.applies_to_nova_groups.includes(input.nova_group)) {
    limitations.push("Este modelo no se diseñó para alimentos sin procesar o ingredientes culinarios; interpretá el resultado con cautela.");
  }
  if (basis === "derived_from_serving") limitations.push("Valores por 100 g/ml calculados a partir de la porción declarada.");

  const complete = evaluable.length === criteria.length;
  if (!complete) limitations.push("No todos los criterios pudieron evaluarse con los datos disponibles.");
  const level = [...rules.nutrition.levels].sort((a, b) => a.max_excess - b.max_excess).find((l) => excess <= l.max_excess) ?? null;

  return {
    status: complete ? "evaluated" : "partial",
    // With unevaluated criteria, "no excess" cannot be claimed.
    level: !complete && excess === 0 ? null : level && { key: level.key, label_es: level.label_es },
    excess_count: excess, criteria, positives, basis_used: basis, limitations_es: limitations,
  };
}

function assessProcessing(input: AssessmentInput, rules: ScoringRules): Assessment["processing"] {
  const markers = input.ingredients.filter((i) => i.matched?.is_upf_marker).map((i) => i.matched!.name_es);
  if (input.nova_group !== null) {
    return { nova_group: input.nova_group, label_es: rules.processing.labels_es[String(input.nova_group)] ?? null,
             basis: "reviewed", markers, note_es: null };
  }
  if (markers.length >= rules.processing.min_markers_for_hint) {
    return { nova_group: null, label_es: null, basis: "marker_hint", markers, note_es: rules.processing.marker_note_es };
  }
  return { nova_group: null, label_es: null, basis: "unknown", markers: [],
           note_es: "El nivel de procesamiento aún no ha sido clasificado." };
}

function assessIngredients(input: AssessmentInput): Assessment["ingredients"] {
  const matched = input.ingredients.filter((i) => i.matched);
  const names = (pred: (m: NonNullable<IngredientInput["matched"]>) => boolean) =>
    matched.filter((i) => pred(i.matched!)).map((i) => i.matched!.name_es);
  return {
    total: input.ingredients.length,
    matched: matched.length,
    additives: names((m) => m.is_additive),
    added_sugars: names((m) => m.is_added_sugar),
    sweeteners: names((m) => m.is_sweetener),
    unmatched: input.ingredients.filter((i) => !i.matched).map((i) => i.raw_text),
  };
}

/** Completeness of the product data on a 0–1 scale, using the rule weights. */
export function completeness(
  input: Pick<AssessmentInput, "gtin" | "product_name" | "brand" | "net_quantity" | "ingredients_text" | "nutrition">,
  rules: ScoringRules,
): { score: number; missing: string[] } {
  const w = rules.data_quality.weights;
  const n = per100(input.nutrition).values ?? input.nutrition[0] ?? null;
  const share = (keys: NutrientKey[]) => (n ? keys.filter((k) => n[k] !== null).length / keys.length : 0);
  const parts: [string, number, number][] = [
    ["código de barras", w.gtin, input.gtin ? 1 : 0],
    ["nombre", w.product_name, input.product_name ? 1 : 0],
    ["marca", w.brand, input.brand ? 1 : 0],
    ["contenido neto", w.net_quantity, input.net_quantity ? 1 : 0],
    ["ingredientes", w.ingredients, input.ingredients_text ? 1 : 0],
    ["información nutricional básica", w.nutrition_core, share(rules.data_quality.nutrition_core)],
    ["detalle nutricional", w.nutrition_detail, share(rules.data_quality.nutrition_detail)],
  ];
  const totalWeight = parts.reduce((s, [, weight]) => s + weight, 0);
  const score = parts.reduce((s, [, weight, got]) => s + weight * got, 0) / totalWeight;
  return { score: round(score, 3), missing: parts.filter(([, , got]) => got < 1).map(([label]) => label) };
}

export function assess(input: AssessmentInput, rules: ScoringRules): Assessment {
  const c = completeness(input, rules);
  const confidence = !input.verified ? "baja" : c.score >= 0.85 ? "alta" : c.score >= 0.6 ? "media" : "baja";
  return {
    methodology_version: rules.version,
    disclaimer_es: rules.disclaimer_es,
    nutrition: assessNutrition(input, rules),
    processing: assessProcessing(input, rules),
    ingredients: assessIngredients(input),
    data_quality: { completeness: c.score, confidence, verified: input.verified, missing: c.missing },
  };
}
