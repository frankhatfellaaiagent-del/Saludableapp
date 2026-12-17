# API specification

Base URL: the app's origin. All responses are JSON.

## POST /api/v1/ingest — research ingestion

Delivers product data into **staging**. Nothing sent here is published until an admin verifies it.

**Auth:** `Authorization: Bearer fi_<id>_<secret>`. Keys are created by an admin at `/admin/claves`, shown once, stored hashed, and can be deactivated. A key can only create staging rows.

**Limits:** per-key rate limit (default 30 requests/min; `429` + `Retry-After`), body ≤ 2 MB (`413`), ≤ 500 records per call.

### JSON (`Content-Type: application/json`)

```json
{
  "task_id": "RES-2026-001",
  "records": [
    {
      "gtin": "<13 digits with valid check digit>",
      "market": "CR",
      "product": { "name": "…", "brand": "…", "manufacturer": "…", "category_slug": "panaderia", "description": null },
      "variant": { "variant_name": null, "net_quantity": 200, "net_quantity_unit": "g", "packaging_type": null },
      "ingredients_text": "Text exactly as published by the source",
      "nutrition": { "basis": "per_100g", "serving_size": 30, "serving_unit": "g", "energy_kcal": null, "fat_g": null, "sodium_mg": null },
      "allergens": { "contains": ["gluten"], "may_contain": [] },
      "source": { "type": "manufacturer_website", "title": "…", "url": "https://…", "publisher": "…", "retrieved_at": "2026-12-17", "license": null, "usage_permission": null },
      "verification_status": "preliminary",
      "confidence": 0.8,
      "known_limitations": "Nutrition table published per serving only"
    }
  ]
}
```

Field rules:

| Field | Rule |
|---|---|
| `task_id` | Required. `^[A-Z]{2,5}-\d{4}-\d{3,6}$` (e.g. `RES-2026-001`). Links the batch to a research task |
| `gtin` | Required. 8/12/13/14 digits, valid GS1 check digit. Store-internal codes (prefix 2) are rejected |
| `market` | ISO country code, default `CR`. Must exist in `countries` |
| `product.name` | Required |
| `nutrition.*` | Numbers or `null`. **`null` = not declared. Never estimate.** Keys: `energy_kcal, energy_kj, fat_g, saturated_fat_g, trans_fat_g, cholesterol_mg, carbohydrates_g, sugars_g, added_sugars_g, fiber_g, protein_g, sodium_mg` |
| `allergens` | Codes from `ALLERGEN_CODES` in `src/lib/schemas/product-data.ts` |
| `category_slug` | From `CATEGORY_SLUGS` in the same file |
| `source` | Required per record. `type`: `manufacturer_website, manufacturer_catalog, manufacturer_direct, retailer_catalog, gs1, government, other`. `url` required except for `manufacturer_direct`/`other`. `retrieved_at` ISO date |
| `verification_status` | `unverified` or `preliminary` only. Research cannot mark data verified |

### CSV (`Content-Type: text/csv`)

`POST /api/v1/ingest?task_id=RES-2026-001`. First row = header. Template: [research/examples/ingest-template.csv](research/examples/ingest-template.csv). Columns are listed in `CSV_COLUMNS` (`src/lib/ingest/csv.ts`); allergens are `|`-separated; empty cell = not declared.

### Response

`201` if at least one record was accepted, `422` if none were.

```json
{
  "batch_id": "…", "task_id": "RES-2026-001",
  "total": 3, "accepted": 2, "rejected": 1, "possible_duplicates": 1,
  "results": [
    { "index": 0, "gtin": "…", "status": "accepted", "submission_id": "…", "notes": ["gtin already in the verified catalogue; will be reviewed as a possible reformulation"] },
    { "index": 2, "gtin": "…", "status": "rejected", "errors": ["gtin: …"] }
  ]
}
```

`notes` are warnings (duplicates, implausible values such as energy > 900 kcal/100 g). The record is still accepted for human review.

Errors: `400 invalid_json | invalid_batch`, `401 unauthorized`, `403 forbidden`, `413 payload_too_large`, `415 unsupported_media_type`, `429 rate_limited`, `500 internal_error`, `503 service_unavailable`.

### Example

```bash
curl -X POST "$APP_URL/api/v1/ingest" \
  -H "Authorization: Bearer $INGEST_KEY" \
  -H "Content-Type: application/json" \
  --data @batch.json
```

## GET /api/v1/products/{gtin} — public product read

Returns a **verified** product, its current formulation, nutrition, allergens, sources and assessment. No auth. `400 invalid_gtin`, `404 not_found`.

## POST /api/submissions/{id}/extract — internal

Runs AI label reading for the signed-in user's own submission (or any, for admins). Session cookie auth. 60 calls/hour per user. `503 extraction_not_configured` if no AI key is set — the form remains editable by hand.

## Not built

Authenticated consumer API, webhooks, bulk export, pagination/search endpoints (search is server-rendered at `/buscar`).
