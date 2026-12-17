# Saludable (working name)

Spanish-first food intelligence app for Costa Rica: scan a product, see what is in it, and understand it in plain language. Built to expand to the rest of Central America.

> Status: **Phase 1 — internal collection tool**. A Supabase dev database exists; the app is not deployed. Scoring methodology is a **draft** and must not be shown publicly as final. See [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md).

## What works today

| Area | State |
|---|---|
| Collector tool (`/recolectar`): barcode, 4 photos, store, price, AI label reading, review | Working (AI reading needs an API key) |
| Admin (`/admin`): dashboard, verification queue, approve/reject, API keys | Working |
| Research ingestion (`POST /api/v1/ingest`, JSON or CSV) | Working |
| Consumer: scan, search, product page with preliminary assessment, submit missing product | Working (basic) |
| Comparison, alternatives, preferences UI, history screen | Not built |

## Stack

Next.js 16 (App Router) · TypeScript · Tailwind 4 · Supabase (Postgres, Auth, Storage) · Anthropic API (label reading) · Vitest.

## Run locally

```bash
npm install
cp .env.example .env.local   # fill in Supabase + Anthropic values
npm run dev
```

Database: apply `supabase/migrations/*.sql` in order to a Supabase project (`supabase db push`, or the SQL editor).

No Supabase project yet? A Docker-free smoke-test stack (real Postgres + real migrations/RLS + PostgREST + a test auth/storage gateway):

```bash
POSTGREST_BIN=/path/to/postgrest ./scripts/dev-stack/start.sh
```

It prints the env values and test users. It is for testing only, never production.

## Checks

```bash
npm run lint
npm run typecheck
npm test          # unit tests (GTIN, scoring engine, ingestion)
npm run test:db   # migrations + RLS + publish flow on a throwaway Postgres
npm run build
```

## Documentation

| File | Purpose |
|---|---|
| [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md) | Current state, open issues, decisions needed. **Read first.** |
| [docs/PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md) | What the product does and for whom |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the system is put together |
| [docs/DATA_SCHEMA.md](docs/DATA_SCHEMA.md) | Database tables and rules |
| [docs/API_SPEC.md](docs/API_SPEC.md) | HTTP API (ingestion, product read) |
| [docs/SCORING_POLICY.md](docs/SCORING_POLICY.md) | Assessment methodology and its limits |
| [docs/RESEARCH_PROTOCOL.md](docs/RESEARCH_PROTOCOL.md) | How external research (ChatGPT) hands data over |
| [docs/SECURITY.md](docs/SECURITY.md) | Security model |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Phases and backlog |
| [docs/DECISION_LOG.md](docs/DECISION_LOG.md) | Decisions and reasons |
| [CLAUDE.md](CLAUDE.md) / [AGENTS.md](AGENTS.md) | Rules for AI coding agents |

## Team

Marlon (founder, admin) · Fabian (marketing, in-store data collection) · Claude Code (engineering) · ChatGPT (external research; hands data over via [docs/RESEARCH_PROTOCOL.md](docs/RESEARCH_PROTOCOL.md)).
