import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findGstins, gstinValid, parseBill, parseDate, parseMoney, solveRow } from "./parse.js";
import { groupLines, wordsFromText, type Word } from "./words.js";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const parseFixture = (name: string) => parseBill(groupLines(wordsFromText(fixture(name))));

describe("bill parser helpers", () => {
  it("reads Indian amounts, dates and GSTINs", () => {
    expect(parseMoney("1,23,456.78")).toBe(12_345_678);
    expect(parseMoney("₹ 5,269.00")).toBe(526_900);
    expect(parseMoney("1299.5O")).toBe(129_950);
    expect(parseMoney("PCS")).toBeNull();
    expect(parseDate("Dated 12-Nov-2026")).toBe("2026-11-12");
    expect(parseDate("Date : 05/11/2026")).toBe("2026-11-05");
    expect(parseDate("on 5-11-26")).toBe("2026-11-05");
    expect(parseDate("Nov 3, 2026")).toBe("2026-11-03");
    expect(parseDate("31/02/2026")).toBeNull();
    expect(gstinValid("32AABCS1234F1Z0")).toBe(true);
    expect(gstinValid("32AABCS1234F1Z1")).toBe(false);
    // OCR read B for 8: the fixed GSTIN shape repairs it.
    expect(findGstins("GSTlN 29ABCDE9B76P1ZF")).toEqual(["29ABCDE9876P1ZF"]);
  });

  it("solves qty x rate = amount from a row's numbers", () => {
    expect(solveRow([6111, 24, 45, 1080].map((v, i) => ({ v, i })))).toMatchObject({ qty: 24, rate: 4500, amount: 108_000 });
    // 20 x 520 plus 12% GST.
    expect(solveRow([899, 20, 520, 0, 12, 11648].map((v, i) => ({ v, i })))).toMatchObject({ qty: 20, rate: 52_000 });
  });
});

describe("bill parser on GST invoice fixtures", () => {
  it("reads a ruled table where OCR turned column lines into | { } ] and the discount is in rupees", () => {
    const bill = parseFixture("ocr-ruled-table.txt");
    expect(bill.layout).toBe("header");
    expect(bill.items.map((i) => [i.description, i.hsn, i.qty, i.rate, i.discountPct, i.taxPct, i.amount])).toEqual([
      ["Baby romper set", "6111", 2, 45_000, 0, 5, 94_500],
      ["Muslin swaddle", "6302", 3, 30_000, 0, 5, 94_500],
      // "100.00" off a 1,200.00 line is a rupee discount: 8.33%.
      ["Kids frock (cotton)", "6204", 1, 120_000, 8.33, 5, 115_500],
      ["Feeding bottle", "3924", 4, 15_000, 0, 18, 70_800],
    ]);
    expect(bill.checks).toEqual({ rowsChecked: 4, rowsOk: 4, sumMatches: true });
    expect(bill.total).toBe(375_300);
  });

  it("parses a Tally tax invoice by its header row", () => {
    const bill = parseFixture("tally-tax-invoice.txt");
    expect(bill.layout).toBe("header");
    expect(bill.supplier).toMatchObject({ name: "SRI GANESH BABY TRADERS", gstin: "32AABCS1234F1Z0", gstinValid: true, phone: "9847012345" });
    expect(bill.supplier.email).toBe("sales@sriganeshbaby.in");
    expect(bill.supplier.address).toContain("Market Road");
    expect(bill.billNumber).toBe("GBT/1045/26-27");
    expect(bill.billDate).toBe("2026-11-12");
    expect(bill.items).toHaveLength(3);
    expect(bill.items[0]).toMatchObject({ description: "Cotton Jabla Set 0-3M (Pack of 3)", hsn: "61112000", qty: 12, unit: "PCS", rate: 15_000, amount: 180_000, rowCheck: true });
    expect(bill.items[1]).toMatchObject({ qty: 6, rate: 24_000, discountPct: 5, amount: 136_800, rowCheck: true });
    // The wrapped second line joins the item above.
    expect(bill.items[2].description).toBe("Muslin Swaddle 100x100cm Organic cotton, assorted prints");
    expect(bill.tax).toBe(25_090);
    expect(bill.total).toBe(526_900);
    expect(bill.checks).toEqual({ rowsChecked: 3, rowsOk: 3, sumMatches: true });
    expect(bill.confidence).toBeGreaterThanOrEqual(90);
  });

  it("parses a Busy bill with MRP, discount and tax-inclusive amounts", () => {
    const bill = parseFixture("busy-gst-mrp.txt");
    expect(bill.supplier).toMatchObject({ name: "MOTHERCARE DISTRIBUTORS", gstin: "33AAFFM5678K1ZV", gstinValid: true, phone: "04424345678" });
    expect(bill.billNumber).toBe("MD-2026-0789");
    expect(bill.billDate).toBe("2026-11-05");
    expect(bill.items.map((i) => [i.description, i.hsn, i.mrp, i.qty, i.rate, i.discountPct, i.taxPct, i.amount])).toEqual([
      ["Baby Diaper Pants M (42 pcs)", "9619", 89_900, 20, 52_000, 0, 12, 1_164_800],
      ["Baby Wipes 72s", "3401", 19_900, 48, 10_500, 0, 18, 594_720],
      ["Feeding Bottle 250ml", "3924", 34_900, 12, 19_000, 10, 18, 242_136],
    ]);
    expect(bill.subtotal).toBe(1_749_200);
    expect(bill.tax).toBe(252_456);
    expect(bill.total).toBe(2_001_600);
    expect(bill.checks.sumMatches).toBe(true);
  });

  it("falls back to arithmetic on noisy OCR text without a header row", () => {
    const bill = parseBill(groupLines(wordsFromText(fixture("ocr-noisy-no-header.txt"), 80)), { ocrConfidence: 80 });
    expect(bill.layout).toBe("arithmetic");
    expect(bill.supplier.gstin).toBe("29ABCDE9876P1ZF");
    expect(bill.supplier.gstinValid).toBe(true);
    expect(bill.billNumber).toBe("4521");
    expect(bill.billDate).toBe("2026-11-12");
    expect(bill.items.map((i) => [i.description, i.hsn, i.qty, i.rate, i.amount])).toEqual([
      ["Baby Socks Pack of 3", "6111", 24, 4_500, 108_000],
      ["Mittens Cotton", "6111", 12, 3_850, 46_200],
      ["Baby Cap Woolen", "6505", 10, 6_500, 65_000],
    ]);
    expect(bill.total).toBe(219_200);
    expect(bill.checks.sumMatches).toBe(true);
    // Arithmetic-only rows are flagged for review.
    expect(bill.items[0].confidence.qty).toBeLessThan(75);
  });
});

