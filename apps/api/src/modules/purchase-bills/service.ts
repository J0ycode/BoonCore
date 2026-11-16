import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { applyStockChange, MAIN_LOCATION_CODE } from "../../lib/stock.js";
import { HttpError } from "../../middleware/error.js";
import { enqueueExtraction, type ExtractedJson } from "./extract.js";
import { filesOf, removeBillFiles, storeBillFiles } from "./files.js";
import type { z } from "zod";
import type { BillInput, billsQuery, supplierBody } from "./schema.js";
import { itemKey, learnTemplate, type VerifiedLine } from "./template.js";

type Tx = Prisma.TransactionClient;

const isUniqueViolation = (err: unknown) => typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002";

// ---------------------------------------------------------------- Suppliers

export async function listSuppliers(q?: string) {
  const where: Prisma.SupplierWhereInput = q
    ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { gstin: { contains: q.toUpperCase() } }, { phone: { contains: q } }] }
    : {};
  const items = await prisma.supplier.findMany({
    where,
    orderBy: { name: "asc" },
    take: 200,
    select: {
      id: true,
      name: true,
      gstin: true,
      phone: true,
      email: true,
      address: true,
      notes: true,
      template: true,
      _count: { select: { bills: true } },
    },
  });
  return items.map(({ template, _count, ...s }) => ({ ...s, bills: _count.bills, hasTemplate: template !== null }));
}

export async function saveSupplier(data: z.infer<typeof supplierBody>, id?: number) {
  try {
    return id
      ? await prisma.supplier.update({ where: { id }, data })
      : await prisma.supplier.create({ data });
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, "A supplier with this GSTIN already exists");
    if (typeof err === "object" && err !== null && (err as { code?: string }).code === "P2025") throw new HttpError(404, "Supplier not found");
    throw err;
  }
}

// ---------------------------------------------------------------- Bills

const listSelect = {
  id: true,
  billNumber: true,
  billDate: true,
  total: true,
  status: true,
  extractStatus: true,
  confidence: true,
  createdAt: true,
  supplier: { select: { id: true, name: true } },
  location: { select: { id: true, name: true, code: true } },
  _count: { select: { items: true } },
} satisfies Prisma.PurchaseBillSelect;

