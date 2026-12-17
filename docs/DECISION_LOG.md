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
16. **Supabase dev project `saludable-dev`** created in org "Hat Fella Productions", region `us-east-1` (closest to Costa Rica), approved by Marlon. It is the dev/preview database; production will be a separate project.
17. **Migrations are now append-only** (rule 13 triggered): they are applied to `saludable-dev`. `…05_hardening.sql` was added after the first security-advisor run instead of editing earlier files.
18. **Advisor warnings accepted on purpose:** `is_admin` / `is_staff` / `current_app_role` stay callable (RLS policies need them; they only reveal the caller's own role); `publish_submission` / `reject_submission` / `admin_dashboard_stats` stay callable by signed-in users because each checks for admin itself; `rate_limits` has no policies because only the service role uses it.
19. **Open Food Facts data enters as unverified staging records only** (source type `other`, per-product URL, licence recorded). OFF-computed NOVA / Nutri-Score are never imported. Rows with neither nutrition nor ingredients are not loaded. *Open:* whether to publish OFF-derived data at all, given ODbL attribution and share-alike.
20. **Preliminary publishing allowed (Marlon, 2026-12-17).** Research/community data may be public before a human checks it against the label, stored as `preliminary` and shown with a "Datos sin verificar" warning, the source and its licence. It still goes only through `publish_submission()` (new `p_status` argument). Preliminary data can never change a product already in the catalogue, and rows with a plausibility warning stay in review. Accepts ODbL attribution/share-alike for Open Food Facts-derived data.
