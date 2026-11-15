import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseBill } from "./parse.js";
import { itemKey, learnTemplate, templateOf } from "./template.js";
import { groupLines, wordsFromText } from "./words.js";

const linesOf = (text: string) => groupLines(wordsFromText(text));
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

describe("supplier templates", () => {
  const text = fixture("custom-labels.txt");
  const first = parseBill(linesOf(text));
  const verified = [
    { description: "Kids Vest Rib 75cm", hsn: "6109", qty: 30, unitCost: 4_200, mrp: null, discountPct: 0, taxPct: null, amount: 126_000 },
    { description: "Kids Brief Printed 70cm", hsn: "6108", qty: 24, unitCost: 3_500, mrp: null, discountPct: 5, taxPct: null, amount: 79_800 },
  ];
  const template = learnTemplate(
    first.columns,
    first.items.map((it, k) => ({ cells: it.cells, verified: verified[k] })),
    first.bounds,
  );

  it("reads a dealer's own labels only by arithmetic the first time", () => {
    expect(first.layout).toBe("header");
    expect(first.items.map((i) => [i.qty, i.rate, i.amount])).toEqual([
      [30, 4_200, 126_000],
      [24, 3_500, 79_800],
    ]);
    // "Sale Rt" is unknown, so the rate came from arithmetic and is flagged for a look.
    expect(first.items[0].confidence.rate).toBeLessThanOrEqual(75);
  });

  it("learns which of the dealer's columns hold what", () => {
    expect(template?.columns.map((c) => [c.label, c.field])).toEqual([
      ["Particulars", "description"],
      ["Code", "hsn"],
      ["Pcs", "qty"],
      ["Sale Rt", "rate"],
      ["Less", "discount"],
      ["Value", "amount"],
    ]);
    expect(templateOf(JSON.parse(JSON.stringify(template)))).toEqual(template);
  });

  it("maps the next bill directly from the learnt labels", () => {
    const next = parseBill(linesOf(text.replace("NBH/77", "NBH/81")), { template });
    expect(next.billNumber).toBe("NBH/81");
    expect(next.items[1]).toMatchObject({ hsn: "6108", qty: 24, rate: 3_500, discountPct: 5, amount: 79_800, rowCheck: true });
    expect(next.items[1].confidence.rate).toBe(100);
  });

  it("finds the table by position when the header row is missing", () => {
    const headerless = text.split("\n").filter((l) => !l.startsWith("Particulars")).join("\n");
    const next = parseBill(linesOf(headerless), { template });
    expect(next.layout).toBe("template");
    expect(next.items.map((i) => [i.description, i.hsn, i.qty, i.rate, i.amount])).toEqual([
      ["Kids Vest Rib 75cm", "6109", 30, 4_200, 126_000],
      ["Kids Brief Printed 70cm", "6108", 24, 3_500, 79_800],
    ]);
  });

  it("normalises item names for the learnt item map", () => {
    expect(itemKey("  Baby Romper (3-6M), Full-Sleeve ")).toBe("baby romper 3 6m full sleeve");
  });
});