export async function listBills({ q, status, supplierId, from, to, page, pageSize }: z.infer<typeof billsQuery>) {
  const where: Prisma.PurchaseBillWhereInput = {
    ...(status && { status }),
    ...(supplierId && { supplierId }),
    ...((from || to) && { billDate: { ...(from && { gte: new Date(`${from}T00:00:00Z`) }), ...(to && { lte: new Date(`${to}T00:00:00Z`) }) } }),
    ...(q && { OR: [{ billNumber: { contains: q, mode: "insensitive" } }, { supplier: { name: { contains: q, mode: "insensitive" } } }] }),
  };
  const [total, items] = await Promise.all([
    prisma.purchaseBill.count({ where }),
    prisma.purchaseBill.findMany({ where, select: listSelect, orderBy: { id: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
  ]);
  return { items: items.map(({ _count, ...b }) => ({ ...b, itemCount: _count.items })), total, page, pageSize };
}

export async function getBill(id: number) {
  const bill = await prisma.purchaseBill.findUnique({
    where: { id },
    include: {
      supplier: true,
      location: { select: { id: true, name: true, code: true, type: true } },
      uploadedBy: { select: { id: true, name: true } },
      verifiedBy: { select: { id: true, name: true } },
      items: {
        orderBy: { line: "asc" },
        include: {
          variant: { select: { id: true, sku: true, label: true, mrp: true, price: true, product: { select: { id: true, name: true } } } },
        },
      },
    },
  });
  if (!bill) throw new HttpError(404, "Bill not found");
  const { files, supplier, rawText, ...rest } = bill;
  return {
    ...rest,
    rawText,
    supplier: supplier && { id: supplier.id, name: supplier.name, gstin: supplier.gstin, phone: supplier.phone, address: supplier.address },
    files: filesOf(files).map((f, index) => ({ index, mime: f.mime, bytes: f.bytes, name: f.name })),
  };
}

/** Stores the pages, creates the DRAFT and queues extraction. Receives into the main store room unless changed. */
export async function createBill(files: { buffer: Buffer; originalname: string }[], userId: number) {
  const stored = await storeBillFiles(files);
  try {
    const main = await prisma.location.findUnique({ where: { code: MAIN_LOCATION_CODE }, select: { id: true } });
    const bill = await prisma.purchaseBill.create({
      data: { files: stored as unknown as Prisma.InputJsonValue, uploadedById: userId, locationId: main?.id ?? null },
      select: { id: true, status: true, extractStatus: true },
    });
    enqueueExtraction(bill.id);
    return bill;
  } catch (err) {
    await removeBillFiles(stored);
    throw err;
  }
}

/** A DRAFT typed in by hand: no pages, nothing to read, so it is ready for editing at once. */
export async function createManualBill(userId: number) {
  const main = await prisma.location.findUnique({ where: { code: MAIN_LOCATION_CODE }, select: { id: true } });
  return prisma.purchaseBill.create({
    data: { files: [] as unknown as Prisma.InputJsonValue, uploadedById: userId, locationId: main?.id ?? null, extractStatus: "DONE" },
    select: { id: true, status: true, extractStatus: true },
  });
}

async function draftOrThrow(tx: Tx | typeof prisma, id: number) {
  const bill = await tx.purchaseBill.findUnique({ where: { id }, select: { id: true, status: true, extractStatus: true, supplierId: true } });
  if (!bill) throw new HttpError(404, "Bill not found");
  if (bill.status !== "DRAFT") throw new HttpError(409, bill.status === "VERIFIED" ? "This bill is already verified" : "This bill was discarded");
  if (bill.extractStatus === "PENDING" || bill.extractStatus === "RUNNING") throw new HttpError(409, "The bill is still being read. Try again in a moment");
  return bill;
}

/** Another bill (not discarded) with this dealer's bill number, if any. */
async function duplicateOf(tx: Tx, supplierId: number, billNumber: string, exceptId: number) {
  return tx.purchaseBill.findFirst({
    where: { supplierId, billNumber: { equals: billNumber, mode: "insensitive" }, id: { not: exceptId }, status: { not: "DISCARDED" } },
    select: { id: true, status: true },
  });
}

/** Saves the owner's edits to a draft. Lines are replaced as sent; line numbers stay stable for template learning. */
export async function updateBill(id: number, input: BillInput) {
  return prisma.$transaction(async (tx) => {
    await draftOrThrow(tx, id);
    let supplierId = input.supplierId ?? null;
    if (input.newSupplier) {
      try {
        supplierId = (await tx.supplier.create({ data: input.newSupplier, select: { id: true } })).id;
      } catch (err) {
        if (isUniqueViolation(err)) throw new HttpError(409, "A supplier with this GSTIN already exists. Pick it from the list");
        throw err;
      }
    } else if (supplierId && !(await tx.supplier.findUnique({ where: { id: supplierId }, select: { id: true } }))) {
      throw new HttpError(404, "Supplier not found");
    }
    if (input.locationId) {
      const loc = await tx.location.findUnique({ where: { id: input.locationId }, select: { type: true, active: true } });
      if (!loc || !loc.active) throw new HttpError(404, "Location not found");
      // Website stock only ever arrives by transfer from the store room (see lib/stock.ts).
      if (loc.type === "ONLINE") throw new HttpError(400, "Receive into the store room or a shop; send stock to the website by transfer");
    }
    const billNumber = input.billNumber ? input.billNumber.toUpperCase() : null;
    if (supplierId && billNumber) {
      const dup = await duplicateOf(tx, supplierId, billNumber, id);
      if (dup) throw new HttpError(409, `This supplier's bill ${billNumber} is already entered`, { duplicateOf: dup.id });
    }
    const variantIds = [...new Set(input.items.map((i) => i.variantId).filter((v): v is number => !!v))];
    if (variantIds.length && (await tx.productVariant.count({ where: { id: { in: variantIds } } })) !== variantIds.length) {
      throw new HttpError(404, "A matched product no longer exists");
    }

    try {
      await tx.purchaseBill.update({
        where: { id },
        data: {
          supplierId,
          billNumber,
          billDate: input.billDate ? new Date(`${input.billDate}T00:00:00Z`) : null,
          locationId: input.locationId ?? null,
          subtotal: input.subtotal ?? null,
          tax: input.tax ?? null,
          total: input.total ?? null,
        },
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, `This supplier's bill ${billNumber} is already entered`);
      throw err;
    }
    await tx.purchaseBillItem.deleteMany({ where: { billId: id } });
    if (input.items.length) {
      await tx.purchaseBillItem.createMany({
        data: input.items.map((i) => ({
          billId: id,
          line: i.line,
          description: i.description,
          hsn: i.hsn ?? null,
          qty: i.qty,
          unit: i.unit ?? null,
          unitCost: i.unitCost ?? null,
          mrp: i.mrp ?? null,
          sellingPrice: i.sellingPrice ?? null,
          discountPct: i.discountPct ?? null,
          taxPct: i.taxPct ?? null,
          amount: i.amount ?? null,
          variantId: i.variantId ?? null,
          updateMrp: i.updateMrp,
          updatePrice: i.updatePrice,
          // Cells the owner has edited are confirmed: the client sends only the highlights still open.
          cellConfidence: i.cellConfidence ?? undefined,
        })),
      });
    }
    return { id };
  });
}

/** Queues the bill to be read again (e.g. after picking the dealer, so their learnt layout applies). */
export async function reextractBill(id: number) {
  await draftOrThrow(prisma, id);
  const { files } = await prisma.purchaseBill.findUniqueOrThrow({ where: { id }, select: { files: true } });
  if (!filesOf(files).length) throw new HttpError(400, "This bill was entered by hand, so there is nothing to read");
  await prisma.purchaseBill.update({ where: { id }, data: { extractStatus: "PENDING", extractError: null } });
  enqueueExtraction(id);
}

export async function discardBill(id: number, reason: string) {
  const { count } = await prisma.purchaseBill.updateMany({
    where: { id, status: "DRAFT" },
    // The number is cleared so a mistaken draft never blocks entering the real bill.
    data: { status: "DISCARDED", discardReason: reason, billNumber: null },
  });
  if (count === 0) {
    const exists = await prisma.purchaseBill.findUnique({ where: { id }, select: { status: true } });
    if (!exists) throw new HttpError(404, "Bill not found");
    throw new HttpError(409, exists.status === "VERIFIED" ? "A verified bill cannot be discarded" : "This bill was already discarded");
  }
}

/** Product listing price follows its cheapest active variant (same rule as the store product editor). */
async function syncProductHeadline(tx: Tx, productId: number) {
  const variants = await tx.productVariant.findMany({ where: { productId }, select: { price: true, mrp: true, isActive: true } });
  if (!variants.length) return;
  const pool = variants.some((v) => v.isActive) ? variants.filter((v) => v.isActive) : variants;
  const cheapest = pool.reduce((a, b) => (b.price < a.price ? b : a));
  await tx.product.update({ where: { id: productId }, data: { price: cheapest.price, mrp: cheapest.mrp } });
}

/**
 * Adds the bill's stock in one transaction: flips DRAFT → VERIFIED first (a conditional update, so a second verify
 * finds nothing to flip and gets 409), then one RECEIVE movement per line through applyStockChange, the chosen
 * MRP/price updates, and the dealer's learnt item mapping and column template. Any failure rolls all of it back.
 */
export async function verifyBill(id: number, userId: number) {
  return prisma.$transaction(
    async (tx) => {
      const flipped = await tx.purchaseBill.updateMany({
        where: { id, status: "DRAFT", extractStatus: { in: ["DONE", "FAILED"] } },
        data: { status: "VERIFIED", verifiedById: userId, verifiedAt: new Date() },
      });
      if (flipped.count === 0) {
        // Says why: already verified, discarded, still being read, or gone.
        await draftOrThrow(tx, id);
        throw new HttpError(409, "This bill cannot be verified now");
      }

      const bill = await tx.purchaseBill.findUniqueOrThrow({
        where: { id },
        include: { items: { orderBy: { line: "asc" } }, supplier: { select: { id: true, name: true } }, location: { select: { id: true, type: true, active: true } } },
      });
      if (!bill.supplier) throw new HttpError(400, "Pick the supplier before verifying");
      if (!bill.billNumber) throw new HttpError(400, "Enter the bill number before verifying");
      if (!bill.billDate) throw new HttpError(400, "Enter the purchase date before verifying");
      if (!bill.location || !bill.location.active || bill.location.type === "ONLINE") throw new HttpError(400, "Pick the store room or shop the stock goes into");
      if (!bill.items.length) throw new HttpError(400, "Add at least one item");
      const unmatched = bill.items.filter((i) => !i.variantId);
      if (unmatched.length) throw new HttpError(400, `Match every line to a product first (line ${unmatched.map((i) => i.line).join(", ")})`);
      const dup = await duplicateOf(tx, bill.supplier.id, bill.billNumber, id);
      if (dup) throw new HttpError(409, `This supplier's bill ${bill.billNumber} is already entered`, { duplicateOf: dup.id });

      const note = `Purchase bill ${bill.billNumber} from ${bill.supplier.name}`.slice(0, 200);
      const touchedProducts = new Set<number>();
      for (const item of bill.items) {
        const variantId = item.variantId as number;
        await applyStockChange(tx, { variantId, locationId: bill.location.id, delta: item.qty, reason: "RECEIVE", refType: "PURCHASE_BILL", refId: id, note, userId });
        if (item.updateMrp || item.updatePrice) {
          const v = await tx.productVariant.findUniqueOrThrow({ where: { id: variantId }, select: { mrp: true, price: true, productId: true } });
          const mrp = item.updateMrp && item.mrp != null ? item.mrp : v.mrp;
          const price = item.updatePrice && item.sellingPrice != null ? item.sellingPrice : v.price;
          if (price > mrp) throw new HttpError(400, `Line ${item.line}: selling price cannot be above MRP`);
          await tx.productVariant.update({ where: { id: variantId }, data: { mrp, price } });
          touchedProducts.add(v.productId);
        }
        await tx.supplierItemMap.upsert({
          where: { supplierId_key: { supplierId: bill.supplier.id, key: itemKey(item.description) } },
          create: { supplierId: bill.supplier.id, key: itemKey(item.description), variantId },
          update: { variantId, timesUsed: { increment: 1 } },
        });
      }
      for (const productId of touchedProducts) await syncProductHeadline(tx, productId);

      // The dealer's column layout, learnt from what the owner confirmed against what was read.
      const extracted = bill.extracted as unknown as ExtractedJson | null;
      const columns = extracted?.parsed?.columns ?? [];
      if (columns.length >= 3 && extracted?.parsed?.layout !== "arithmetic") {
        const pairs = bill.items
          .filter((i) => extracted?.rows?.[i.line])
          .map((i) => ({
            cells: extracted!.rows[i.line],
            verified: {
              description: i.description,
              hsn: i.hsn,
              qty: i.qty,
              unitCost: i.unitCost,
              mrp: i.mrp,
              discountPct: i.discountPct,
              taxPct: i.taxPct,
              amount: i.amount,
            } satisfies VerifiedLine,
          }));
        const template = learnTemplate(columns, pairs, extracted!.parsed!.bounds ?? { left: 0, width: 1 });
        if (template) await tx.supplier.update({ where: { id: bill.supplier.id }, data: { template: template as unknown as Prisma.InputJsonValue } });
      }
      return { id, items: bill.items.length, units: bill.items.reduce((a, i) => a + i.qty, 0), productsRepriced: [...touchedProducts] };
    },
    { timeout: 30_000 },
  );
}
