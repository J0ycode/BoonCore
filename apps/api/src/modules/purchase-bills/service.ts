import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { applyStockChange, MAIN_LOCATION_CODE } from "../../lib/stock.js";
import { HttpError } from "../../middleware/error.js";
import { createProductTx, createVariantTx, withConflicts } from "../admin-products/service.js";
import { enqueueExtraction, type ExtractedJson } from "./extract.js";
import { filesOf, removeBillFiles, storeBillFiles, storeBillThumbnail } from "./files.js";
import type { z } from "zod";
import type { BillInput, ReceiveInput, supplierBody } from "./schema.js";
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

export async function getBill(id: number) {
  const bill = await prisma.purchaseBill.findUnique({
    where: { id },
    include: {
      supplier: true,
      location: { select: { id: true, name: true, code: true, type: true } },
      uploadedBy: { select: { id: true, name: true } },
      verifiedBy: { select: { id: true, name: true } },
      folders: { select: { folder: { select: { id: true, name: true } } }, orderBy: { folder: { name: "asc" } } },
      items: {
        orderBy: { line: "asc" },
        include: {
          variant: { select: { id: true, sku: true, label: true, mrp: true, price: true, product: { select: { id: true, name: true } } } },
        },
      },
    },
  });
  if (!bill) throw new HttpError(404, "Bill not found");
  const { files, supplier, rawText, thumb, folders, ...rest } = bill;
  return {
    ...rest,
    hasThumb: thumb !== null,
    folders: folders.map((f) => f.folder),
    rawText,
    supplier: supplier && { id: supplier.id, name: supplier.name, gstin: supplier.gstin, phone: supplier.phone, address: supplier.address },
    files: filesOf(files).map((f, index) => ({ index, mime: f.mime, bytes: f.bytes, name: f.name })),
  };
}

