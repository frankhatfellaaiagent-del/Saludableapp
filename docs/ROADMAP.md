# Roadmap

## Phases

| Phase | Goal | State |
|---|---|---|
| 1. Foundation + collector tool | Schema, security, staging→publish, collector app, admin verification, ingestion API, draft scoring engine | **Built, tested locally. Not deployed** |
| 2. Real data | Supabase + Vercel preview live; Fabian collecting; first manufacturer batches; ingredient/additive dictionary; duplicate merge tool; error monitoring | Next |
| 3. Methodology | Scientific review of scoring; CR/RTCA regulation mapping; approved rules v1 | Needs reviewer |
| 4. Consumer beta | Comparison, alternatives, preferences/allergen alerts, history, offline-tolerant scanning, privacy policy/terms, abuse protection | — |
| 5. Launch | Production, branding, store listing as PWA, analytics, support process | — |
| 6. Expansion | Native apps, other Central American markets, manufacturer portal, price intelligence | — |

## Prioritised backlog

### P0 — blocks real use (needs Marlon)
1. Create Supabase dev project, apply migrations, create admin + collector accounts.
2. Vercel preview project + env vars.
3. Anthropic API key for label reading.
4. Run the end-to-end flow on the real stack with real phones (camera, uploads).

### P1 — Phase 2 engineering
5. Role management UI (admin sets collector/researcher).
6. Duplicate merge tool; edit published products; conflict resolution screen.
7. Ingredient dictionary import path (research → `ingredients`, `additives`, synonyms) + matching of label ingredients.
8. Offline/poor-signal capture queue for the collector tool.
9. Generated Supabase TypeScript types; error monitoring; Dependabot.
10. Research queue UI (create tasks, track handoffs).
11. Barcode read from the barcode photo when live scanning fails (currently AI-read only if extraction is configured).

### P2 — consumer
12. Comparison and alternatives (same category, fewer excesses).
13. Preferences and allergen alerts; scan history screen.
14. Explanations of ingredients/additives backed by `scientific_evidence`.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Scoring shown before scientific review | Credibility, legal | Draft banner everywhere; no single grade; approval constraint in DB |
| Wrong data published (AI misread, wrong market) | Trust | Human verification required; sources shown; versioned formulations |
| Manufacturers dispute assessments | Legal | Only label facts + published thresholds; audit trail; correction process (to define) |
| Data licensing (manufacturer sites, third-party DBs) | Legal | Record license/permission per source; prefer direct manufacturer agreements |
| AI cost at scale | Money | Usage logged with cost; rate limits; model is configurable |
| One collector, large catalogue | Slow coverage | Manufacturer-first ingestion; consumer contributions |
| Label-only data lacks "added sugars" | Assessment accuracy | Explicit fallback note; ask manufacturers |
| Small team, no monitoring yet | Silent failures | Phase 2 monitoring; CI on every push |
