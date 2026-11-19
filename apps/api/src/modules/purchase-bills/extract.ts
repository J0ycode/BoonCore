import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { filesOf, readBillFile } from "./files.js";
import { autoPick, matchItem, matchSupplier, SUPPLIER_AUTO_SCORE } from "./match.js";
import { ocrEngine, ocrImage, rasterisePdf } from "./ocr.js";
import { type ParsedBill, parseBill } from "./parse.js";
import { pdfWords } from "./pdf.js";
import { templateOf } from "./template.js";
import { deskewWords, groupLines, linesToText, type Word } from "./words.js";

/** One bill at a time, each bounded, so OCR never starves the API on the 4-vCPU server. */
const JOB_TIMEOUT_MS = 4 * 60_000;
let chain: Promise<unknown> = Promise.resolve();
let pending = 0;

/** BILL_OCR=off skips OCR of photos and scans (PDF text layers are still read); the draft is then filled by hand. */
const ocrEnabled = () => process.env.BILL_OCR !== "off";

/** Queues extraction of a bill; returns at once. */
export function enqueueExtraction(billId: number) {
  pending++;
  chain = chain
    .then(() => withTimeout(extractBill(billId), JOB_TIMEOUT_MS))
    .catch(async (err: unknown) => {
      console.error(`purchase bill ${billId} extraction failed`, err);
      await prisma.purchaseBill
        .updateMany({
          where: { id: billId, extractStatus: { in: ["PENDING", "RUNNING"] } },
          data: { extractStatus: "FAILED", extractError: err instanceof TimeoutError ? "Reading the bill took too long" : "The bill could not be read" },
        })
        .catch(() => undefined);
    })
    .finally(() => pending--);
}

/** Resolves when the queue is empty (tests, graceful shutdown). */
export async function extractionIdle() {
  while (pending > 0) await chain;
}

/** Re-queues bills whose extraction was cut off by a restart. */
export async function resumeExtractions() {
  const stuck = await prisma.purchaseBill.findMany({
    where: { status: "DRAFT", extractStatus: { in: ["PENDING", "RUNNING"] } },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  for (const b of stuck) enqueueExtraction(b.id);
}

class TimeoutError extends Error {}
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError("timeout")), ms);
      timer.unref();
    }),
  ]);
}

/** Reads every page into word boxes: PDF text layer when present, else OCR. Notes say what could not be read. */
async function readWords(files: ReturnType<typeof filesOf>): Promise<{ words: Word[]; source: string[]; notes: string[] }> {
  const words: Word[] = [];
  const source: string[] = [];
  const notes: string[] = [];
  let page = 1;
  const ocrPage = async (img: Buffer) => {
    const { words: straight } = deskewWords(await ocrImage(img, page));
    words.push(...straight);
    page++;
  };
  for (const f of files) {
    const buf = await readBillFile(f.key);
    if (f.mime === "application/pdf") {
      const text = await pdfWords(buf, page);
      if (text) {
        words.push(...text.words);
        page += text.pages;
        source.push("pdf-text");
        continue;
      }
      if (!ocrEnabled()) {
        notes.push("This PDF is a scan and reading scans is turned off on this server.");
        continue;
      }
      const pages = await rasterisePdf(buf);
      if (!pages) {
        notes.push("This PDF is a scan; reading scanned PDFs needs pdftoppm on the server. Fill the draft by hand.");
        continue;
      }
      for (const p of pages) await ocrPage(p);
      source.push(`ocr:${await ocrEngine()}`);
    } else {
      if (!ocrEnabled()) {
        notes.push("Reading photos is turned off on this server. Fill the draft by hand.");
        continue;
      }
      await ocrPage(buf);
      source.push(`ocr:${await ocrEngine()}`);
    }
  }
  return { words, source: [...new Set(source)], notes };
}

/** What the review screen starts from, stored on the bill. */
export type ExtractedJson = {
  parsed: Omit<ParsedBill, "items"> | null;
  /** Raw cells per draft line number, for learning the dealer's template on verify. */
  rows: Record<number, string[]>;
  supplierSuggestions: Awaited<ReturnType<typeof matchSupplier>>;
  itemSuggestions: Record<number, Awaited<ReturnType<typeof matchItem>>>;
  duplicateOf: { id: number; billNumber: string } | null;
  source: string[];
  notes: string[];
};

