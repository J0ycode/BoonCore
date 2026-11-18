import type { Cell, Line } from "./words.js";

/**
 * Turns the lines of a dealer's bill (Indian GST invoice layouts: Tally, Busy, Marg, hand-made Excel) into a draft:
 * header fields and line items. Pure functions, no I/O. Amounts are paise.
 */

export type Field =
  | "serial"
  | "description"
  | "hsn"
  | "qty"
  | "unit"
  | "rate"
  | "mrp"
  | "discount"
  | "taxPct"
  | "taxable"
  | "amount"
  | "other";

/** A table column: its header label, horizontal span and what it holds. */
export type Column = { label: string; x0: number; x1: number; field: Field };

/** A supplier's learnt layout: their header labels mapped to fields, with spans relative to the header width. */
export type SupplierTemplate = { version: 1; columns: { label: string; field: Field; rx0: number; rx1: number }[] };

export type ParsedItem = {
  description: string;
  hsn: string | null;
  qty: number | null;
  unit: string | null;
  rate: number | null;
  mrp: number | null;
  discountPct: number | null;
  taxPct: number | null;
  amount: number | null;
  /** 0-100 per filled cell; below LOW_CONFIDENCE is highlighted for review. */
  confidence: Partial<Record<"description" | "hsn" | "qty" | "rate" | "mrp" | "discountPct" | "taxPct" | "amount", number>>;
  /** qty x rate (after discount, before or after tax) agrees with the amount. Null when there is nothing to compare. */
  rowCheck: boolean | null;
  /** Raw cell text by column index, for learning the supplier's template on verify. */
  cells: string[];
};

export type ParsedBill = {
  supplier: { name: string | null; gstin: string | null; gstinValid: boolean; phone: string | null; email: string | null; address: string | null };
  billNumber: string | null;
  billDate: string | null;
  subtotal: number | null;
  tax: number | null;
  total: number | null;
  items: ParsedItem[];
  columns: Column[];
  /** Text extent the columns are measured against (for learning the dealer's template). */
  bounds: { left: number; width: number };
  /** How the table was found: from header keywords, the supplier's template, or arithmetic only. */
  layout: "header" | "template" | "arithmetic" | "none";
  checks: { rowsChecked: number; rowsOk: number; sumMatches: boolean | null };
  /** 0-100 overall: OCR confidence weighted by how well the numbers add up. */
  confidence: number;
};

export const LOW_CONFIDENCE = 70;

// ---------------------------------------------------------------- Numbers, dates, GSTIN

/** OCR look-alikes inside a number: O/o→0, l/I/|→1, S→5, B→8. */
const fixDigits = (s: string) => s.replace(/[Oo]/g, "0").replace(/[lI|]/g, "1").replace(/S/g, "5").replace(/B/g, "8");

