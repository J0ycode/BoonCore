import { access } from "../../lib/access.js";
import { nextBarcode } from "../../lib/barcode.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { DEFAULT_LABEL_LAYOUT, LABEL_LAYOUT_KEY, type LabelLayout, labelLayout, SAVED_LABEL_TTL_MS, type SavedLabelBatchInput } from "./schema.js";

/** The saved layout, or the defaults when none is saved (or the saved one no longer validates). */
export async function getLabelLayout(): Promise<{ layout: LabelLayout; isDefault: boolean }> {
  const row = await prisma.setting.findUnique({ where: { key: LABEL_LAYOUT_KEY } });
  if (!row) return { layout: DEFAULT_LABEL_LAYOUT, isDefault: true };
  let stored: unknown;
  try {
    stored = JSON.parse(row.value);
  } catch {
    return { layout: DEFAULT_LABEL_LAYOUT, isDefault: true };
  }
  const parsed = labelLayout.safeParse({ ...DEFAULT_LABEL_LAYOUT, ...(stored as object) });
  return parsed.success ? { layout: parsed.data, isDefault: false } : { layout: DEFAULT_LABEL_LAYOUT, isDefault: true };
}

export async function saveLabelLayout(layout: LabelLayout) {
  const value = JSON.stringify(layout);
  await prisma.setting.upsert({ where: { key: LABEL_LAYOUT_KEY }, create: { key: LABEL_LAYOUT_KEY, value }, update: { value } });
  return { layout, isDefault: false };
}

/** Drops the saved layout so every till and print goes back to the 65-up defaults. */
export async function resetLabelLayout() {
  await prisma.setting.deleteMany({ where: { key: LABEL_LAYOUT_KEY } });
  return { layout: DEFAULT_LABEL_LAYOUT, isDefault: true };
}

const labelSelect = (locationId?: number) =>
  ({
    id: true,
    sku: true,
    label: true,
    mrp: true,
    barcode: true,
    product: { select: { id: true, name: true } },
    inventory: { where: locationId ? { locationId } : undefined, select: { quantity: true } },
  }) as const;

type LabelRow = { id: number; sku: string; label: string; mrp: number; barcode: string | null; product: { id: number; name: string }; inventory: { quantity: number }[] };

const toItem = (v: LabelRow) => ({
  variantId: v.id,
  productId: v.product.id,
  productName: v.product.name,
  label: v.label,
  sku: v.sku,
  mrp: v.mrp,
  barcode: v.barcode,
  stock: v.inventory.reduce((sum, i) => sum + i.quantity, 0),
});

/** Sizes to print, in the order asked for, with stock at `locationId` (the total across locations when none is given). */
export async function labelItems(variantIds: number[], locationId?: number) {
  const rows = await prisma.productVariant.findMany({ where: { id: { in: variantIds } }, select: labelSelect(locationId) });
  const byId = new Map(rows.map((r) => [r.id, toItem(r)]));
  return { items: variantIds.flatMap((id) => byId.get(id) ?? []) };
}

/** Search by exact barcode, SKU or product name. A scanned barcode or exact SKU comes first. */
export async function searchLabelItems(q: string, locationId?: number) {
  const rows = await prisma.productVariant.findMany({
    where: {
      OR: [{ barcode: q }, { sku: { contains: q, mode: "insensitive" } }, { product: { name: { contains: q, mode: "insensitive" } } }],
    },
    select: labelSelect(locationId),
    orderBy: [{ product: { name: "asc" } }, { sortOrder: "asc" }],
    take: 30,
  });
  const items = rows.map(toItem);
  const exact = items.find((i) => i.barcode === q || i.sku.toLowerCase() === q.toLowerCase());
  return { items, exactVariantId: exact?.variantId ?? null };
}

/** Every size of the `count` most recently added products, newest product first. */
export async function recentLabelItems(count: number, locationId?: number) {
  const products = await prisma.product.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: count,
    select: { variants: { select: labelSelect(locationId), orderBy: [{ sortOrder: "asc" }, { id: "asc" }] } },
  });
  return { items: products.flatMap((p) => p.variants.map(toItem)), exactVariantId: null };
}

/** The matched lines of a verified purchase bill, as sizes and quantities to print. */
export async function billLabelLines(billId: number) {
  const bill = await prisma.purchaseBill.findUnique({
    where: { id: billId },
    select: { id: true, status: true, items: { where: { variantId: { not: null }, qty: { gt: 0 } }, select: { variantId: true, qty: true, received: true }, orderBy: { line: "asc" } } },
  });
  if (!bill) throw new HttpError(404, "Purchase bill not found");
  if (bill.status === "DISCARDED") throw new HttpError(409, "A discarded purchase bill has no labels to print");
  // An open bill prints what was already added to stock from it; a verified one prints every line.
  const lines = bill.status === "VERIFIED" ? bill.items : bill.items.filter((i) => i.received);
  const qty = new Map<number, number>();
  for (const i of lines) qty.set(i.variantId!, (qty.get(i.variantId!) ?? 0) + i.qty);
  const { items } = await labelItems([...qty.keys()]);
  return { items: items.map((i) => ({ ...i, quantity: qty.get(i.variantId) ?? 0 })) };
}