describe("tight tables on photographed bills", () => {
  it("keeps two stacked rows apart on a sloped photo", () => {
    // Rows 18 apart with 20-high words, sloping 3 units per word: the growing line span used to swallow row 2.
    const row = (texts: string[], top: number): Word[] =>
      texts.map((text, k) => ({ text, x0: k * 60, x1: k * 60 + 40, y0: top + 3 * k, y1: top + 3 * k + 20, conf: 90, page: 1 }));
    const a = ["1", "Tee", "6204", "2", "M", "400.00", "0.00", "840.00"];
    const b = ["2", "Kurti", "6109", "1", "L", "750.00", "0.00", "787.50"];
    const lines = groupLines([...row(a, 0), ...row(b, 18)]);
    expect(lines.map((l) => l.text)).toEqual([a.join(" "), b.join(" ")]);
  });

  it("reads a header with OCR junk on its labels and keeps every row", () => {
    const bill = parseFixture("ocr-junk-header-tight-table.txt");
    expect(bill.layout).toBe("header");
    expect(bill.items.map((i) => [i.description, i.hsn, i.qty, i.rate, i.taxPct, i.amount, i.rowCheck])).toEqual([
      ["Women's T-Shirt", "6204", 2, 40_000, 5, 84_000, true],
      ["Kurti Cotton", "6109", 1, 75_000, 5, 78_750, true],
      ["Kids Shorts", null, 3, 20_000, 5, 63_000, true],
    ]);
    expect(bill.total).toBe(225_750);
    expect(bill.checks.sumMatches).toBe(true);
  });

  it("does not take a clipped HSN code as the qty when a smaller qty solves the row", () => {
    const bill = parseBill(groupLines(wordsFromText("3   Kids Shorts   209   3   6Y   200.00   0.00   630.00")));
    expect(bill.layout).toBe("arithmetic");
    expect(bill.items.map((i) => [i.description, i.qty, i.rate, i.amount])).toEqual([["Kids Shorts", 3, 20_000, 63_000]]);
  });
});
