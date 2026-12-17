# Research protocol (ChatGPT → Claude Code)

ChatGPT and Claude Code **do not share memory or conversation history**. Anything not written in a handoff does not exist for engineering.

## What research is asked to do

- Find official manufacturer product data for Costa Rica (ingredients, nutrition, pack sizes, GTINs) and regulations/evidence.
- Fill the ingredient and additive dictionaries with cited sources.
- Outreach to manufacturers for direct data and usage permission.

## Non-negotiables

1. **Never invent or estimate.** Unknown = `null`. No values "typical for this category". No GTINs derived or guessed.
2. **Every record has a source** with URL and retrieval date. Prefer the manufacturer's own Costa Rica/Central America page. A US/Mexico page for the same brand is a *different market* — say so in `known_limitations`.
3. **Copy text as published** (ingredients in original language and order).
4. **State limitations**: per-serving only, image-only label, date of page unknown, pack size uncertain, etc.
5. **Respect licensing.** Note terms of use. Do not bulk-copy databases whose license forbids it (check Open Food Facts ODbL obligations before using it).
6. Research data enters as `unverified`/`preliminary`. Only a human admin verifies.

## Three delivery channels

| Channel | Use for | How |
|---|---|---|
| **A. Ingestion API** | Structured product data (preferred) | `POST /api/v1/ingest` — see [API_SPEC.md](API_SPEC.md). Marlon provides the key |
| **B. File in repo** | Same data when no API access; regulations, evidence summaries | `docs/research/<TASK-ID>.json` / `.csv` / `.md`, added by Marlon |
| **C. GitHub issue** | Every handoff gets one (template "Research handoff") | Links to A or B |

## Handoff format (required fields)

```
Task ID:                     RES-2026-001
Source URLs:                 one per line
Retrieval dates:             ISO date per source
Structured data:             attached JSON/CSV, or "sent via API, batch_id …"
Verification status:         unverified | preliminary  (+ how it was checked)
Known limitations:           …
Required engineering action: e.g. "ingest batch", "add allergen X to reference list"
Acceptance criteria:         e.g. "23 records in review queue; 0 rejected for GTIN"
```

Task IDs: `RES-YYYY-NNN`, assigned in the research issue. One task = one coherent batch (e.g. one manufacturer).

## What happens after delivery

1. API/CSV validation returns per-record accept/reject with reasons. Fix and resend rejected records under the same task ID.
2. Accepted records appear in the admin verification queue with source, limitations and duplicate warnings.
3. Admin verifies against the source and publishes, corrects, or rejects.
4. The issue is closed with the outcome.

## Examples

- [research/examples/handoff-example.json](research/examples/handoff-example.json) — format only; placeholder values are fictitious and marked as such.
- [research/examples/ingest-template.csv](research/examples/ingest-template.csv) — header row.

## Prompt to give ChatGPT at the start of a research session

> You are doing product-data research for a Costa Rican food app. You do not share memory with the engineering agent. Follow `docs/RESEARCH_PROTOCOL.md` exactly: never invent or estimate values, cite a source URL and retrieval date for every record, use `null` for anything not published, and deliver in the handoff format with a Task ID.
