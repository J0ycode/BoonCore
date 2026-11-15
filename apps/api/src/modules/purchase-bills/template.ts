import { type Column, type Field, parseMoney, parseNumber, type SupplierTemplate } from "./parse.js";

/** A dealer's item name normalised for the learnt item → variant map. Sizes stay in: they pick the variant. */
export const itemKey = (description: string) =>
  description
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 120);

/** What the owner confirmed for one line, in the units the parser produces. */
export type VerifiedLine = {
  description: string;
  hsn: string | null;
  qty: number;
  unitCost: number | null;
  mrp: number | null;
  discountPct: number | null;
  taxPct: number | null;
  amount: number | null;
};

const FIELD_TESTS: [Field, (cell: string, v: VerifiedLine) => boolean][] = [
  ["qty", (c, v) => parseNumber(c.split(/\s+/)[0]) === v.qty],
  ["rate", (c, v) => v.unitCost !== null && parseMoney(c) === v.unitCost],
  ["mrp", (c, v) => v.mrp !== null && parseMoney(c) === v.mrp],
  ["amount", (c, v) => v.amount !== null && parseMoney(c) === v.amount],
  ["taxPct", (c, v) => v.taxPct !== null && parseNumber(c) === v.taxPct],
  ["discount", (c, v) => v.discountPct !== null && v.discountPct > 0 && parseNumber(c) === v.discountPct],
  ["hsn", (c, v) => v.hsn !== null && c.replace(/\s/g, "") === v.hsn],
  [
    "description",
    (c, v) => /[a-z]{3}/i.test(c) && v.description.toLowerCase().replace(/\s+/g, " ").includes(c.toLowerCase().replace(/\s+/g, " ").slice(0, 20)),
  ],
];

/**
 * Learns the dealer's layout from a verified bill: for each extracted column, the field its cells agreed with on most
 * rows (at least half) wins; otherwise the header-keyword guess stays. Spans are stored relative to the text extent of
 * the page (`bounds`) so the next scan (different zoom or resolution) still lines up. Null when there is nothing to learn.
 */
export function learnTemplate(
  columns: Column[],
  pairs: { cells: string[]; verified: VerifiedLine }[],
  { left, width }: { left: number; width: number },
): SupplierTemplate | null {
  if (columns.length < 3 || pairs.length === 0) return null;
  const learnt = columns.map((col, k) => {
    let best: { field: Field; hits: number } = { field: col.field, hits: 0 };
    for (const [field, test] of FIELD_TESTS) {
      const hits = pairs.filter((p) => p.cells[k] && test(p.cells[k], p.verified)).length;
      if (hits > best.hits) best = { field, hits };
    }
    const field = best.hits * 2 >= pairs.length ? best.field : col.field;
    return { label: col.label, field, rx0: (col.x0 - left) / width, rx1: (col.x1 - left) / width };
  });
  return { version: 1, columns: learnt };
}

/** The JSON column, checked back into its shape. */
export function templateOf(json: unknown): SupplierTemplate | null {
  if (!json || typeof json !== "object") return null;
  const t = json as SupplierTemplate;
  return t.version === 1 && Array.isArray(t.columns) ? t : null;
}
