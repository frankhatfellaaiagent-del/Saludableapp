# Security

## Model

| Actor | Credential | Can do |
|---|---|---|
| Anonymous | publishable key | Read verified catalogue + reference data |
| Consumer | session | + own submissions (channel `consumer`), own preferences/history |
| Collector | session, role `collector` | + collector submissions, prices |
| Researcher (person) | session, role `researcher` | + read staging and research queue |
| Research client | ingestion API key | Create staging rows through `/api/v1/ingest` only. No database access |
| Admin | session, role `admin` | Everything, incl. publish and API keys |
| Server | secret key | Bypasses RLS. Used only in `src/lib/supabase/admin.ts` callers, after an explicit check |

## Controls in place

- **RLS on every table**; default privileges revoked and re-granted explicitly per table (`…02_security.sql`). Tested in `supabase/tests/`.
- **Role escalation blocked** by trigger: only an admin (or the service) can change `profiles.role`.
- **Staging guard trigger:** non-admins cannot approve/reject, change ownership, use research channels, or alter AI output fields.
- **Single publish path:** `publish_submission()` checks the caller is admin.
- **Audit log:** append-only (update/delete blocked by trigger) on catalogue, staging, roles and API keys. Key hashes are stripped from audit rows.
- **Secrets:** secret key and AI key only in server modules marked `server-only`; never `NEXT_PUBLIC_`. `.env*` git-ignored.
- **API keys:** random 192-bit secret, only SHA-256 hash stored, constant-time compare, shown once, revocable, per-key rate limit.
- **Rate limits:** ingestion (per key/minute), AI extraction (60/hour per user).
- **Input validation:** Zod on every boundary (forms, server actions, AI output, ingestion). GTIN check digit in app and DB constraint.
- **Uploads:** private bucket, 8 MB cap, JPEG/PNG/WebP only, path must start with the uploader's user id; reads via short-lived signed URLs.
- **Headers:** CSP, `X-Frame-Options: DENY`, `nosniff`, strict referrer policy, camera limited to same origin.
- **Open redirect:** login `next` parameter restricted to local paths.
- **AI:** label photos are untrusted input. The model has no tools and returns schema-constrained data that a human reviews before publication. It cannot write to the catalogue.

## Not done yet

| Gap | Risk | Plan |
|---|---|---|
| No end-to-end test against real Supabase Auth/Storage | Config differences from the local test stack | Run the E2E flow on a dev project before any real use |
| Supabase Auth settings (email confirmation, password policy, leaked-password check, MFA for admin) | Weak accounts | Configure when the project is created |
| No error monitoring/alerting service | Failures only visible in `system_errors` | Phase 2 |
| No CAPTCHA / abuse protection on public sign-up and consumer uploads | Spam, AI cost | Before public launch; consider closing sign-up until then |
| CSP allows inline scripts/styles | Weaker XSS defence | Nonce-based CSP before public launch |
| No backups/restore drill, no privacy policy/terms | Data loss, legal (Ley 8968) | Before public launch |
| No dependency/secret scanning in CI | Supply chain | Enable Dependabot + secret scanning on GitHub |
| Rate limiter is fixed-window in Postgres | Burst at window edges | Acceptable for now |

## Rules for changes

- No production deploy, paid service, or destructive DB change without Marlon's approval.
- New tables: RLS + grants + test (see DATA_SCHEMA.md).
- Report a vulnerability privately to Marlon; do not open a public issue.
