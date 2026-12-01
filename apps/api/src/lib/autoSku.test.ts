import { describe, expect, it } from "vitest";
import { baseSku } from "./autoSku.js";

describe("baseSku", () => {
  it("uses the India-time month and pads the id to 4 digits", () => {
    expect(baseSku(52, new Date("2026-12-10T10:00:00+05:30"))).toBe("B120052");
    expect(baseSku(12345, new Date("2026-12-10T10:00:00+05:30"))).toBe("B1212345");
    expect(baseSku(7, new Date("2026-03-01T00:00:00+05:30"))).toBe("B030007");
  });

  it("switches month at IST midnight, not UTC midnight", () => {
    // 30 Nov 19:00 UTC is already 1 Dec 00:30 in India.
    expect(baseSku(1, new Date("2026-11-30T19:00:00Z"))).toBe("B120001");
    expect(baseSku(1, new Date("2026-11-30T18:29:59Z"))).toBe("B110001");
  });
});
