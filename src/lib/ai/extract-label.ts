import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { extractionSchema, type Extraction } from "../schemas/product-data";

/**
 * Reads packaging photos and returns structured label data.
 *
 * The model transcribes; it does not assess. Scores are computed later
 * by the deterministic engine, and everything extracted here stays
 * "preliminary" until a person verifies it against the photos.
 */

export const EXTRACTION_MODEL = process.env.AI_EXTRACTION_MODEL || "claude-opus-5-5";

// USD per million tokens, used only for the cost estimate on the admin dashboard.
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};

const SYSTEM = `You transcribe food product labels photographed in Costa Rican supermarkets into structured data for a food database. Accuracy matters more than completeness: this data is shown to consumers after human verification, and a wrong number is worse than a missing one.

Rules:
- Transcribe only what is legibly printed in the photos. If a field is absent, cut off, blurry or ambiguous, return null for it and list the field name in "unreadable_fields". Never infer a value from the product type, the brand, or general knowledge.
- Copy the ingredient list verbatim into "ingredients_text" in its original language (usually Spanish), keeping percentages and parenthesised sub-ingredients. Then list the top-level ingredients in order in "ingredients"; keep each sub-ingredient group attached to its parent in "text".
- Nutrition: copy the numbers exactly as printed, in the units the schema names (grams, milligrams, kcal, kJ). If sodium is printed in g, convert to mg; if only salt is declared, leave sodium_mg null and say so in "notes". Do not compute values that are not printed (for example, do not derive kcal from kJ, or per-100 g from per-serving).
- If the table has both per-100 g/ml and per-serving columns, use the per-100 g/ml column and set basis accordingly, still filling serving_size, serving_unit and servings_per_container if printed. If it only has a per-serving column, use basis "per_serving".
- "gtin": the digits printed under the barcode, only if every digit is legible. Otherwise null.
- Allergens: only those declared on the label ("Contiene…", "Puede contener…", or highlighted in the ingredient list). Map them to the codes in the schema; ignore allergens that have no code.
- "category_slug": choose the closest category from the allowed values based on what the product visibly is; use null if unclear.
- Net quantity: the declared net content of the pack (for example 200 g, 1 L). For multipacks use the total and describe the pack in "variant_name".
- "notes": one or two short sentences in Spanish about anything a reviewer should double-check (glare, partial table, conflicting numbers between photos). Null if nothing.`;

export type LabelImage = { kind: string; mediaType: "image/jpeg" | "image/png" | "image/webp"; base64: string };

export type ExtractionResult =
  | { ok: true; data: Extraction; model: string; usage: Usage }
  | { ok: false; error: string; model: string; usage: Usage | null };
type Usage = { inputTokens: number; outputTokens: number; costUsd: number; durationMs: number };

const KIND_LABEL: Record<string, string> = {
  front: "Front of pack",
  barcode: "Barcode",
  ingredients: "Ingredient list",
  nutrition: "Nutrition table",
  other: "Other",
};

export function isExtractionConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

export async function extractLabel(images: LabelImage[], scannedGtin: string | null): Promise<ExtractionResult> {
  const started = Date.now();
  const client = new Anthropic();
  let usage: Usage | null = null;

  try {
    const response = await client.beta.messages.parse({
      model: EXTRACTION_MODEL,
      max_tokens: 16000,
      // If the model declines for policy reasons, let the API retry on its default fallback.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "medium", format: betaZodOutputFormat(extractionSchema) },
      messages: [
        {
          role: "user",
          content: [
            ...images.flatMap((img) => [
              { type: "text" as const, text: `Photo: ${KIND_LABEL[img.kind] ?? img.kind}` },
              { type: "image" as const, source: { type: "base64" as const, media_type: img.mediaType, data: img.base64 } },
            ]),
            {
              type: "text" as const,
              text: scannedGtin
                ? `The barcode was scanned in the app as ${scannedGtin}. Return this value in "gtin" unless the digits printed in the photos clearly differ, in which case return the printed digits and mention the mismatch in "notes".`
                : "No barcode was scanned; read it from the photos if legible.",
            },
          ],
        },
      ],
    });

    const price = PRICES[response.model] ?? PRICES[EXTRACTION_MODEL] ?? { input: 0, output: 0 };
    usage = {
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      costUsd: (response.usage.input_tokens * price.input + response.usage.output_tokens * price.output) / 1e6,
      durationMs: Date.now() - started,
    };

    if (response.stop_reason === "refusal") {
      return { ok: false, error: "El modelo declinó procesar estas imágenes.", model: response.model, usage };
    }
    if (response.stop_reason === "max_tokens" || !response.parsed_output) {
      return { ok: false, error: "La respuesta del modelo no se pudo interpretar. Intentá de nuevo con fotos más nítidas.", model: response.model, usage };
    }
    return { ok: true, data: response.parsed_output, model: response.model, usage };
  } catch (error) {
    let message = "Error inesperado en la extracción.";
    if (error instanceof Anthropic.AuthenticationError) message = "La clave de la API de IA no es válida.";
    else if (error instanceof Anthropic.RateLimitError) message = "Límite de uso de la API de IA alcanzado; intentá en unos minutos.";
    else if (error instanceof Anthropic.BadRequestError) message = `La API de IA rechazó la solicitud: ${error.message}`;
    else if (error instanceof Anthropic.APIConnectionError) message = "No se pudo conectar con la API de IA.";
    else if (error instanceof Anthropic.APIError) message = `Error de la API de IA (${error.status}).`;
    else if (error instanceof Error) message = error.message;
    return { ok: false, error: message, model: EXTRACTION_MODEL, usage };
  }
}
