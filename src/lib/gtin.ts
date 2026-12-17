/** GS1 GTIN utilities (GTIN-8, UPC-A/GTIN-12, EAN-13, GTIN-14). */

const VALID_LENGTHS = new Set([8, 12, 13, 14]);

/** Strips spaces/dashes a scanner or a person may introduce. */
export function cleanGtin(input: string): string {
  return input.replace(/[\s-]/g, "");
}

export function gtinCheckDigit(body: string): number {
  let total = 0;
  for (let i = 0; i < body.length; i++) {
    const digit = body.charCodeAt(body.length - 1 - i) - 48;
    total += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (total % 10)) % 10;
}

export function isValidGtin(input: string | null | undefined): boolean {
  if (!input) return false;
  const code = cleanGtin(input);
  if (!/^\d+$/.test(code) || !VALID_LENGTHS.has(code.length)) return false;
  return gtinCheckDigit(code.slice(0, -1)) === Number(code.at(-1));
}

/**
 * Barcodes printed on variable-weight items (prefix 2 / 02 / 20-29) encode a
 * price or weight, not a product identity. They must not be stored as GTINs.
 */
export function isRestrictedCirculationGtin(input: string): boolean {
  const code = cleanGtin(input);
  if (code.length === 13) return code.startsWith("2");
  if (code.length === 12) return code.startsWith("2");
  return false;
}

export type GtinCheck =
  | { ok: true; gtin: string }
  | { ok: false; reason: "empty" | "format" | "check_digit" | "restricted" };

export function checkGtin(input: string | null | undefined): GtinCheck {
  if (!input || !input.trim()) return { ok: false, reason: "empty" };
  const gtin = cleanGtin(input);
  if (!/^\d+$/.test(gtin) || !VALID_LENGTHS.has(gtin.length)) return { ok: false, reason: "format" };
  if (!isValidGtin(gtin)) return { ok: false, reason: "check_digit" };
  if (isRestrictedCirculationGtin(gtin)) return { ok: false, reason: "restricted" };
  return { ok: true, gtin };
}

export const GTIN_ERROR_ES: Record<Exclude<GtinCheck, { ok: true }>["reason"], string> = {
  empty: "Falta el código de barras.",
  format: "El código debe tener 8, 12, 13 o 14 dígitos.",
  check_digit: "El código no es válido (dígito verificador incorrecto). Revisalo o escanealo de nuevo.",
  restricted: "Este código es interno de la tienda (producto por peso) y no identifica al producto.",
};
