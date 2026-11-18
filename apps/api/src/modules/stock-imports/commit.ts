import { Prisma } from "../../generated/prisma/client.js";
import { nextBarcode } from "../../lib/barcode.js";
import { prisma } from "../../lib/prisma.js";
import { nextNumber } from "../../lib/sequence.js";
import { applyStockChange } from "../../lib/stock.js";
import { HttpError } from "../../middleware/error.js";
import { uniqueCategorySlug, uniqueProductSlug } from "../admin-products/service.js";
import { csvCell } from "../purchase-bills/archive.js";
import { IMPORT_BATCH_ROWS, type ImportRow } from "./schema.js";
import { classifyRows, type ClassifiedRow, type ClassifyOptions, groupKey, IMPORT_REF_TYPE, importLocation, nameSizesBySku, norm, sizeLabel } from "./service.js";

type Tx = Prisma.TransactionClient;

/** Same shop reserve the store's product editor gives a new product. */
const NEW_PRODUCT_RESERVE = 2;
const clean = (s: string | null | undefined) => (s ?? "").trim().replace(/\s+/g, " ");

/** Groups rows (whole products together) into batches of about IMPORT_BATCH_ROWS rows, in sheet order. */
export function batchRows(rows: ImportRow[]): ImportRow[][] {
  const groups = new Map<string, ImportRow[]>();
  for (const r of rows) {
    const key = groupKey(r);
    const list = groups.get(key) ?? [];
    list.push(r);
    groups.set(key, list);
  }
  const batches: ImportRow[][] = [];
  let current: ImportRow[] = [];
  for (const group of groups.values()) {
    if (current.length > 0 && current.length + group.length > IMPORT_BATCH_ROWS) {
      batches.push(current);
      current = [];
    }
    current.push(...group);
  }
  if (current.length) batches.push(current);
  return batches;
}