/** Stores the pages, creates the DRAFT and queues extraction. Receives into the main store room unless changed. */
export async function createBill(files: { buffer: Buffer; originalname: string }[], userId: number) {
  const stored = await storeBillFiles(files);
  const thumb = await storeBillThumbnail(stored[0]).catch(() => null);
  try {
    const main = await prisma.location.findUnique({ where: { code: MAIN_LOCATION_CODE }, select: { id: true } });
    const bill = await prisma.purchaseBill.create({
      data: {
        files: stored as unknown as Prisma.InputJsonValue,
        pageCount: stored.length,
        thumb,
        uploadedById: userId,
        locationId: main?.id ?? null,
      },
      select: { id: true, status: true, extractStatus: true },
    });
    enqueueExtraction(bill.id);
    return bill;
  } catch (err) {
    await removeBillFiles(thumb ? [...stored, { key: thumb }] : stored);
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
    const received = await tx.purchaseBillItem.findMany({ where: { billId: id, received: true }, select: { line: true } });
    if (received.length) {
      const { locationId } = await tx.purchaseBill.findUniqueOrThrow({ where: { id }, select: { locationId: true } });
      // Undo has to take the pieces back out of the place they went into.
      if ((input.locationId ?? null) !== locationId) throw new HttpError(409, "Products were already added into this location. Undo them first to change where the stock goes");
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
    const variantIds = [...new Set((input.items ?? []).map((i) => i.variantId).filter((v): v is number => !!v))];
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
    if (!input.items) return { id };
    const taken = new Set(received.map((r) => r.line));
    const clash = input.items.find((i) => taken.has(i.line));
    if (clash) throw new HttpError(409, `Line ${clash.line} is already in stock. Undo it on the Add products page to change it`);
    await tx.purchaseBillItem.deleteMany({ where: { billId: id, received: false } });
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
  if (await prisma.purchaseBillItem.count({ where: { billId: id, received: true } })) {
    throw new HttpError(409, "Products from this bill are already in stock, so it cannot be read again");
  }
  await prisma.purchaseBill.update({ where: { id }, data: { extractStatus: "PENDING", extractError: null } });
  enqueueExtraction(id);
}

export async function discardBill(id: number, reason: string) {
  const { count } = await prisma.purchaseBill.updateMany({
    where: { id, status: "DRAFT", items: { none: { received: true } } },
    // The number is cleared so a mistaken draft never blocks entering the real bill.
    data: { status: "DISCARDED", discardReason: reason, billNumber: null },
  });
  if (count === 0) {
    const exists = await prisma.purchaseBill.findUnique({ where: { id }, select: { status: true } });
    if (!exists) throw new HttpError(404, "Bill not found");
    if (exists.status === "DRAFT") throw new HttpError(409, "Products from this bill are already in stock. Undo them on the Add products page first");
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

/** The stock-movement note for a bill's lines (same text whether added from the open bill or when it is closed). */
const billNote = (bill: { id: number; billNumber: string | null; supplier: { name: string } | null }) =>
  `Purchase bill ${bill.billNumber ?? `#${bill.id}`}${bill.supplier ? ` from ${bill.supplier.name}` : ""}`.slice(0, 200);

type PostContext = { billId: number; locationId: number; supplierId: number | null; note: string; userId: number };
type PostLine = {
  line: number;
  description: string;
  qty: number;
  variantId: number;
  mrp: number | null;
  sellingPrice: number | null;
  updateMrp: boolean;
  updatePrice: boolean;
};

/**
 * Puts one line's pieces on the shelf: one RECEIVE movement through applyStockChange, the chosen MRP / price update and
 * the dealer's learnt item mapping. Returns the product whose prices changed (its headline needs syncing), if any.
 */
async function postLine(tx: Tx, ctx: PostContext, item: PostLine): Promise<number | null> {
  const { variantId } = item;
  await applyStockChange(tx, {
    variantId,
    locationId: ctx.locationId,
    delta: item.qty,
    reason: "RECEIVE",
    refType: "PURCHASE_BILL",
    refId: ctx.billId,
    note: ctx.note,
    userId: ctx.userId,
  });
  let repriced: number | null = null;
  if (item.updateMrp || item.updatePrice) {
    const v = await tx.productVariant.findUniqueOrThrow({ where: { id: variantId }, select: { mrp: true, price: true, productId: true } });
    const mrp = item.updateMrp && item.mrp != null ? item.mrp : v.mrp;
    const price = item.updatePrice && item.sellingPrice != null ? item.sellingPrice : v.price;
    if (price > mrp) throw new HttpError(400, `Line ${item.line}: selling price cannot be above MRP`);
    await tx.productVariant.update({ where: { id: variantId }, data: { mrp, price } });
    repriced = v.productId;
  }
  if (ctx.supplierId) {
    const key = itemKey(item.description);
    await tx.supplierItemMap.upsert({
      where: { supplierId_key: { supplierId: ctx.supplierId, key } },
      create: { supplierId: ctx.supplierId, key, variantId },
      update: { variantId, timesUsed: { increment: 1 } },
    });
  }
  return repriced;
}

/** Row lock on the bill, so adding, undoing and closing the same bill run one after another. */
async function lockBill(tx: Tx, id: number) {
  await tx.$queryRaw`SELECT id FROM "PurchaseBill" WHERE id = ${id} FOR UPDATE`;
}

/**
 * Closes the bill in one transaction: flips DRAFT → VERIFIED first (a conditional update, so a second close finds
 * nothing to flip and gets 409), checks the bill details, then learns the dealer's column template.
 * Lines added from "Add products" are already in stock and are not posted again. Lines matched to a product on the
 * older bill screen but never received (drafts from before "Add products") are posted now as before, so that work is
 * not lost. Lines read from the bill that nobody added stay on it for reference only.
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
      if (!bill.items.some((i) => i.received || i.variantId)) throw new HttpError(400, "Add at least one product from this bill before closing it");
      const dup = await duplicateOf(tx, bill.supplier.id, bill.billNumber, id);
      if (dup) throw new HttpError(409, `This supplier's bill ${bill.billNumber} is already entered`, { duplicateOf: dup.id });

      const ctx: PostContext = { billId: id, locationId: bill.location.id, supplierId: bill.supplier.id, note: billNote(bill), userId };
      const touchedProducts = new Set<number>();
      for (const item of bill.items) {
        if (item.received || !item.variantId) continue;
        const repriced = await postLine(tx, ctx, { ...item, variantId: item.variantId });
        if (repriced) touchedProducts.add(repriced);
        await tx.purchaseBillItem.update({ where: { id: item.id }, data: { received: true } });
      }
      for (const productId of touchedProducts) await syncProductHeadline(tx, productId);

      // The dealer's column layout, learnt from what the owner confirmed (lines tied to a product) against what was read.
      const stocked = bill.items.filter((i) => i.received || i.variantId);
      const extracted = bill.extracted as unknown as ExtractedJson | null;
      const columns = extracted?.parsed?.columns ?? [];
      if (columns.length >= 3 && extracted?.parsed?.layout !== "arithmetic") {
        const pairs = stocked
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
      return { id, items: stocked.length, units: stocked.reduce((a, i) => a + i.qty, 0), productsRepriced: [...touchedProducts] };
    },
    { timeout: 30_000 },
  );
}

type Entry = Omit<PostLine, "line" | "description"> & { unitCost: number | null; billLine: number | null };

/**
 * "Add products" on an open bill, in one transaction: creates the product (or the new sizes of an existing one), then
 * for each size a received line on the bill (or fills in the bill's read line it came from) and posts its stock at
 * once, with the same movement, price update and dealer mapping as closing the bill.
 */
export async function receiveOnBill(id: number, input: ReceiveInput, userId: number) {
  return withConflicts(() =>
    prisma.$transaction(
      async (tx) => {
        await lockBill(tx, id);
        await draftOrThrow(tx, id);
        const bill = await tx.purchaseBill.findUniqueOrThrow({
          where: { id },
          select: {
            id: true,
            billNumber: true,
            supplierId: true,
            supplier: { select: { name: true } },
            location: { select: { id: true, type: true, active: true } },
            items: { select: { id: true, line: true, description: true, received: true } },
          },
        });
        if (!bill.location || !bill.location.active || bill.location.type === "ONLINE") {
          throw new HttpError(400, "Pick the store room or shop the stock goes into on the bill first");
        }

        const entries: Entry[] = [];
        const touchedProducts = new Set<number>();
        let productId: number;
        if (input.product) {
          productId = await createProductTx(tx, input.product);
          const variants = await tx.productVariant.findMany({ where: { productId }, select: { id: true, sku: true, mrp: true, price: true } });
          const bySku = new Map(variants.map((v) => [v.sku.toUpperCase(), v]));
          for (const s of input.newSizes) {
            const v = bySku.get(s.sku.toUpperCase());
            if (!v) throw new HttpError(400, `Size ${s.sku} is not one of the product's sizes`);
            entries.push({ variantId: v.id, qty: s.qty, unitCost: s.unitCost ?? null, mrp: v.mrp, sellingPrice: v.price, updateMrp: false, updatePrice: false, billLine: s.billLine ?? null });
          }
        } else {
          productId = input.productId!;
          const product = await tx.product.findUnique({ where: { id: productId }, select: { variants: { select: { id: true, mrp: true, price: true } } } });
          if (!product) throw new HttpError(404, "Product not found");
          const own = new Map(product.variants.map((v) => [v.id, v]));
          for (const s of input.sizes) {
            if (s.newSize) {
              const created = await createVariantTx(tx, productId, s.newSize);
              touchedProducts.add(productId);
              entries.push({ variantId: created.id, qty: s.qty, unitCost: s.unitCost ?? null, mrp: s.newSize.mrp, sellingPrice: s.newSize.price, updateMrp: false, updatePrice: false, billLine: s.billLine ?? null });
              continue;
            }
            const v = own.get(s.variantId!);
            if (!v) throw new HttpError(400, "This size does not belong to the product");
            entries.push({
              variantId: v.id,
              qty: s.qty,
              unitCost: s.unitCost ?? null,
              mrp: s.mrp ?? v.mrp,
              sellingPrice: s.sellingPrice ?? v.price,
              updateMrp: s.updateMrp && s.mrp != null,
              updatePrice: s.updatePrice && s.sellingPrice != null,
              billLine: s.billLine ?? null,
            });
          }
        }
        // Same rule as stock imports: a product keeps the first dealer it came from.
        if (bill.supplierId) await tx.product.updateMany({ where: { id: productId, supplierId: null }, data: { supplierId: bill.supplierId } });

        const variants = await tx.productVariant.findMany({
          where: { id: { in: entries.map((e) => e.variantId) } },
          select: { id: true, label: true, product: { select: { name: true } } },
        });
        const names = new Map(variants.map((v) => [v.id, `${v.product.name} ${v.label}`.slice(0, 300)]));
        const byLine = new Map(bill.items.map((i) => [i.line, i]));
        let nextLine = bill.items.reduce((max, i) => Math.max(max, i.line), 0) + 1;
        const ctx: PostContext = { billId: id, locationId: bill.location.id, supplierId: bill.supplierId, note: billNote(bill), userId };
        const itemIds: number[] = [];
        for (const { billLine, unitCost, ...e } of entries) {
          const values = { ...e, unitCost, received: true };
          let line: number;
          let description: string;
          if (billLine) {
            const read = byLine.get(billLine);
            if (!read) throw new HttpError(400, `Line ${billLine} is not on this bill`);
            if (read.received) throw new HttpError(409, `Line ${billLine} of the bill was already added`);
            await tx.purchaseBillItem.update({ where: { id: read.id }, data: values });
            itemIds.push(read.id);
            ({ line, description } = read);
          } else {
            line = nextLine++;
            description = names.get(e.variantId)!;
            itemIds.push((await tx.purchaseBillItem.create({ data: { billId: id, line, description, ...values }, select: { id: true } })).id);
          }
          const repriced = await postLine(tx, ctx, { ...e, line, description });
          if (repriced) touchedProducts.add(repriced);
        }
        for (const touched of touchedProducts) await syncProductHeadline(tx, touched);
        return { productId, created: !!input.product, itemIds, units: entries.reduce((a, e) => a + e.qty, 0) };
      },
      { timeout: 30_000 },
    ),
  );
}

/**
 * Takes one added line back off the shelf while the bill is still open: a negative RECEIVE movement (so "stock added"
 * nets out), the dealer mapping it taught is unlearnt, and the line is removed (or, if it was read from the bill, kept
 * as an unlinked reference line). A product created for it stays in Products; MRP / price changes are not undone.
 */
export async function undoReceived(id: number, itemId: number, userId: number) {
  return prisma.$transaction(async (tx) => {
    await lockBill(tx, id);
    const bill = await tx.purchaseBill.findUnique({
      where: { id },
      select: { id: true, status: true, billNumber: true, supplierId: true, locationId: true, extracted: true, supplier: { select: { name: true } } },
    });
    if (!bill) throw new HttpError(404, "Bill not found");
    if (bill.status !== "DRAFT") {
      throw new HttpError(409, bill.status === "VERIFIED" ? "This bill is closed. Correct its stock from Inventory instead" : "This bill was discarded");
    }
    const item = await tx.purchaseBillItem.findFirst({ where: { id: itemId, billId: id }, include: { variant: { select: { productId: true } } } });
    if (!item) throw new HttpError(404, "Line not found");
    if (!item.received || !item.variantId || !bill.locationId) throw new HttpError(409, "This line is not in stock");

    try {
      await applyStockChange(tx, {
        variantId: item.variantId,
        locationId: bill.locationId,
        delta: -item.qty,
        reason: "RECEIVE",
        refType: "PURCHASE_BILL",
        refId: id,
        note: `Undo: ${billNote(bill)}`.slice(0, 200),
        userId,
      });
    } catch (err) {
      if (err instanceof HttpError && err.status === 409) {
        throw new HttpError(409, "Some of these pieces were already sold or moved, so this line cannot be undone");
      }
      throw err;
    }

    if (bill.supplierId) {
      const where = { supplierId_key: { supplierId: bill.supplierId, key: itemKey(item.description) } };
      const map = await tx.supplierItemMap.findUnique({ where, select: { variantId: true, timesUsed: true } });
      if (map?.variantId === item.variantId) {
        if (map.timesUsed > 1) await tx.supplierItemMap.update({ where, data: { timesUsed: { decrement: 1 } } });
        else await tx.supplierItemMap.delete({ where });
      }
    }

    const extracted = bill.extracted as unknown as ExtractedJson | null;
    const readFromBill = !!extracted?.rows?.[item.line];
    if (readFromBill) {
      await tx.purchaseBillItem.update({ where: { id: itemId }, data: { received: false, variantId: null, updateMrp: false, updatePrice: false } });
    } else {
      await tx.purchaseBillItem.delete({ where: { id: itemId } });
    }
    return { itemId, productId: item.variant?.productId ?? null, keptAsReadLine: readFromBill };
  });
}
