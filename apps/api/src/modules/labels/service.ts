import { nextBarcode } from "../../lib/barcode.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { DEFAULT_LABEL_LAYOUT, LABEL_LAYOUT_KEY, type LabelLayout, labelLayout } from "./schema.js";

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
