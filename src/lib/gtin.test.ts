import { describe, expect, it } from "vitest";
import { checkGtin, cleanGtin, gtinCheckDigit, isValidGtin } from "./gtin";

describe("gtin", () => {
  it("accepts valid EAN-13, UPC-A, EAN-8 and GTIN-14", () => {
    expect(isValidGtin("7441001600012")).toBe(true);
    expect(isValidGtin("036000291452")).toBe(true);
    expect(isValidGtin("96385074")).toBe(true);
    expect(isValidGtin("10614141000415")).toBe(true);
  });
  it("rejects wrong check digits, lengths and non-digits", () => {
    expect(isValidGtin("7441001600013")).toBe(false);
    expect(isValidGtin("12345")).toBe(false);
    expect(isValidGtin("74410016000ab")).toBe(false);
    expect(isValidGtin("")).toBe(false);
    expect(isValidGtin(null)).toBe(false);
  });
  it("computes check digits", () => {
    expect(gtinCheckDigit("744100160001")).toBe(2);
    expect(gtinCheckDigit("03600029145")).toBe(2);
  });
  it("cleans separators", () => {
    expect(cleanGtin("7 441001-600012")).toBe("7441001600012");
    expect(checkGtin(" 7441001 600012 ")).toEqual({ ok: true, gtin: "7441001600012" });
  });
  it("explains failures", () => {
    expect(checkGtin("")).toEqual({ ok: false, reason: "empty" });
    expect(checkGtin("123")).toEqual({ ok: false, reason: "format" });
    expect(checkGtin("7441001600013")).toEqual({ ok: false, reason: "check_digit" });
  });
  it("rejects in-store variable-weight codes", () => {
    const body = "210000012345";
    const code = body + gtinCheckDigit(body);
    expect(isValidGtin(code)).toBe(true);
    expect(checkGtin(code)).toEqual({ ok: false, reason: "restricted" });
  });
});