export async function extractBill(billId: number) {
  const claimed = await prisma.purchaseBill.updateMany({
    where: { id: billId, status: "DRAFT", extractStatus: { in: ["PENDING", "RUNNING"] } },
    data: { extractStatus: "RUNNING", extractError: null },
  });
  if (claimed.count === 0) return;
  const bill = await prisma.purchaseBill.findUniqueOrThrow({ where: { id: billId }, select: { files: true, supplierId: true } });

  const { words, source, notes } = await readWords(filesOf(bill.files));
  const lines = groupLines(words);
  const ocrConfidence = words.length ? words.reduce((a, w) => a + w.conf, 0) / words.length : 0;

  let parsed = lines.length ? parseBill(lines, { ocrConfidence }) : null;
  const supplierSuggestions = parsed ? await matchSupplier(parsed.supplier.gstin, parsed.supplier.name) : [];
  const top = supplierSuggestions[0];
  let supplierId = bill.supplierId ?? (top && (top.via === "gstin" || top.score >= SUPPLIER_AUTO_SCORE) ? top.id : null);

  // A dealer's learnt layout re-reads the table with their own column names and positions.
  if (parsed && supplierId) {
    const template = templateOf((await prisma.supplier.findUnique({ where: { id: supplierId }, select: { template: true } }))?.template);
    if (template) parsed = parseBill(lines, { ocrConfidence, template });
  }

  // A new dealer is created only from a GSTIN whose check digit is right; anything less is left for the owner to confirm.
  if (parsed && !supplierId && parsed.supplier.gstin && parsed.supplier.gstinValid && parsed.supplier.name) {
    const created = await prisma.supplier.upsert({
      where: { gstin: parsed.supplier.gstin },
      create: {
        name: parsed.supplier.name,
        gstin: parsed.supplier.gstin,
        phone: parsed.supplier.phone,
        email: parsed.supplier.email,
        address: parsed.supplier.address,
      },
      update: {},
      select: { id: true },
    });
    supplierId = created.id;
  }

  let billNumber = parsed?.billNumber ?? null;
  let duplicateOf: ExtractedJson["duplicateOf"] = null;
  if (supplierId && billNumber) {
    const dup = await prisma.purchaseBill.findFirst({ where: { supplierId, billNumber, id: { not: billId } }, select: { id: true, billNumber: true } });
    if (dup) {
      duplicateOf = { id: dup.id, billNumber: billNumber };
      billNumber = null;
    }
  }

  const items = parsed?.items ?? [];
  const itemSuggestions: ExtractedJson["itemSuggestions"] = {};
  const rows: ExtractedJson["rows"] = {};
  const data: Prisma.PurchaseBillItemCreateManyInput[] = [];
  for (const [i, it] of items.entries()) {
    const line = i + 1;
    const suggestions = it.description ? await matchItem(it.description, supplierId) : [];
    itemSuggestions[line] = suggestions;
    rows[line] = it.cells;
    const pick = autoPick(suggestions);
    data.push({
      billId,
      line,
      description: it.description.slice(0, 300) || `Line ${line}`,
      hsn: it.hsn,
      qty: it.qty !== null && Number.isInteger(it.qty) && it.qty > 0 ? it.qty : 1,
      unit: it.unit,
      unitCost: it.rate,
      mrp: it.mrp ?? pick?.mrp ?? null,
      sellingPrice: pick?.price ?? null,
      discountPct: it.discountPct,
      taxPct: it.taxPct,
      amount: it.amount,
      // Never matched here: a matched line that is not received is posted when the bill is closed, so the product is
      // only tied on "Add products" (which offers itemSuggestions) by the person counting the stock.
      cellConfidence: { ...it.confidence, ...(it.qty === null || !Number.isInteger(it.qty) ? { qty: 0 } : {}) },
    });
  }

  const { items: _items, ...parsedMeta } = parsed ?? { items: [] };
  const extracted: ExtractedJson = {
    parsed: parsed ? (parsedMeta as Omit<ParsedBill, "items">) : null,
    rows,
    supplierSuggestions,
    itemSuggestions,
    duplicateOf,
    source,
    notes,
  };

  await prisma.$transaction(async (tx) => {
    // The owner may have discarded the bill while it was being read.
    const still = await tx.purchaseBill.updateMany({
      where: { id: billId, status: "DRAFT", extractStatus: "RUNNING" },
      data: {
        extractStatus: "DONE",
        supplierId,
        billNumber,
        duplicateOfId: duplicateOf?.id ?? null,
        billDate: parsed?.billDate ? new Date(`${parsed.billDate}T00:00:00Z`) : null,
        subtotal: parsed?.subtotal ?? null,
        tax: parsed?.tax ?? null,
        total: parsed?.total ?? null,
        confidence: parsed ? parsed.confidence : null,
        rawText: lines.length ? linesToText(lines).slice(0, 100_000) : null,
        extracted: extracted as unknown as Prisma.InputJsonValue,
      },
    });
    if (still.count === 0) return;
    await tx.purchaseBillItem.deleteMany({ where: { billId } });
    if (data.length) await tx.purchaseBillItem.createMany({ data });
  });
}
