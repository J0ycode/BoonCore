import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { debitNoteNo } from "./returns.js";
import { HttpError } from "../../middleware/error.js";
import { filesOf, removeBillFiles, storeBillFiles, storeBillThumbnail } from "./files.js";
import type { z } from "zod";
import type { BillInput, supplierBody } from "./schema.js";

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
      returns: {
        orderBy: { id: "desc" },
        select: { id: true, returnDate: true, reason: true, total: true, createdAt: true, createdBy: { select: { id: true, name: true } } },
      },
      items: {
        orderBy: { line: "asc" },
        include: {
          variant: { select: { id: true, sku: true, label: true, mrp: true, price: true, product: { select: { id: true, name: true } } } },
          returnItems: { select: { qty: true } },
        },
      },
    },
  });
  if (!bill) throw new HttpError(404, "Bill not found");
  const { files, supplier, rawText, thumb, folders, items, returns, ...rest } = bill;
  return {
    ...rest,
    items: items.map(({ returnItems, ...item }) => ({ ...item, returnedQty: returnItems.reduce((s, r) => s + r.qty, 0) })),
    returns: returns.map((r) => ({ ...r, number: debitNoteNo(r.id) })),
    hasThumb: thumb !== null,
    folders: folders.map((f) => f.folder),
    rawText,
    supplier: supplier && { id: supplier.id, name: supplier.name, gstin: supplier.gstin, phone: supplier.phone, address: supplier.address },
    files: filesOf(files).map((f, index) => ({ index, mime: f.mime, bytes: f.bytes, name: f.name })),
  };
}

/**
 * Stores the pages and creates the bill. Bills are a filed copy only: they are not read (OCR) and carry no stock
 * location; stock is added from Products, where a bill can be linked.
 */
export async function createBill(files: { buffer: Buffer; originalname: string }[], userId: number) {
  const stored = await storeBillFiles(files);
  const thumb = await storeBillThumbnail(stored[0]).catch(() => null);
  try {
    return await prisma.purchaseBill.create({
      data: {
        files: stored as unknown as Prisma.InputJsonValue,
        pageCount: stored.length,
        thumb,
        uploadedById: userId,
        extractStatus: "DONE",
      },
      select: { id: true, status: true, extractStatus: true },
    });
  } catch (err) {
    await removeBillFiles(thumb ? [...stored, { key: thumb }] : stored);
    throw err;
  }
}

/** A bill typed in by hand: no pages, ready for editing at once. */
export async function createManualBill(userId: number) {
  return prisma.purchaseBill.create({
    data: { files: [] as unknown as Prisma.InputJsonValue, uploadedById: userId, extractStatus: "DONE" },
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

/** Saves the bill's details (supplier, number, date, totals). Its lines are written only by adding stock from Products. */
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
    const billNumber = input.billNumber ? input.billNumber.toUpperCase() : null;
    if (supplierId && billNumber) {
      const dup = await duplicateOf(tx, supplierId, billNumber, id);
      if (dup) throw new HttpError(409, `This supplier's bill ${billNumber} is already entered`, { duplicateOf: dup.id });
    }
    try {
      await tx.purchaseBill.update({
        where: { id },
        data: {
          supplierId,
          billNumber,
          billDate: input.billDate ? new Date(`${input.billDate}T00:00:00Z`) : null,
          subtotal: input.subtotal ?? null,
          tax: input.tax ?? null,
          total: input.total ?? null,
        },
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, `This supplier's bill ${billNumber} is already entered`);
      throw err;
    }
    return { id };
  });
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
    if (exists.status === "DRAFT") throw new HttpError(409, "Stock was added with this bill linked. Undo it from Add product first");
    throw new HttpError(409, exists.status === "VERIFIED" ? "A verified bill cannot be discarded" : "This bill was already discarded");
  }
}
