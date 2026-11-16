import { describe, expect, it } from "vitest";
import { barcodeProblem, ean13CheckDigit, inStoreEan13, isValidEan13 } from "./barcode.js";

describe("EAN-13", () => {
  it("computes GS1 check digits", () => {
    expect(ean13CheckDigit("400638133393")).toBe(1); // 4006381333931
    expect(ean13CheckDigit("890100000000")).toBe(2); // 8 + 9*3 + 1*3 = 38
    expect(isValidEan13("4006381333931")).toBe(true);
    expect(isValidEan13("4006381333932")).toBe(false);
  });

  it("builds in-store codes with the 20 prefix and a valid check digit", () => {
    expect(inStoreEan13(1)).toBe("2000000000015");
    for (const n of [1, 42, 9_999_999_999]) {
      const code = inStoreEan13(n);
      expect(code).toMatch(/^20\d{11}$/);
      expect(isValidEan13(code)).toBe(true);
    }
    expect(() => inStoreEan13(0)).toThrow();
    expect(() => inStoreEan13(10_000_000_000)).toThrow();
  });

  it("accepts EAN-13 or Code 128 supplier codes and rejects bad check digits", () => {
    expect(barcodeProblem("4006381333931")).toBeNull();
    expect(barcodeProblem("4006381333932")).toMatch(/check digit/);
    expect(barcodeProblem("SUP-ABC/123")).toBeNull();
    expect(barcodeProblem("has space")).not.toBeNull();
    expect(barcodeProblem("x".repeat(49))).not.toBeNull();
  });
});