/** Sizes and the pieces a stock import put on the shelf (new pieces only), to print their labels. */
export async function importLabelLines(importId: number) {
  const run = await prisma.stockImport.findUnique({ where: { id: importId }, select: { results: true } });
  if (!run) throw new HttpError(404, "Import not found");
  const rows = Array.isArray(run.results) ? (run.results as { variantId?: unknown; labels?: unknown }[]) : [];
  const qty = new Map<number, number>();
  for (const r of rows) {
    if (typeof r.variantId === "number" && typeof r.labels === "number" && r.labels > 0) qty.set(r.variantId, (qty.get(r.variantId) ?? 0) + r.labels);
  }
  const { items } = await labelItems([...qty.keys()]);
  return { items: items.map((i) => ({ ...i, quantity: qty.get(i.variantId) ?? 0 })) };
}

/** Swaps a size's barcode for a fresh generated one. Refused once the size has been sold (receipts carry the old code). */
export async function regenerateBarcode(variantId: number) {
  return prisma.$transaction(async (tx) => {
    const v = await tx.productVariant.findUnique({ where: { id: variantId }, select: { id: true, _count: { select: { orderItems: true } } } });
    if (!v) throw new HttpError(404, "Size not found");
    if (v._count.orderItems > 0) throw new HttpError(409, "This size has been sold, so its barcode cannot change");
    const barcode = await nextBarcode(tx);
    await tx.productVariant.update({ where: { id: variantId }, data: { barcode } });
    return { variantId, barcode };
  });
}

type Staff = { id: number; name: string; role: string };
const batchSummary = { id: true, name: true, createdById: true, createdByName: true, createdAt: true, expiresAt: true } as const;

export async function saveLabelBatch(input: SavedLabelBatchInput, staff: Staff) {
  const createdAt = new Date();
  return prisma.savedLabelBatch.create({
    data: {
      name: input.name,
      items: input.items,
      settings: input.settings,
      createdById: staff.id,
      createdByName: staff.name,
      createdAt,
      expiresAt: new Date(createdAt.getTime() + SAVED_LABEL_TTL_MS),
    },
    select: batchSummary,
  });
}

/** Saved lists that have not expired, newest first. Expired ones are deleted here. */
export async function listLabelBatches() {
  const now = new Date();
  await prisma.savedLabelBatch.deleteMany({ where: { expiresAt: { lte: now } } });
  const rows = await prisma.savedLabelBatch.findMany({ where: { expiresAt: { gt: now } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { ...batchSummary, items: true } });
  return {
    batches: rows.map(({ items, ...b }) => ({ ...b, sizes: Array.isArray(items) ? items.length : 0 })),
  };
}

/** A saved list with each size as it is now (current name, MRP, barcode); sizes deleted since saving are counted in `skipped`. */
export async function getLabelBatch(id: number) {
  const row = await prisma.savedLabelBatch.findFirst({ where: { id, expiresAt: { gt: new Date() } }, select: { ...batchSummary, items: true, settings: true } });
  if (!row) throw new HttpError(404, "Saved labels not found or expired");
  const saved = row.items as SavedLabelBatchInput["items"];
  const settings = row.settings as SavedLabelBatchInput["settings"];
  const { items } = await labelItems(saved.map((i) => i.variantId), settings.locationId ?? undefined);
  const qty = new Map(saved.map((i) => [i.variantId, i.quantity]));
  return {
    batch: { id: row.id, name: row.name, createdById: row.createdById, createdByName: row.createdByName, createdAt: row.createdAt, expiresAt: row.expiresAt, settings },
    items: items.map((i) => ({ ...i, quantity: qty.get(i.variantId) ?? 0 })),
    skipped: saved.length - items.length,
  };
}

/** Deletes a saved list. Only the person who saved it, or the owner/developer, may. */
export async function deleteLabelBatch(id: number, staff: Staff) {
  const row = await prisma.savedLabelBatch.findFirst({ where: { id, expiresAt: { gt: new Date() } }, select: { createdById: true } });
  if (!row) throw new HttpError(404, "Saved labels not found or expired");
  if (row.createdById !== staff.id && !(access.full as readonly string[]).includes(staff.role)) throw new HttpError(403, "Only the person who saved this list, or the owner, can delete it");
  await prisma.savedLabelBatch.delete({ where: { id } });
}
