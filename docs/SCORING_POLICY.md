# Scoring policy

> **Status: DRAFT `0.1.0-draft`. Not scientifically reviewed. Must not be released to the public as final.**
> The app labels every assessment "Evaluación preliminar".

## Principles

1. **Deterministic.** `assess(input, rules)` in `src/lib/scoring/engine.ts`. Same data + same rules version = same result. No AI involved.
2. **Transparent.** Every result lists the criterion, the value, the threshold and its limitations.
3. **Versioned.** Rules live in `src/lib/scoring/rules/v<version>.json` and `scoring_methodology_versions`. Stored scores carry the version.
4. **Separate assessments, no single grade (for now):** nutrition, processing, ingredients, data quality. Personal preferences are a separate future layer and never change the product's assessment.
5. **Missing data is "no data"**, never a pass or a fail.
6. **No medical claims.** Additives and processing are described, not condemned.

## Draft 0.1.0 — what it does

### Nutrition
Based on the **PAHO Nutrient Profile Model (2016)** thresholds:

| Criterion | "Excess" when |
|---|---|
| Free sugars | ≥ 10 % of energy |
| Total fat | ≥ 30 % of energy |
| Saturated fat | ≥ 10 % of energy |
| Trans fat | ≥ 1 % of energy |
| Sodium | ≥ 1 mg per kcal |
| Sweeteners | any ingredient flagged as sweetener |

Result: "Sin excesos detectados" / "Un nutriente crítico en exceso" / "Varios nutrientes críticos en exceso", or "Evaluación parcial" when data is missing.

Positives (Codex-style nutrient-content thresholds per 100 g): fibre ≥ 3 g "fuente" / ≥ 6 g "alto"; protein ≥ 5 g "fuente" / ≥ 10 g "alto".

### Processing
NOVA group **only when a human reviewer assigned it** at verification. Otherwise at most a hint from marker ingredients, labelled as not a classification.

### Ingredients
Lists label ingredients; flags added sugars / sweeteners / markers only from the reviewed ingredient dictionary (currently empty → "no data").

### Data quality
Completeness (share of expected fields present) and confidence (`alta/media/baja`; unverified data is always `baja`).

## Known limitations (must be resolved by review)

- PAHO applies to processed/ultra-processed products. Applying it without a verified NOVA group is flagged preliminary.
- Labels in CR often declare total sugars only. The draft falls back to total sugars and says so; this can overstate free sugars (e.g. plain dairy, fruit).
- PAHO thresholds were built for solid foods and beverages as consumed; products requiring preparation (powders, concentrates) are not handled.
- Thresholds for fibre/protein were chosen by engineering as placeholders, not by a nutrition professional.
- Costa Rican / RTCA regulation has not been mapped. No front-of-pack regulation is represented.
- Ingredient dictionary and additive evidence are empty.
- No category-specific rules (oils, cheeses, infant foods, alcohol, supplements).

## Change process

1. Proposal as a GitHub issue with evidence (links to `scientific_evidence` / `regulatory_references`).
2. New rules file + new version number. Never edit a released version.
3. Engine tests updated.
4. **Qualified reviewer (nutritionist/food scientist) signs off** → `scoring_methodology_versions.status = 'approved'` with reviewer and date (enforced by a DB constraint).
5. Recompute `product_scores` for the new version; keep old rows.
6. Record in DECISION_LOG.md.

## What AI may do

Explain an existing assessment in plain Spanish. It may not compute, adjust, round, or override any result, nor fill in missing label data.
