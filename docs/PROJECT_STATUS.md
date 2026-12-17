# Project status

_Last updated: 2026-12-17 (session 1)_

## Summary

Phase 1 is built and passes local tests, including a full browser run of collect → review → verify → publish → public product page → search → JSON/CSV ingestion. **Nothing is deployed and no cloud resources were created.** The next step needs decisions/credentials from Marlon.

## What exists

- Database: 4 migrations (schema, security, functions, reference data), ~40 tables, RLS everywhere, versioned formulations, audit log, single publish path.
- Collector tool, admin dashboard + verification, API-key management.
- Research ingestion API (JSON + CSV) with validation, duplicate detection, batch records.
- Consumer basics: home, scan, search, product page, contribute missing product.
- Deterministic scoring engine with draft rules `0.1.0-draft`.
- AI label reading (needs `ANTHROPIC_API_KEY`); manual entry works without it.
- Docs, issue templates, CI workflow.

## Tests

| Check | Result |
|---|---|
| `npm run lint` | clean |
| `npm run typecheck` | clean |
| `npm test` | 34 unit tests pass (GTIN, scoring, ingestion) |
| `npm run test:db` | migrations apply on Postgres 16; RLS/publish/versioning/audit/search/rate-limit assertions pass |
| `npm run build` | passes |
| Browser E2E on local stack (Chromium, phone viewport) | passes |

### Not tested
- **Real Supabase Auth and Storage.** The local stack uses real Postgres + PostgREST but a stand-in for auth/storage.
- **AI label reading against the live API** (no key available). Code path is type-checked only.
- **Real phone cameras** (live barcode scanning, photo capture).
- Vercel deployment.

## Known issues / limitations

1. Ingredient and additive dictionaries are empty → sweetener/added-sugar/marker checks report "no data".
2. Allergen list is a seed; must be confirmed against Costa Rican/RTCA labelling rules.
3. Scoring is a draft without scientific review (see SCORING_POLICY.md).
4. No role-management UI: roles are set with SQL.
5. No duplicate-merge tool, no editing of already published products (republish via a new submission).
6. No offline capture; collector needs signal to send.
7. Sign-up is open to anyone once deployed; no CAPTCHA.
8. No error monitoring service.
9. App name, logo and palette are placeholders pending a brand decision.
10. Preliminary manufacturers are not shown publicly until verified (by design).

## Decisions needed from Marlon

1. **Supabase project:** approve creating a new project in org "Hat Fella Productions" (region, and plan — a new project may cost money depending on the org's plan/free-project quota). Then migrations get applied.
2. **Vercel:** approve a preview project under team `hat-fella-productions` and setting env vars.
3. **Anthropic API key** for label reading, and whether the default model (`claude-opus-5-5`, most accurate, est. a few cents per product) is acceptable or a cheaper one should be used.
4. **Accounts:** emails for the admin (Marlon) and collector (Fabian) users.
5. **Scientific reviewer** for the scoring methodology (nutritionist / food scientist) — required before public release.
6. **Name and brand.**
7. **Public sign-up:** open, or invite-only until launch?

## Next steps (after the decisions)

1. Create Supabase dev project → apply migrations → create accounts → set roles.
2. Deploy Vercel preview → run E2E on real stack → test on Fabian's phone.
3. First real collection session; tune the label-reading prompt on real labels; measure cost.
4. First research handoff (ChatGPT) through the ingestion API: ingredient dictionary + one manufacturer.
5. P1 backlog in ROADMAP.md.

## Session log

### Session 1 — 2026-12-17
Workspace was an empty repository. Built everything listed above. Connected services found: Supabase org (no project for this app), Vercel team (no project), GitHub repo. No external resources created or modified.
