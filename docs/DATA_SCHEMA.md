# Data schema

Source of truth: `supabase/migrations/`. This is the map.

## Rules that hold everywhere

- Every catalogue fact links to a **source** (`sources`: type, title, URL, publisher, `retrieved_at`, license, usage permission).
- Every catalogue entity has a **verification status**: `unverified` → `preliminary` → `verified` (or `rejected`, `superseded`). Anonymous users and consumers only see `verified`.
- Products are per **market** (`country_code`). The same GTIN is never silently reused across formulations: label changes create a new **formulation version**.
- Pack sizes are separate **variants**; each has its own barcode(s).
- Nothing is hard-deleted from the catalogue by the app. `audit_logs` is append-only.

## Tables

### Reference
`countries` (CR active; GT, SV, HN, NI, PA inactive) · `retailers` · `product_categories` · `allergens` (seed list — **needs confirmation against RTCA labelling regulation**) · `additives` · `ingredients` (+ flags `is_added_sugar`, `is_sweetener`, `is_upf_marker`) · `ingredient_synonyms` · `scientific_evidence` · `regulatory_references`.

The ingredient/additive dictionaries are **empty**. They must be filled from cited sources by research; until then ingredients show as "not yet identified" and sweetener/marker checks report "no data".

### Catalogue
| Table | Notes |
|---|---|
| `manufacturers`, `brands` | Brand → manufacturer |
| `products` | Name, brand, category, market |
| `product_variants` | Pack size/presentation of a product |
| `barcodes` | `gtin` unique, check-digit validated by constraint |
| `product_formulations` | Versioned. Exactly one `is_current` per variant. Old versions kept with validity dates |
| `product_ingredients` | Ordered, text as on label, optional link to `ingredients` |
| `nutrition_facts` | Per formulation; basis `per_100g` / `per_100ml` / `per_serving`; nullable values (null = not declared) |
| `formulation_allergens` | `contains` / `may_contain` |
| `product_sources` | Which source supports which product/formulation |
| `product_prices` | Price observations: retailer, branch, currency, date |
| `product_scores` | Cached assessment per formulation + methodology version |
| `scoring_methodology_versions` | `draft` / `under_review` / `approved` / `retired`. `approved` requires reviewer + date (constraint) |

### Staging and workflow
| Table | Notes |
|---|---|
| `submissions` | One row per collected/ingested product. `raw_payload` (research), `extracted` (AI), `reviewed` (human). Status: `draft → uploaded → extracting → extracted → needs_review → approved / rejected / duplicate` (`error` if AI failed) |
| `product_photos` | Storage path + kind (front, barcode, ingredients, nutrition) |
| `verification_queue` | Items for admin: submissions, conflicts |
| `research_queue` | Tasks for external research (`task_id` like `RES-2026-001`) |
| `ingestion_batches` | One per API/CSV call: counts, errors |
| `api_clients` | Ingestion keys (only a SHA-256 hash is stored) |

### Users
`profiles` (role) · `user_preferences` · `user_ingredient_preferences` · `scan_history`. Each user sees only their own.

### Operations
`ai_usage_logs` (model, tokens, estimated cost) · `system_errors` · `audit_logs` · `rate_limits`.

## Functions and views

| Object | Purpose |
|---|---|
| `publish_submission(id, nova, notes, status)` | The only path staging → catalogue. Admin/service only. `status` = `verified` (default) or `preliminary` |
| `publish_task_as_preliminary(task_id, limit)` | Bulk preliminary publish of one research task. Service only |
| `reject_submission(id, reason, duplicate)` | Close a submission |
| `search_products(q, max_results)` | Accent-insensitive fuzzy search (pg_trgm) |
| `variant_summary` (view) | Flat product+brand+barcode view; respects the caller's RLS |
| `duplicate_product_candidates` (view) | Similar names within a brand |
| `admin_dashboard_stats()` | Dashboard numbers |
| `check_rate_limit(key, max, window)` | Fixed-window limiter (service only) |
| `is_valid_gtin(text)` | GS1 check digit |

## Adding a table (checklist)

1. New migration file (never edit one already applied to a shared database).
2. `enable row level security` + policies.
3. Explicit `grant`s — defaults are revoked in `…02_security.sql`.
4. Audit trigger if it holds catalogue or permission data.
5. A test in `supabase/tests/`.
