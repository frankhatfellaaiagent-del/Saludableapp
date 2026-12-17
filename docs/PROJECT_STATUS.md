# Project status

_Last updated: 2026-12-17 (session 1, after Supabase setup)_

## Summary

Phase 1 is built and passes local tests, including a full browser run of collect → review → verify → publish → public product page → search → JSON/CSV ingestion. A Supabase dev project exists with all migrations applied. **The app itself is not deployed** and has not yet been run against that project (it needs the project's secret key, which only Marlon can copy from the dashboard).

## Cloud resources

| Resource | Details |
|---|---|
| Supabase project `saludable-dev` | ref `nbmobuuaugpnmrvuqqaw`, region `us-east-1`, org "Hat Fella Productions" (Pro plan — an extra project is billed for compute; check Billing for the exact amount). URL `https://nbmobuuaugpnmrvuqqaw.supabase.co` |
| Migrations applied | `core_schema`, `security`, `functions`, `reference_data`, `hardening` |
| Vercel project `saludable-app` | team `hat-fella-productions`, linked to this repo; deploys on every push. Env: Supabase URL + publishable key. `SUPABASE_SECRET_KEY` and `ANTHROPIC_API_KEY` not set yet |

Verified on the live project: 37 tables, all with RLS; 68 table policies + 4 storage policies; private `product-photos` bucket; reference data loaded; anonymous clients can read reference data and the (empty) verified catalogue, and are denied on staging, audit log and publish. No users exist yet.

## What exists

- Database: 5 migrations (schema, security, functions, reference data, hardening), 37 tables, RLS everywhere, versioned formulations, audit log, single publish path.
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

| Live Supabase project | migrations applied; RLS/grants spot-checked through the public REST API; security advisor run and warnings fixed or accepted (DECISION_LOG 18) |

### Not tested
- **The app against the live Supabase project** (sign-up/login, photo upload, publish). Needs the secret key in the app's environment.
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

1. **Secret key:** in Supabase → Project Settings → API Keys, create/copy the secret key and add it as `SUPABASE_SECRET_KEY` where the app runs (Vercel env var). Do not paste it in chat or commit it.
2. **Vercel:** approve a preview project under team `hat-fella-productions` and setting env vars.
3. **Accounts:** sign up in the app once it is running (Marlon, Fabian); roles are then set to `admin` / `collector`.
4. **Auth settings:** confirm email confirmation on, and whether public sign-up stays open or invite-only until launch.
5. **Anthropic API key** for label reading, and whether the default model (`claude-opus-5-5`) is acceptable on cost (not measured yet) or a cheaper one should be used.
6. **Scientific reviewer** for the scoring methodology — required before public release.
7. **Name and brand.**
8. **Repository:** it is public; make it private? Create a `main` branch so work can go through pull requests?

## Next steps (after the decisions)

1. Deploy Vercel preview with the Supabase env vars → create accounts → set roles.
2. Run the E2E flow on the real stack → test on Fabian's phone.
3. First real collection session; tune the label-reading prompt on real labels; measure cost.
4. First research handoff (ChatGPT) through the ingestion API: ingredient dictionary + one manufacturer.
5. P1 backlog in ROADMAP.md.

## Session log

### Session 1 — 2026-12-17
Workspace was an empty repository. Built everything listed above. Connected services found: Supabase org, Vercel team (no project), GitHub repo. After Marlon's approval, created Supabase project `saludable-dev` and applied all migrations; nothing else external was created or modified.
