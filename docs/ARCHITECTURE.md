# Architecture

```
Phone / browser (PWA)
   │  publishable key + user session (RLS enforced)
   ▼
Next.js app (Vercel)                         External research (ChatGPT)
 ├─ pages + server actions ───────────────┐        │ API key
 ├─ /api/submissions/[id]/extract ──► Anthropic API │
 ├─ /api/v1/ingest  ◄──────────────────────────────┘
 └─ /api/v1/products/[gtin]
   │  user session (RLS)   │ secret key (server only, after explicit checks)
   ▼                       ▼
Supabase: Postgres (RLS, publish_submission) · Auth · Storage (private bucket product-photos)
```

## Principles

1. **Staging and catalogue are separate.** Everything from phones, AI or research enters `submissions`. Only `publish_submission()` (admin, in the database) writes the catalogue. An AI or API bug cannot corrupt published data.
2. **The database enforces the rules.** RLS, triggers and constraints — not just app code — decide who can read/write what, so any future client (native app) gets the same guarantees.
3. **Scoring is pure code + a rules file.** No AI, no database logic. Same input → same output. Rules are versioned.
4. **Boring and small.** One Next.js app, one database. No queues, microservices or caches until needed.

## Code map

| Path | What |
|---|---|
| `src/app/` | Routes. `(consumer)`: `/`, `/buscar`, `/escanear`, `/producto/[gtin]`, `/aportar`. Staff: `/recolectar`, `/admin`. |
| `src/app/api/` | `submissions/[id]/extract` (AI reading), `v1/ingest`, `v1/products/[gtin]` |
| `src/proxy.ts` | Session refresh + redirect signed-out users from protected paths (Next 16 name for middleware) |
| `src/lib/schemas/product-data.ts` | Canonical `ProductData` shape (Zod) shared by AI, ingestion, review |
| `src/lib/scoring/` | Engine + `rules/v*.json` |
| `src/lib/ai/extract-label.ts` | Label reading (server only) |
| `src/lib/ingest/` | Batch schema, CSV parser, API-key hashing |
| `src/lib/supabase/` | `client` (browser), `server` (user session), `admin` (secret key, server only) |
| `src/lib/gtin.ts` | Barcode validation (same rule exists in SQL: `is_valid_gtin`) |
| `supabase/migrations/` | Schema, security, functions, reference data |
| `supabase/tests/` | SQL tests for RLS and the publish flow |
| `scripts/db-test.sh` | Runs migrations + tests on a throwaway Postgres |
| `scripts/dev-stack/` | Docker-free local stack for smoke tests |

## Key flows

**Collect:** browser inserts `submissions` row (RLS: own row, status `uploaded`) → uploads compressed photos to `product-photos/{user_id}/{submission_id}/{kind}.jpg` → fires `POST /api/submissions/{id}/extract` → server checks ownership + rate limit, downloads photos, calls the model, validates output against the schema, stores it in `submissions.extracted`, logs tokens/cost in `ai_usage_logs` → collector reviews → `needs_review` → admin publishes.

**Ingest:** `POST /api/v1/ingest` with `Authorization: Bearer fi_…` → key hash check, rate limit, size cap → validate every record (schema, GTIN check digit, plausibility) → detect duplicates against catalogue and pending submissions → insert accepted records as `submissions` (`needs_review`) → per-record result returned. The key can only create staging rows; it has no database access.

**Publish:** `publish_submission(id, nova_group, notes)`: creates source; creates manufacturer/brand/product/variant/barcode if the GTIN is new; if ingredients differ from the current formulation, creates a **new formulation version** and marks the old one superseded (history kept); never overwrites existing nutrition — a difference opens a `conflict` item in the verification queue; records allergens, price, photos.

**Assess:** product page loads the current formulation + active rules → `assess()` → rendered. Result is also cached in `product_scores` at publish time, tagged with the methodology version.

## Environments

| | Now | Planned |
|---|---|---|
| Local | Dev stack or a Supabase dev project | same |
| Preview | — | Vercel preview + Supabase dev project |
| Production | — | Vercel prod + separate Supabase project (after approval) |

## Native apps later

All business rules live in Postgres (RLS, functions) and in framework-free TypeScript (`src/lib/scoring`, `gtin`, `schemas`). A native client can use Supabase directly plus the `/api` routes.
