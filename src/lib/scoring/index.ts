import draft from "./rules/v0.1.0-draft.json";
import type { ScoringRules } from "./engine";

export * from "./engine";

/** Bundled copy of the draft rules; the database row is the source of truth at runtime. */
export const DRAFT_RULES = draft as ScoringRules;
