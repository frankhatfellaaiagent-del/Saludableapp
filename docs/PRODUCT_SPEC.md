# Product specification

## Purpose

Help people in Costa Rica understand packaged food: what it contains, how processed it is, and how it compares to published nutrition thresholds — in clear, non-alarmist Costa Rican Spanish, with the source of every fact visible.

Inspired by the *function* of scan-and-rate apps. Design, methodology and database are our own.

## Users

| User | Needs | Surface |
|---|---|---|
| Consumer | Scan/search a product, understand it, contribute missing ones | `/`, `/escanear`, `/buscar`, `/producto/[gtin]`, `/aportar` |
| Collector (Fabian) | Capture many products per store visit, fast, on a phone | `/recolectar` |
| Admin (Marlon) | Verify, correct, publish, monitor quality and cost | `/admin` |
| Researcher (ChatGPT, via API key) | Deliver manufacturer data in bulk | `POST /api/v1/ingest` |

Roles: `consumer` (default on sign-up), `collector`, `researcher`, `admin`. Only an admin can change roles (currently by SQL; no UI yet).

## Product discovery workflow

1. Barcode scanned or typed → look up the **verified** catalogue.
2. Found → show product page.
3. Not found → ask for 4 photos: front, barcode, ingredients, nutrition table.
4. AI reads the photos into structured data. It is instructed to transcribe only; unreadable fields are returned as unreadable, never guessed.
5. Data lands in **staging** (`submissions`). The submitter compares it with the label and corrects it.
6. An admin verifies and publishes. Only then does it enter the catalogue.
7. Published products show an assessment with its limitations and sources.

Collectors may also register just a price for a product that already exists.

## Product page (consumer)

Sections, in order: identity and verification badge → preliminary-methodology banner → Calidad nutricional → Aspectos positivos → Aspectos a considerar (incl. declared allergens, limitations) → Nivel de procesamiento → Ingredientes → Información nutricional → Fuentes de información (source, date, completeness, confidence, methodology version).

There is deliberately **no single score or colour grade** yet: the methodology is a draft (see SCORING_POLICY.md).

## Collector tool requirements

- One screen: barcode → 4 photo tiles → store/price → send. Store and branch are remembered between products.
- Photos are compressed on the phone before upload.
- Sending does not wait for AI; the collector moves on and reviews later from the list ("Pendientes de tu revisión").
- If AI reading is unavailable or fails, the form is still editable by hand.

## Admin requirements

Dashboard: catalogue counts, verified share, average completeness, missing nutrition/ingredients, unidentified ingredients, possible duplicates, open conflicts, queue sizes, ingestion batches, AI calls/errors/estimated cost, system errors.
Actions: correct + verify + publish (with optional NOVA group), reject (with reason / mark duplicate), manage API keys. Every change is audit-logged.

Not built yet: merge tool for duplicates, editing published products directly, role management UI.

## Content rules

- Never present missing data as zero or as "good".
- Never say a product is healthy, unhealthy or dangerous. Say what the label declares and which threshold it crosses.
- Additives are named and explained, not condemned.
- Every assessment carries: methodology version, verification status, completeness, limitations.

## Future (schema prepared, not built)

Comparison, healthier alternatives, personal preferences/allergen alerts, scan history screen, price history, native apps, other Central American markets (`countries` has GT, SV, HN, NI, PA inactive).