/** A free generated SKU: "BB" + a 6-digit counter, skipping any SKU someone already typed in. */
export async function nextSku(tx: Tx): Promise<string> {
  for (;;) {
    const sku = `BB${String(await nextNumber(tx, "variant_sku")).padStart(6, "0")}`;
    const [taken] = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM "ProductVariant" WHERE upper(sku) = ${sku} LIMIT 1`;
    if (!taken) return sku;
  }
}

/** The category the check chose, or its new child under the chosen top-level category. Never a new top-level one. */
async function resolveCategory(tx: Tx, r: ClassifiedRow): Promise<number> {
  if (r.categoryId) return r.categoryId;
  if (!r.parentCategoryId) throw new Error(`Row ${r.row} has no category to use`);
  const [found] = await tx.$queryRaw<{ id: number }[]>`
    SELECT id FROM "Category" WHERE "parentId" = ${r.parentCategoryId}
    AND lower(regexp_replace(trim(name), '\s+', ' ', 'g')) = ${r.childCategory.toLowerCase()} ORDER BY id LIMIT 1`;
  if (found) return found.id;
  const created = await tx.category.create({
    data: { name: r.childCategory, parentId: r.parentCategoryId, slug: await uniqueCategorySlug(tx, r.childCategory) },
  });
  return created.id;
}

/** Existing supplier by name (case- and space-insensitive), else a new one with just the name. */
async function resolveSupplier(tx: Tx, name: string): Promise<number> {
  const [found] = await tx.$queryRaw<{ id: number }[]>`
    SELECT id FROM "Supplier" WHERE lower(regexp_replace(trim(name), '\\s+', ' ', 'g')) = ${norm(name)} ORDER BY id LIMIT 1`;
  if (found) return found.id;
  return (await tx.supplier.create({ data: { name: clean(name) } })).id;
}

export type RowOutcome = "NEW_PRODUCT" | "NEW_SIZE" | "UPDATED" | "SKIPPED";
export type RowResult = {
  row: number;
  name: string;
  size: string;
  supplier: string | null;
  outcome: RowOutcome;
  message: string;
  productId: number | null;
  variantId: number | null;
  sku: string | null;
  barcode: string | null;
  category: string | null;
  /** Purchase price written or kept on the size (owner/developer only; never sent to other roles). */
  costPrice: number | null;
  stockedSince: string | null;
  /** Sheet quantity. */
  qty: number | null;
  before: number | null;
  after: number | null;
  change: number | null;
  /** Labels to print for this row: the pieces new to the shelf. */
  labels: number;
};

function baseResult(r: { row: number; name: string; label: string; supplier: string | null }): RowResult {
  return {
    row: r.row,
    name: r.name,
    size: r.label,
    supplier: r.supplier,
    outcome: "SKIPPED",
    message: "",
    productId: null,
    variantId: null,
    sku: null,
    barcode: null,
    category: null,
    costPrice: null,
    stockedSince: null,
    qty: null,
    before: null,
    after: null,
    change: null,
    labels: 0,
  };
}

type BatchInput = { importId: number; rows: ImportRow[]; skip: Map<number, string>; locationId: number; opts: ClassifyOptions; userId: number };

/** Writes one batch. Rows the whole-sheet check rejected are skipped; the rest are re-checked against the database here. */
async function applyBatch(tx: Tx, input: BatchInput): Promise<RowResult[]> {
  const results: RowResult[] = input.rows
    .filter((r) => input.skip.has(r.row))
    .map((r) => ({
      ...baseResult({ row: r.row, name: clean(r.name), label: sizeLabel(r.size, r.colour), supplier: clean(r.supplier) || null }),
      message: input.skip.get(r.row)!,
    }));
  const classified = await classifyRows(tx, input.rows.filter((r) => !input.skip.has(r.row)), input.locationId, input.opts);
  const createdProduct = new Map<string, number>();
  const pricedProducts = new Set<number>();
  const groupSupplier = new Map<string, { name: string; productId: number }>();
  let sortOrder = 0;

  for (const r of classified) {
    if (r.kind === "ERROR") {
      results.push({ ...baseResult(r), message: r.errors.join("; ") });
      continue;
    }
    const written = await writeRow(tx, r, input, createdProduct, () => sortOrder++);
    if (written.newSize) pricedProducts.add(written.productId);
    if (r.supplier && !groupSupplier.has(r.group)) groupSupplier.set(r.group, { name: r.supplier, productId: written.productId });
    results.push(written.result);
  }

  // Headline price follows the cheapest active size, as in the product editor.
  for (const productId of pricedProducts) {
    const sizes = await tx.productVariant.findMany({ where: { productId }, select: { price: true, mrp: true, isActive: true } });
    const pool = sizes.some((v) => v.isActive) ? sizes.filter((v) => v.isActive) : sizes;
    const cheapest = pool.reduce((a, b) => (b.price < a.price ? b : a));
    await tx.product.update({ where: { id: productId }, data: { price: cheapest.price, mrp: cheapest.mrp } });
  }

  // Supplier: set only while the product has none, so a supplier set earlier (or by a later bill) is never overwritten.
  for (const { name, productId } of groupSupplier.values()) {
    const supplierId = await resolveSupplier(tx, name);
    await tx.product.updateMany({ where: { id: productId, supplierId: null }, data: { supplierId } });
  }

  return results.sort((a, b) => a.row - b.row);
}

async function writeRow(tx: Tx, r: ClassifiedRow, input: BatchInput, createdProduct: Map<string, number>, nextSort: () => number) {
  let productId = r.productId ?? createdProduct.get(r.group) ?? null;
  let variantId = r.variantId;
  let sku = r.currentSku;
  let barcode = r.currentBarcode;
  if (!productId) {
    // Not published: a new product stays store-only (NOT_LISTED) until someone sends it to the website.
    const product = await tx.product.create({
      data: {
        name: r.name,
        slug: await uniqueProductSlug(tx, r.name),
        description: "",
        categoryId: await resolveCategory(tx, r),
        price: r.price!,
        mrp: r.mrp!,
        websiteReserve: NEW_PRODUCT_RESERVE,
      },
      select: { id: true },
    });
    productId = product.id;
    createdProduct.set(r.group, productId);
  }
  const newSize = !variantId;
  if (!variantId) {
    sku = r.sku ?? (await nextSku(tx));
    barcode = r.barcode ?? (await nextBarcode(tx));
    const variant = await tx.productVariant.create({
      data: {
        productId,
        sku,
        label: r.label,
        mrp: r.mrp!,
        price: r.price!,
        barcode,
        stock: 0,
        sortOrder: nextSort(),
        costPrice: r.costPrice,
        stockedSince: r.stockedSince ? new Date(`${r.stockedSince}T00:00:00Z`) : null,
      },
      select: { id: true },
    });
    variantId = variant.id;
    // Puts the size on the location's stock list even when its count is 0.
    await tx.inventoryLevel.create({ data: { variantId, locationId: input.locationId, quantity: 0 } });
  } else {
    // An existing size: the date only while empty; the purchase price while empty, or always when asked to update it.
    if (r.setDate && r.stockedSince) {
      await tx.productVariant.updateMany({ where: { id: variantId, stockedSince: null }, data: { stockedSince: new Date(`${r.stockedSince}T00:00:00Z`) } });
    }
    if (r.setCost && r.costPrice !== null) {
      await tx.productVariant.updateMany({
        where: { id: variantId, ...(input.opts.updateCost ? {} : { costPrice: null }) },
        data: { costPrice: r.costPrice },
      });
    }
  }
  const saved = await tx.productVariant.findUniqueOrThrow({ where: { id: variantId }, select: { costPrice: true, stockedSince: true } });

  // Lock the level so the count and the change use the same quantity.
  const [level] = await tx.$queryRaw<{ quantity: number }[]>`
    SELECT quantity FROM "InventoryLevel" WHERE "variantId" = ${variantId} AND "locationId" = ${input.locationId} FOR UPDATE`;
  const before = level?.quantity ?? 0;
  const qty = r.qty ?? 0;
  const after = !newSize && input.opts.mode === "ADD" ? before + qty : qty;
  const change = after - before;
  const base = !newSize && input.opts.mode === "SET" ? "Stock count (import)" : "Opening stock (import)";
  await applyStockChange(tx, {
    variantId,
    locationId: input.locationId,
    delta: change,
    reason: "ADJUST",
    refType: IMPORT_REF_TYPE,
    refId: input.importId,
    note: (r.notes ? `${base} · ${r.notes}` : base).slice(0, 300),
    userId: input.userId,
  });
  const result: RowResult = {
    ...baseResult(r),
    outcome: newSize ? (r.kind === "NEW_PRODUCT" ? "NEW_PRODUCT" : "NEW_SIZE") : "UPDATED",
    message: r.warnings.join("; "),
    productId,
    variantId,
    sku,
    barcode,
    category: r.kind === "NEW_PRODUCT" ? r.category : null,
    costPrice: saved.costPrice,
    stockedSince: saved.stockedSince?.toISOString().slice(0, 10) ?? null,
    qty,
    before,
    after,
    change,
    labels: Math.max(0, change),
  };
  return { productId, newSize, result };
}

export type CommitInput = { importId: string; fileName: string; locationId: number; rows: ImportRow[]; userId: number } & ClassifyOptions;

/**
 * Runs an import. The client's importId makes it idempotent: a finished import is returned as it is, and a retry of an
 * interrupted one carries on after the last committed batch. Each batch is one transaction that also records itself on
 * the locked import row, so a batch is never applied twice, even by two requests at the same time.
 */
export async function commitImport(input: CommitInput) {
  const location = await importLocation(input.locationId);
  const create = { key: input.importId, fileName: input.fileName, locationId: location.id, mode: input.mode, userId: input.userId, rowCount: input.rows.length };
  // A double click can race the create; the loser reads the row the winner made.
  const run = await prisma.stockImport
    .upsert({ where: { key: input.importId }, create, update: {} })
    .catch(async (err: unknown) => {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        return prisma.stockImport.findUniqueOrThrow({ where: { key: input.importId } });
      }
      throw err;
    });
  if (run.locationId !== location.id || run.mode !== input.mode || run.rowCount !== input.rows.length) {
    throw new HttpError(409, "This import was already started with a different sheet or shop. Start a new import.");
  }
  if (run.status === "DONE") return { run: await getImport(run.id), location, finishedNow: false };

  // Errors are judged on the whole sheet (duplicates across batches) before anything is written.
  const { rows: sheet, skuSized } = nameSizesBySku(input.rows);
  const opts: ClassifyOptions = {
    mode: input.mode,
    withCost: input.withCost,
    updateCost: input.withCost && input.updateCost,
    defaultParentId: input.defaultParentId,
    skuSized,
  };
  const all = await classifyRows(prisma, sheet, location.id, opts);
  const skip = new Map(all.filter((r) => r.kind === "ERROR").map((r) => [r.row, r.errors.join("; ")]));
  const batches = batchRows(sheet);

  for (let b = 0; b < batches.length; b++) {
    await prisma.$transaction(
      async (tx) => {
        const [state] = await tx.$queryRaw<{ batchesDone: number; results: unknown }[]>`
          SELECT "batchesDone", results FROM "StockImport" WHERE id = ${run.id} FOR UPDATE`;
        if (state.batchesDone > b) return;
        const results = await applyBatch(tx, { importId: run.id, rows: batches[b], skip, locationId: location.id, opts, userId: input.userId });
        const count = (o: RowOutcome) => results.filter((r) => r.outcome === o).length;
        const previous = Array.isArray(state.results) ? (state.results as RowResult[]) : [];
        await tx.stockImport.update({
          where: { id: run.id },
          data: {
            batchesDone: b + 1,
            newProducts: { increment: count("NEW_PRODUCT") },
            newSizes: { increment: count("NEW_PRODUCT") + count("NEW_SIZE") },
            matched: { increment: count("UPDATED") },
            skipped: { increment: count("SKIPPED") },
            pieces: { increment: results.reduce((n, r) => n + (r.qty ?? 0), 0) },
            results: [...previous, ...results] as unknown as Prisma.InputJsonValue,
          },
        });
      },
      { timeout: 120_000, maxWait: 15_000 },
    );
  }
  const done = await prisma.stockImport.updateMany({ where: { id: run.id, status: "RUNNING" }, data: { status: "DONE", finishedAt: new Date() } });
  return { run: await getImport(run.id), location, finishedNow: done.count === 1 };
}

const importSelect = {
  id: true,
  key: true,
  fileName: true,
  mode: true,
  status: true,
  rowCount: true,
  newProducts: true,
  newSizes: true,
  matched: true,
  pieces: true,
  skipped: true,
  createdAt: true,
  finishedAt: true,
  location: { select: { id: true, name: true, code: true } },
  user: { select: { name: true } },
} as const;

export async function getImport(id: number) {
  const run = await prisma.stockImport.findUnique({ where: { id }, select: importSelect });
  if (!run) throw new HttpError(404, "Import not found");
  return run;
}

export async function listImports(page: number, pageSize: number) {
  const [total, items] = await Promise.all([
    prisma.stockImport.count(),
    prisma.stockImport.findMany({ select: importSelect, orderBy: { id: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
  ]);
  return { items, total, page, pageSize };
}

export async function importResults(id: number): Promise<RowResult[]> {
  const run = await prisma.stockImport.findUnique({ where: { id }, select: { results: true } });
  if (!run) throw new HttpError(404, "Import not found");
  return Array.isArray(run.results) ? (run.results as unknown as RowResult[]) : [];
}

export const RESULT_CSV_HEADER = [
  "row", "name", "size", "category", "supplier", "outcome", "message", "product_id", "size_id", "sku", "barcode", "in_stock_since", "qty", "before", "after", "change",
];

/** `withCost`: owner/developer get a purchase price column too. */
export async function importResultCsv(id: number, withCost: boolean): Promise<string> {
  const rows = await importResults(id);
  const lines = [[...RESULT_CSV_HEADER, ...(withCost ? ["purchase_price"] : [])].join(",")];
  for (const r of rows) {
    const cells: (string | number | null | undefined)[] = [
      r.row, r.name, r.size, r.category, r.supplier, r.outcome, r.message, r.productId, r.variantId, r.sku, r.barcode, r.stockedSince, r.qty, r.before, r.after, r.change,
    ];
    if (withCost) cells.push(r.costPrice === null || r.costPrice === undefined ? "" : (r.costPrice / 100).toFixed(2));
    lines.push(cells.map((v) => csvCell(v)).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}