/** "1,23,456.78", "₹ 1299", "1299.5O" → paise. Null when it is not an amount. */
export function parseMoney(text: string): number | null {
  const t = fixDigits(text.replace(/[₹\s]|Rs\.?|INR|\/-$/gi, "")).replace(/,/g, "");
  if (!/^-?\d+(\.\d{1,3})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

/** Plain number (quantities, percents): "12", "12.000", "5%", "12 PCS" → 12. */
export function parseNumber(text: string): number | null {
  const t = fixDigits(text.replace(/%|\s*(pcs|pc|nos|no|pkt|pkts|box|set|sets|pair|prs|dzn|doz|units?|ea)\.?$/i, "").trim()).replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

function isoDate(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return dt.toISOString().slice(0, 10);
}

function withMonth(name: string, to: (month: number) => string | null): string | null {
  const month = MONTHS[name.slice(0, 4).toLowerCase()] ?? MONTHS[name.slice(0, 3).toLowerCase()];
  return month ? to(month) : null;
}

const DATE_RES: { re: RegExp; to: (m: RegExpMatchArray) => string | null }[] = [
  // 2026-11-12
  { re: /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/, to: (m) => isoDate(+m[1], +m[2], +m[3]) },
  // 12/11/2026, 12-11-26, 12.11.2026 (Indian day-first)
  { re: /\b(\d{1,2})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?(\d{2,4})\b/, to: (m) => isoDate(+m[3], +m[2], +m[1]) },
  // 12 Nov 2026, 12-Nov-26, 12th November, 2026
  { re: /\b(\d{1,2})(?:st|nd|rd|th)?[\s\-/.]*([A-Za-z]{3,9})[\s\-/.,']*(\d{2,4})\b/, to: (m) => withMonth(m[2], (mo) => isoDate(+m[3], mo, +m[1])) },
  // Nov 12, 2026
  { re: /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/, to: (m) => withMonth(m[1], (mo) => isoDate(+m[3], mo, +m[2])) },
];

/** First date in the text as YYYY-MM-DD. */
export function parseDate(text: string): string | null {
  let best: { at: number; iso: string } | null = null;
  for (const { re, to } of DATE_RES) {
    const m = text.match(re);
    const iso = m ? to(m) : null;
    if (m && iso && (!best || (m.index ?? 0) < best.at)) best = { at: m.index ?? 0, iso };
  }
  return best?.iso ?? null;
}

const GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** GSTIN check digit (mod-36 Luhn variant used by GSTN). */
export function gstinValid(g: string): boolean {
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = GSTIN_CHARS.indexOf(g[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36] === g[14];
}

/** Repairs OCR look-alikes using the GSTIN's fixed shape: digits at 0-1 and 7-10, letters at 2-6 and 11, Z at 13. */
function repairGstin(raw: string): string {
  const toDigit: Record<string, string> = { O: "0", D: "0", Q: "0", I: "1", L: "1", Z: "2", S: "5", B: "8", G: "6", T: "7" };
  const toLetter: Record<string, string> = { "0": "O", "1": "I", "2": "Z", "5": "S", "8": "B", "6": "G", "7": "T" };
  return [...raw.toUpperCase()]
    .map((c, i) => {
      if (i <= 1 || (i >= 7 && i <= 10)) return toDigit[c] ?? c;
      if ((i >= 2 && i <= 6) || i === 11) return toLetter[c] ?? c;
      if (i === 13) return "Z";
      return c;
    })
    .join("");
}

/** Every GSTIN-shaped token in the line, repaired. */
export function findGstins(text: string): string[] {
  const out: string[] = [];
  for (const m of text.toUpperCase().matchAll(/\b[0-9OIL]{2}[A-Z0-9]{5}[0-9OIDLSBZ]{4}[A-Z0-9][A-Z0-9][Z27][A-Z0-9]\b/g)) {
    const g = repairGstin(m[0]);
    if (/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) out.push(g);
  }
  return out;
}

const PHONE_RE = /(?:\+?91[\s-]?)?(?<![\d])[6-9]\d{4}[\s-]?\d{5}(?![\d])|(?<![\d])0\d{2,4}[\s-]\d{6,8}(?![\d])/;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

// ---------------------------------------------------------------- Header fields

const BUYER_RE = /\b(buyer|bill(ed)?\s*to|ship(ped)?\s*to|consignee|customer|party|sold\s*to|recipient|m\/s\.?\s*boon)/i;
const LABEL_RE = /\b(tax\s*invoice|invoice|gstin|gst\s*no|phone|ph|mob(ile)?|tel|e-?mail|state|code|pan|cin|fssai|original|duplicate|triplicate|copy|bill\s*of\s*supply|cash\s*memo|estimate|page)\b/i;
const COMPANY_RE = /\b(traders?|enterprises?|agenc(y|ies)|distributors?|pvt|private|ltd|limited|llp|&\s*co|company|stores?|marketing|impex|industries|corporation|wholesale|garments|textiles|hosiery|exports?|sales|brothers|sons|mart|collections?)\b/i;

const BILL_NO_RE =
  /\b(?:invoice|inv|bill|voucher|vch|memo)\.?\s*(?:no|number|num|#)\.?\s*[:\-.]?\s*([A-Z0-9][A-Z0-9/\-_.]{0,29})/i;
const BILL_NO_LABEL_RE = /\b(?:invoice|inv|bill|voucher|vch)\.?\s*(?:no|number|num|#)\.?\s*[:\-.]?\s*$/i;
const DATE_LABEL_RE = /\b(?:invoice|inv|bill|dated?|vch)\.?\s*(?:date|dt)?\.?\s*[:\-]?/i;

const TOTAL_RE = /\b(grand\s*total|net\s*(amount|payable|total|amt)|total\s*(amount|amt|value|payable)|invoice\s*(total|value|amount)|amount\s*payable|bill\s*amount)\b/i;
const SUBTOTAL_RE = /\b(sub\s*-?\s*total|taxable\s*(value|amount|amt)|total\s*taxable|gross\s*(amount|total|value))\b/i;
const TAX_LINE_RE = /\b(cgst|sgst|igst|utgst|total\s*tax|tax\s*amount|gst\s*amount)\b/i;
/** Where the items table ends. */
const END_OF_ITEMS_RE =
  /^\W*(sub\s*-?\s*total|total|grand\s*total|taxable|cgst|sgst|igst|round(ed)?\s*off|net\s*(amount|payable)|amount\s*(in\s*words|chargeable)|rupees|e\.?\s*&\s*o\.?\s*e|less\s*:|add\s*:|bank|declaration|terms)/i;

/** Rightmost amount on the line. */
function lastMoney(line: Line): number | null {
  for (let i = line.cells.length - 1; i >= 0; i--) {
    const parts = line.cells[i].text.split(/\s+/);
    for (let j = parts.length - 1; j >= 0; j--) {
      if (/%$/.test(parts[j])) continue;
      const v = parseMoney(parts[j]);
      if (v !== null) return v;
    }
  }
  return null;
}

function headerFields(lines: Line[], tableStart: number) {
  const head = lines.slice(0, tableStart > 0 ? tableStart : Math.min(lines.length, 25));
  const all = lines.map((l) => l.text).join("\n");

  // The dealer's GSTIN is the first one not under a buyer/consignee heading.
  let gstin: string | null = null;
  for (let i = 0; i < lines.length && !gstin; i++) {
    const found = findGstins(lines[i].text);
    if (!found.length) continue;
    const context = lines.slice(Math.max(0, i - 3), i + 1).map((l) => l.text).join(" ");
    if (!BUYER_RE.test(context)) gstin = found[0];
  }
  if (!gstin) gstin = findGstins(all)[0] ?? null;

  // Dealer name: the biggest text near the top (OCR geometry), preferring business-name words; skips labels.
  const top = head.slice(0, 10).filter((l) => /[A-Za-z]{3}/.test(l.text) && !BUYER_RE.test(l.text));
  const score = (l: Line) => {
    const h = l.y1 - l.y0;
    const letters = (l.text.match(/[A-Za-z]/g) ?? []).length / Math.max(1, l.text.length);
    return h * (COMPANY_RE.test(l.text) ? 1.6 : 1) * (LABEL_RE.test(l.text) ? 0.3 : 1) * letters;
  };
  const nameLine = top.reduce<Line | null>((best, l) => (!best || score(l) > score(best) ? l : best), null);
  const name = nameLine ? nameLine.text.replace(/^(m\/s\.?|from\s*:)\s*/i, "").replace(/\s+/g, " ").trim().slice(0, 160) : null;

  // Address: up to three lines under the name that are not labels, phone or GSTIN lines.
  let address: string | null = null;
  if (nameLine) {
    const at = lines.indexOf(nameLine);
    const parts: string[] = [];
    for (const l of lines.slice(at + 1, at + 5)) {
      if (LABEL_RE.test(l.text) || BUYER_RE.test(l.text) || findGstins(l.text).length || PHONE_RE.test(l.text) || EMAIL_RE.test(l.text)) break;
      parts.push(l.text.trim());
    }
    address = parts.length ? parts.join(", ").slice(0, 300) : null;
  }

  const headText = head.map((l) => l.text).join("\n");
  const sellerText = headText.split(/\n/).filter((t) => !BUYER_RE.test(t)).join("\n");
  const phone = (sellerText.match(PHONE_RE)?.[0] ?? null)?.replace(/[\s-]/g, "").replace(/^\+?91(?=\d{10}$)/, "") ?? null;
  const email = sellerText.match(EMAIL_RE)?.[0]?.toLowerCase() ?? null;

  // Bill number: "Invoice No: X" on one line, or the label with the value in the next cell / the line below.
  let billNumber: string | null = null;
  for (let i = 0; i < head.length && !billNumber; i++) {
    const l = head[i];
    for (let c = 0; c < l.cells.length && !billNumber; c++) {
      const cell = l.cells[c].text;
      const m = cell.match(BILL_NO_RE);
      if (m && !/^(date|dt|dated)$/i.test(m[1])) billNumber = m[1];
      else if (BILL_NO_LABEL_RE.test(cell)) {
        // The value sits in the next cell, unless that is another label ("Dated"); then it is on the line below.
        const right = l.cells[c + 1]?.text.replace(/^[:\-]\s*/, "");
        const next = right && !/^(date|dated|dt)\b/i.test(right) ? right : below(head, i, l.cells[c])?.text;
        if (next && /^[A-Z0-9][A-Z0-9/\-_.]{0,29}$/i.test(next.split(/\s+/)[0])) billNumber = next.split(/\s+/)[0];
      }
    }
  }
  // OCR may split "Bill No : X" into separate cells; the whole line still reads as one.
  for (const l of head) {
    if (billNumber) break;
    const m = l.text.match(BILL_NO_RE);
    if (m && !/^(date|dt|dated)$/i.test(m[1])) billNumber = m[1];
  }
  billNumber = billNumber?.replace(/[.:,]+$/, "").toUpperCase() ?? null;

  // Bill date: a date next to a date label first, else the first date in the header.
  let billDate: string | null = null;
  for (let i = 0; i < head.length && !billDate; i++) {
    const l = head[i];
    for (let c = 0; c < l.cells.length && !billDate; c++) {
      if (!/\b(date|dt|dated)\b/i.test(l.cells[c].text) || !DATE_LABEL_RE.test(l.cells[c].text)) continue;
      billDate = parseDate(l.cells[c].text) ?? parseDate(l.cells[c + 1]?.text ?? "") ?? parseDate(below(head, i, l.cells[c])?.text ?? "");
    }
  }
  billDate ??= parseDate(headText);

  return { gstin, name, address, phone, email, billNumber, billDate };
}

/** The cell directly under `cell` on the next line, if any. */
function below(lines: Line[], i: number, cell: Cell): Cell | undefined {
  return lines[i + 1]?.cells.find((c) => c.x1 > cell.x0 && c.x0 < cell.x1 + (cell.x1 - cell.x0));
}

function totals(lines: Line[], from: number) {
  let total: number | null = null;
  let subtotal: number | null = null;
  let taxSum = 0;
  let taxSeen = false;
  let totalTax: number | null = null;
  for (const l of lines.slice(Math.max(0, from))) {
    const v = lastMoney(l);
    if (v === null) continue;
    if (TOTAL_RE.test(l.text)) total = v;
    else if (SUBTOTAL_RE.test(l.text)) subtotal ??= v;
    else if (/\btotal\s*tax|tax\s*amount|gst\s*amount\b/i.test(l.text)) totalTax = v;
    else if (TAX_LINE_RE.test(l.text)) {
      taxSum += v;
      taxSeen = true;
    }
  }
  // A plain "Total" line counts only when nothing more specific was found.
  if (total === null) {
    for (const l of lines.slice(Math.max(0, from)).reverse()) {
      if (/^\W*total\b/i.test(l.text) && lastMoney(l) !== null) {
        total = lastMoney(l);
        break;
      }
    }
  }
  return { total, subtotal, tax: totalTax ?? (taxSeen ? taxSum : null) };
}

// ---------------------------------------------------------------- Items table

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();

/** Header label → field. Longest phrases first so "taxable value" wins over "value". */
const HEADER_WORDS: [RegExp, Field][] = [
  [/^(s ?l|s ?no|sr|sr no|sl no|s n|no|#|sno)$/, "serial"],
  [/(description|particular|item|product|goods|name of|commodity|article)/, "description"],
  [/^(hsn|sac|hsn sac|hsn code|hsn sac code)$|\bhsn\b/, "hsn"],
  [/(^|\b)(qty|quantity|qnty|qty pcs|pcs|nos|billed qty)\b/, "qty"],
  [/^(unit|uom|per|units)$/, "unit"],
  [/\bm ?r ?p\b/, "mrp"],
  [/(^|\b)(disc|discount|dis|disc %|cd)\b/, "discount"],
  [/(taxable|taxable value|taxable amt|taxable amount|net value)/, "taxable"],
  // "Unit Price (₹)" often comes out of OCR as "Unit Price (%)": a price word outranks a stray percent sign.
  [/\b(unit price|price)\b/, "rate"],
  [/(gst ?%|gst rate|tax ?%|igst ?%|rate of tax|^gst$|^tax$|gst %|%)/, "taxPct"],
  [/(rate|price|unit price|cost|rate unit)/, "rate"],
  [/(amount|amt|total|value|net amt)/, "amount"],
];

export function fieldOfLabel(label: string, template?: SupplierTemplate | null): Field | null {
  const n = norm(label);
  if (!n) return null;
  const learnt = template?.columns.find((c) => norm(c.label) === n);
  if (learnt) return learnt.field;
  for (const [re, field] of HEADER_WORDS) if (re.test(n)) return field;
  // OCR misreads of short labels ("oty" for Qty, "GSTS" for GST%): one edit away, two for long labels.
  if (/^(date|dated|state|name|code|page)$/.test(n)) return null;
  for (const [word, field] of FUZZY_LABELS) {
    if (Math.abs(word.length - n.length) <= 2 && editDistance(word, n) <= (word.length >= 8 ? 2 : 1)) return field;
  }
  return null;
}

const FUZZY_LABELS: [string, Field][] = [
  ["qty", "qty"],
  ["quantity", "qty"],
  ["rate", "rate"],
  ["mrp", "mrp"],
  ["hsn", "hsn"],
  ["hsn code", "hsn"],
  ["amount", "amount"],
  ["disc", "discount"],
  ["gst%", "taxPct"],
  ["gst", "taxPct"],
  ["description", "description"],
  ["particulars", "description"],
  ["item name", "description"],
  ["taxable value", "taxable"],
];

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length];
}

/**
 * OCR glues neighbouring labels when the column rule between them is lost ("Discount (%)GST%"). A label that
 * ends in ")" or "%" directly followed by another label for a different field is split in two, the width shared
 * by character count.
 */
function splitGlued(cell: Cell): Cell[] {
  for (const m of cell.text.matchAll(/[)%](?=[A-Za-z])/g)) {
    const k = (m.index ?? 0) + 1;
    const [left, right] = [cell.text.slice(0, k), cell.text.slice(k)];
    const [lf, rf] = [fieldOfLabel(left), fieldOfLabel(right)];
    if (!lf || !rf || lf === rf) continue;
    const x = cell.x0 + ((cell.x1 - cell.x0) * k) / cell.text.length;
    return [
      { ...cell, text: left, x1: x },
      { ...cell, text: right, x0: x },
    ];
  }
  return [cell];
}

/** The header row: the line whose cells name at least three distinct columns, including an amount or qty. */
function findHeader(lines: Line[], template?: SupplierTemplate | null): { index: number; columns: Column[] } | null {
  for (let i = 0; i < lines.length; i++) {
    // Unknown labels stay as "other" columns: their cells must not spill into a neighbour, and verifying the bill
    // teaches the dealer's template what they hold ("Sale Rt" → rate).
    const cols: Column[] = lines[i].cells.flatMap(splitGlued).map((c) => ({ label: c.text, x0: c.x0, x1: c.x1, field: fieldOfLabel(c.text, template) ?? "other" }));
    const fields = new Set(cols.map((c) => c.field).filter((f) => f !== "other"));
    if (fields.size >= 3 && (fields.has("qty") || fields.has("amount")) && (fields.has("description") || fields.has("rate"))) {
      return { index: i, columns: cols };
    }
  }
  return null;
}

/** Left edge and width of all text on the pages; template spans are stored relative to these. */
export function contentBounds(lines: Line[]): { left: number; width: number } {
  const xs = lines.flatMap((l) => l.cells.flatMap((c) => [c.x0, c.x1]));
  if (!xs.length) return { left: 0, width: 1 };
  const left = Math.min(...xs);
  return { left, width: Math.max(...xs) - left || 1 };
}

/** The template's columns placed on this page's text extent (bills from one dealer share a layout but not a scale). */
function templateColumns(lines: Line[], template: SupplierTemplate): Column[] {
  const { left, width } = contentBounds(lines);
  return template.columns.map((c) => ({ label: c.label, field: c.field, x0: left + c.rx0 * width, x1: left + c.rx1 * width }));
}

/** Index of the column a cell belongs to: the biggest horizontal overlap, else the nearest span. */
function columnOf(cell: Cell, columns: Column[]): number {
  let best = -1;
  let bestOverlap = 0;
  columns.forEach((col, i) => {
    const o = Math.min(cell.x1, col.x1) - Math.max(cell.x0, col.x0);
    if (o > bestOverlap) {
      bestOverlap = o;
      best = i;
    }
  });
  if (best >= 0) return best;
  let bestDist = Infinity;
  columns.forEach((col, i) => {
    const d = cell.x1 < col.x0 ? col.x0 - cell.x1 : cell.x0 - col.x1;
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  return best;
}

const UNIT_RE = /^(pcs?|nos?|pkts?|box(es)?|sets?|pairs?|prs|dzn|doz|units?|ea|ctn|bdl|kg|gm|ltr)\.?$/i;
const TAX_RATES = [0, 0.25, 3, 5, 12, 18, 28, 40];

/** Whether qty x rate (less discount, optionally plus tax) is within 1.5% (or ₹1) of the amount. */
export function rowAddsUp(qty: number, rate: number, amount: number, discountPct = 0, taxPct = 0): boolean {
  const base = qty * rate * (1 - discountPct / 100);
  const close = (x: number) => Math.abs(x - amount) <= Math.max(100, amount * 0.015);
  return close(base) || close(base * (1 + taxPct / 100));
}

/**
 * Finds qty, rate and amount among a row's numbers by arithmetic alone: the amount is one of the last two numbers,
 * qty a whole number before it, and qty x rate (± discount / tax) must equal the amount.
 */
export function solveRow(nums: { v: number; i: number; code?: boolean }[]): { qty: number; rate: number; amount: number; used: number[] } | null {
  const found = solveRowSkipping(nums, -1);
  // A bare 3-8 digit qty is often a clipped HSN code ("209" of 6209 x 3.00 ≈ 630). Prefer a solution that does not
  // use that number at all (3 x 200 + 5% GST); without one it stays the qty (120 pcs x 10.00).
  if (found && nums[found.used[0]].code) return solveRowSkipping(nums, found.used[0]) ?? found;
  return found;
}

function solveRowSkipping(nums: { v: number; i: number }[], skip: number): { qty: number; rate: number; amount: number; used: number[] } | null {
  const n = nums.length;
  const taxes = [0, ...TAX_RATES];
  // Plain qty x rate first, so a discount or tax rate is only assumed when nothing simpler fits.
  for (const plain of [true, false]) {
    for (const ai of [n - 1, n - 2]) {
      const a = nums[ai];
      if (!a || ai < 1 || ai === skip) continue;
      const amount = Math.round(a.v * 100);
      for (let qi = 0; qi < ai; qi++) {
        const q = nums[qi].v;
        if (qi === skip || !Number.isInteger(q) || q <= 0 || q > 100_000) continue;
        for (let ri = 0; ri < ai; ri++) {
          if (ri === qi || ri === skip) continue;
          const rate = Math.round(nums[ri].v * 100);
          if (rate <= 0) continue;
          const discs = plain ? [0] : [0, ...nums.filter((x, k) => k !== qi && k !== ri && k !== ai && k !== skip && x.v > 0 && x.v < 60).map((x) => x.v)];
          const fits = plain ? rowAddsUp(q, rate, amount) : discs.some((d) => taxes.some((t) => rowAddsUp(q, rate, amount, d, t)));
          if (fits) return { qty: q, rate, amount, used: [qi, ri, ai] };
        }
      }
    }
  }
  return null;
}

function emptyItem(description: string): ParsedItem {
  return {
    description,
    hsn: null,
    qty: null,
    unit: null,
    rate: null,
    mrp: null,
    discountPct: null,
    taxPct: null,
    amount: null,
    confidence: {},
    rowCheck: null,
    cells: [],
  };
}

/** Number tokens in the row with their positions, skipping a leading serial number and HSN-like codes. */
function numbersIn(texts: string[]): { v: number; i: number; code: boolean }[] {
  const out: { v: number; i: number; code: boolean }[] = [];
  texts.forEach((t, i) => {
    if (i === 0 && texts.length > 3 && /^\d{1,3}[.)]?$/.test(t)) return;
    if (/^\d{6,8}$/.test(t)) return;
    const v = parseNumber(t);
    if (v !== null) out.push({ v, i, code: /^\d{3,8}$/.test(t) });
  });
  return out;
}

function itemFromColumns(line: Line, columns: Column[]): ParsedItem {
  const byCol: Cell[][] = columns.map(() => []);
  for (const cell of line.cells) {
    const k = columnOf(cell, columns);
    if (k >= 0) byCol[k].push(cell);
  }
  const text = (k: number) => byCol[k].map((c) => c.text).join(" ").trim();
  const conf = (k: number) => (byCol[k].length ? Math.min(...byCol[k].map((c) => c.conf)) : 0);
  const item = emptyItem("");
  item.cells = columns.map((_, k) => text(k));
  columns.forEach((col, k) => {
    const t = text(k);
    if (!t) return;
    const c = Math.round(conf(k));
    switch (col.field) {
      case "description":
        item.description = item.description ? `${item.description} ${t}` : t;
        item.confidence.description = c;
        break;
      case "hsn": {
        const h = t.replace(/\s/g, "").match(/^\d{4,8}$/)?.[0];
        if (h) [item.hsn, item.confidence.hsn] = [h, c];
        break;
      }
      case "qty": {
        const [num, unit] = [parseNumber(t.split(/\s+/)[0]), t.split(/\s+/)[1]];
        if (num !== null) [item.qty, item.confidence.qty] = [num, c];
        if (unit && UNIT_RE.test(unit)) item.unit = unit.toUpperCase().replace(/\.$/, "");
        break;
      }
      case "unit":
        if (UNIT_RE.test(t)) item.unit = t.toUpperCase().replace(/\.$/, "");
        break;
      case "rate":
        if (item.rate === null && parseMoney(t) !== null) [item.rate, item.confidence.rate] = [parseMoney(t), c];
        break;
      case "mrp":
        if (parseMoney(t) !== null) [item.mrp, item.confidence.mrp] = [parseMoney(t), c];
        break;
      case "discount":
        if (parseNumber(t) !== null) [item.discountPct, item.confidence.discountPct] = [parseNumber(t), c];
        break;
      case "taxPct": {
        const v = parseNumber(t);
        if (v !== null && v <= 40) [item.taxPct, item.confidence.taxPct] = [v, c];
        break;
      }
      case "taxable":
      case "amount":
        // The rightmost amount-like column wins (Amount after Taxable Value).
        if (parseMoney(t) !== null) [item.amount, item.confidence.amount] = [parseMoney(t), c];
        break;
      default:
        break;
    }
  });
  return item;
}

/** Fills or repairs qty/rate/amount from the row's own numbers when the mapped cells do not add up. */
/**
 * Many bills print the discount in rupees, not percent ("Discount 100.00" on a 1,200.00 line). When the percent
 * reading does not add up but the rupee reading does, the discount becomes the matching percent.
 */
function flatDiscountFits(item: ParsedItem): boolean {
  const { qty, rate, amount, discountPct } = item;
  if (qty === null || rate === null || amount === null || !discountPct) return false;
  const gross = qty * rate;
  const flat = Math.round(discountPct * 100);
  if (flat <= 0 || flat >= gross) return false;
  if (!rowAddsUp(1, gross - flat, amount, 0, item.taxPct ?? 0)) return false;
  item.discountPct = Math.round((flat / gross) * 10_000) / 100;
  return true;
}

function checkAndRepair(item: ParsedItem, rowTexts: string[]) {
  if (item.qty !== null && item.rate !== null && item.amount !== null) {
    item.rowCheck = rowAddsUp(item.qty, item.rate, item.amount, item.discountPct ?? 0, item.taxPct ?? 0) || flatDiscountFits(item);
    if (item.rowCheck) return;
  }
  const solved = solveRow(numbersIn(rowTexts));
  if (solved) {
    const changed = solved.qty !== item.qty || solved.rate !== item.rate || solved.amount !== item.amount;
    item.qty = solved.qty;
    item.rate = solved.rate;
    item.amount = solved.amount;
    item.rowCheck = true;
    // Values found by arithmetic rather than by column are right but worth a glance.
    if (changed) for (const k of ["qty", "rate", "amount"] as const) item.confidence[k] = Math.min(item.confidence[k] ?? 100, 75);
    return;
  }
  if (item.qty !== null && item.rate !== null && item.amount !== null) {
    item.rowCheck = false;
    for (const k of ["qty", "rate", "amount"] as const) item.confidence[k] = Math.min(item.confidence[k] ?? 100, 50);
  }
}

/** A row with no number in the qty, rate or amount columns: a wrapped description or a section heading. */
const isTextOnly = (item: ParsedItem) => item.qty === null && item.amount === null && item.rate === null;

function itemsFromTable(lines: Line[], start: number, columns: Column[]): { items: ParsedItem[]; end: number } {
  const items: ParsedItem[] = [];
  let end = lines.length;
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    if (END_OF_ITEMS_RE.test(line.text)) {
      end = i;
      break;
    }
    // A repeated header (multi-page bills) is skipped.
    if (line.cells.filter((c) => fieldOfLabel(c.text)).length >= 3 && !numbersIn(line.cells.map((c) => c.text)).length) continue;
    const item = itemFromColumns(line, columns);
    if (isTextOnly(item)) {
      const prev = items[items.length - 1];
      const extra = item.description || item.cells.join(" ").trim();
      if (prev && extra && /[A-Za-z]/.test(extra) && line.page === lines[i - 1]?.page) prev.description = `${prev.description} ${extra}`.trim();
      continue;
    }
    // A bare number under the amount column (an unlabelled subtotal) ends the table.
    if (item.qty === null && !line.cells.some((c) => /[A-Za-z]{3}/.test(c.text))) {
      end = i;
      break;
    }
    checkAndRepair(item, line.words.map((w) => w.text));
    // An MRP below the cost or over 5x it is almost always a misread digit ("8599" for "899").
    if (item.mrp !== null && item.rate !== null && (item.mrp < item.rate || item.mrp > 5 * item.rate)) {
      item.confidence.mrp = Math.min(item.confidence.mrp ?? 100, 40);
    }
    if (!item.description) item.description = line.cells.find((c) => /[A-Za-z]{3}/.test(c.text))?.text ?? "";
    items.push(item);
  }
  return { items, end };
}

/** No header and no template: rows are lines whose numbers add up (qty x rate = amount) after some text. */
function itemsByArithmetic(lines: Line[]): ParsedItem[] {
  const items: ParsedItem[] = [];
  for (const line of lines) {
    if (TOTAL_RE.test(line.text) || SUBTOTAL_RE.test(line.text) || TAX_LINE_RE.test(line.text)) continue;
    const tokens = line.words.map((w) => w.text);
    const nums = numbersIn(tokens);
    const solved = solveRow(nums);
    if (!solved) continue;
    // The description is the text before the first number the arithmetic used (an HSN code may sit in between).
    const firstUsed = Math.min(...solved.used.map((k) => nums[k].i));
    const start = /^\d{1,3}[.)]?$/.test(tokens[0] ?? "") ? 1 : 0;
    const descTokens = tokens.slice(start, firstUsed);
    // A clipped 3-digit code ("209" of 6209) is still a code, not part of the name, but too short to keep as HSN.
    const hsnAt = descTokens.findLastIndex((t) => /^\d{3,8}$/.test(t));
    const code = hsnAt >= 0 && hsnAt >= descTokens.length - 2 ? descTokens[hsnAt] : null;
    const hsn = code && code.length >= 4 ? code : null;
    const desc = (code ? descTokens.slice(0, hsnAt) : descTokens).join(" ");
    if (!/[A-Za-z]{3}/.test(desc)) continue;
    const item = emptyItem(desc);
    item.hsn = hsn;
    item.qty = solved.qty;
    item.rate = solved.rate;
    item.amount = solved.amount;
    item.rowCheck = true;
    const conf = Math.round(Math.min(...line.words.map((w) => w.conf)));
    item.confidence = { description: Math.min(conf, 70), qty: Math.min(conf, 70), rate: Math.min(conf, 70), amount: Math.min(conf, 70) };
    const pct = tokens.find((t) => /^\d{1,2}(\.\d+)?%$/.test(t));
    if (pct) item.taxPct = parseNumber(pct);
    items.push(item);
  }
  return items;
}

// ---------------------------------------------------------------- Whole bill

export function parseBill(lines: Line[], opts: { template?: SupplierTemplate | null; ocrConfidence?: number } = {}): ParsedBill {
  const template = opts.template ?? null;
  const header = findHeader(lines, template);
  let columns: Column[] = [];
  let layout: ParsedBill["layout"] = "none";
  let items: ParsedItem[] = [];
  let tableEnd = lines.length;
  let tableStart = -1;

  if (header) {
    layout = "header";
    tableStart = header.index;
    columns = header.columns;
    ({ items, end: tableEnd } = itemsFromTable(lines, header.index + 1, columns));
  } else if (template && template.columns.length >= 3) {
    // The dealer's learnt layout: rows start at the first line that adds up.
    columns = templateColumns(lines, template);
    const first = lines.findIndex((l) => solveRow(numbersIn(l.words.map((w) => w.text))) !== null);
    if (first >= 0) {
      layout = "template";
      tableStart = first;
      ({ items, end: tableEnd } = itemsFromTable(lines, first, columns));
    }
  }
  if (!items.length) {
    const arith = itemsByArithmetic(lines);
    if (arith.length) {
      layout = "arithmetic";
      items = arith;
      columns = [];
    }
  }

  const head = headerFields(lines, tableStart);
  const sums = totals(lines, tableStart >= 0 ? tableEnd : 0);

  const amounts = items.map((i) => i.amount).filter((a): a is number => a !== null);
  const sum = amounts.reduce((a, b) => a + b, 0);
  const near = (x: number | null) => x !== null && Math.abs(x - sum) <= Math.max(200, x * 0.01);
  const sumMatches = amounts.length ? near(sums.subtotal) || near(sums.total) || (sums.tax !== null && near(sums.total === null ? null : sums.total - sums.tax)) : null;

  const rowsChecked = items.filter((i) => i.rowCheck !== null).length;
  const rowsOk = items.filter((i) => i.rowCheck).length;
  const ocr = opts.ocrConfidence ?? 100;
  const arithmetic = rowsChecked ? rowsOk / rowsChecked : 0.5;
  const confidence = Math.round(ocr * (0.6 + 0.3 * arithmetic + (sumMatches ? 0.1 : 0)));

  return {
    supplier: {
      name: head.name,
      gstin: head.gstin,
      gstinValid: head.gstin ? gstinValid(head.gstin) : false,
      phone: head.phone,
      email: head.email,
      address: head.address,
    },
    billNumber: head.billNumber,
    billDate: head.billDate,
    subtotal: sums.subtotal,
    tax: sums.tax,
    total: sums.total,
    items,
    columns,
    bounds: contentBounds(lines),
    layout,
    checks: { rowsChecked, rowsOk, sumMatches },
    confidence: Math.max(0, Math.min(100, confidence)),
  };
}
