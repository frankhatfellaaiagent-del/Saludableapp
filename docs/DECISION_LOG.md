# Decision log

Newest first. Each entry: decision — reason — how to reverse.

## 2026-12-17

1. **Working name "Saludable".** Placeholder; one constant in `src/lib/brand.ts`. *Open:* Marlon picks the real name.
2. **Single Next.js app** for consumer, collector and admin. Simplest; split later if needed.
3. **Staging table + one DB publish function** instead of writing the catalogue from the app. Protects published data from AI/API/app bugs; keeps rules valid for future native clients.
4. **Rules enforced in Postgres** (RLS, triggers, constraints). Default privileges revoked; every table needs explicit grants.
5. **No single score/grade in v0.** Separate assessments with a draft banner, until scientific review. Draft rules use PAHO NPM 2016 thresholds because it is the regional public-health reference; **not yet reviewed**.
6. **NOVA group only from a human reviewer.** Automatic NOVA classification from ingredient text is unreliable; shown as a hint at most.
7. **Label reading model: `claude-opus-5-5`**, configurable via `AI_EXTRACTION_MODEL`, structured output validated by Zod, server-side fallback enabled. Accuracy over cost for now (est. a few US cents per product; measure in `ai_usage_logs`). *Open:* Marlon may prefer a cheaper model after measuring.
8. **Ingestion via API keys into staging only.** Research never gets database credentials.
9. **`cacheComponents` / partial prerendering left off.** Every page is user- or data-dependent; caching adds risk without benefit at this size.
10. **Barcode scanning:** native `BarcodeDetector` where available, `@zxing/browser` fallback. No paid SDK.
11. **Docker-free DB tests** (`scripts/db-test.sh`) and local smoke stack (`scripts/dev-stack/`) because the build environment has no Docker. The gateway in the dev stack is a test stand-in, not Supabase.
12. **Docs in English, UI in Costa Rican Spanish.**
13. **Migrations editable in place until first applied** to a shared database; append-only after.
14. **Owner may discard own submission until it is sent to verification** (`draft/uploaded/extracting/extracted/error`).
15. **Preliminary manufacturers are hidden from the public** until verified, like any other catalogue entity.
