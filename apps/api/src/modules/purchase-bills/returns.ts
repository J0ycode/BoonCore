import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { audit } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { applyStockChange } from "../../lib/stock.js";
import { HttpError } from "../../middleware/error.js";
import { idParam } from "./schema.js";

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const utcDate = (d: string) => new Date(`${d}T00:00:00Z`);

export const REASONS = ["DAMAGED", "EXPIRED", "WRONG_ITEM", "EXCESS", "OTHER"] as const;

const billLineItem = z.object({ billItemId: z.number().int().positive(), qty: z.number().int().min(1).max(100_000) }).strict();
/** A product not on the bill (or on a return without a bill): cost and tax are entered by hand. */
const extraItem = z
  .object({
    variantId: z.number().int().positive(),
    locationId: z.number().int().positive(),
    qty: z.number().int().min(1).max(100_000),
    unitCost: z.number().int().min(0).max(100_000_000),
    taxPct: z.number().min(0).max(100).default(0),
  })
  .strict();

export const returnBody = z
  .object({
    billId: z.number().int().positive().nullish(),
    supplierId: z.number().int().positive().nullish(),
    returnDate: ymd,
    reason: z.enum(REASONS),
    note: z.string().trim().max(500).transform((s) => s || null).nullish(),
    items: z.array(z.union([billLineItem, extraItem])).min(1, "Pick at least one line").max(200),
  })
  .superRefine((b, ctx) => {
    const billIds = b.items.flatMap((i) => ("billItemId" in i ? [i.billItemId] : []));
    if (new Set(billIds).size !== billIds.length) ctx.addIssue({ code: "custom", path: ["items"], message: "Each line can be listed once" });
    if (!b.billId && billIds.length) ctx.addIssue({ code: "custom", path: ["items"], message: "Bill lines need a bill" });
    if (!b.billId && !b.supplierId) ctx.addIssue({ code: "custom", path: ["supplierId"], message: "Pick a supplier or a bill" });
  });

export const returnsQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
  supplierId: z.coerce.number().int().positive().optional(),
  billId: z.coerce.number().int().positive().optional(),
  billNumber: z.string().trim().max(60).optional(),
  from: ymd.optional(),
  to: ymd.optional(),
});

/** Debit note number shown and printed for a return. */
export const debitNoteNo = (id: number) => `DN-${String(id).padStart(5, "0")}`;

type LineCost = { unitCost: number | null; amount: number | null; qty: number; discountPct: number | null; taxPct: number | null };

/** Value of `qty` units of a bill line at the bill's rate: unit cost less discount (or amount / qty), plus the line's tax. */
export function lineValue(line: LineCost, qty: number) {
  const unit =
    line.unitCost !== null ? line.unitCost * (1 - (line.discountPct ?? 0) / 100) : line.amount !== null && line.qty > 0 ? line.amount / line.qty : 0;
  const subtotal = Math.round(unit * qty);
  const tax = Math.round((subtotal * (line.taxPct ?? 0)) / 100);
  return { subtotal, tax };
}

const returnInclude = {
  bill: { select: { id: true, billNumber: true, billDate: true, total: true } },
  supplier: { select: { id: true, name: true, gstin: true, phone: true, address: true } },
  createdBy: { select: { id: true, name: true } },
  items: {
    orderBy: { id: "asc" },
    select: {
      id: true,
      qty: true,
      subtotal: true,
      tax: true,
      billItemId: true,
      unitCost: true,
      taxPct: true,
      billItem: { select: { line: true, description: true, hsn: true, unitCost: true, taxPct: true } },
      variant: { select: { id: true, sku: true, label: true, product: { select: { name: true } } } },
      location: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.PurchaseReturnInclude;

type ReturnRow = Prisma.PurchaseReturnGetPayload<{ include: typeof returnInclude }>;
const withNumber = (r: ReturnRow) => ({ ...r, number: debitNoteNo(r.id) });

/** Units already returned per bill line. */
export async function returnedByLine(tx: Prisma.TransactionClient, billItemIds: number[]) {
  const rows = await tx.purchaseReturnItem.groupBy({ by: ["billItemId"], where: { billItemId: { in: billItemIds } }, _sum: { qty: true } });
  return new Map(rows.map((r) => [r.billItemId!, r._sum.qty ?? 0]));
}

/** Suggested unit cost (paise, before tax) and tax % for an extra product: its last stocked bill line, else its cost price. */
export async function variantCost(variantId: number) {
  const variant = await prisma.productVariant.findUnique({ where: { id: variantId }, select: { costPrice: true } });
  if (!variant) throw new HttpError(404, "Product not found");
  const last = await prisma.purchaseBillItem.findFirst({
    where: { variantId, received: true, OR: [{ unitCost: { not: null } }, { amount: { not: null } }] },
    orderBy: { id: "desc" },
    select: { unitCost: true, amount: true, qty: true, discountPct: true, taxPct: true },
  });
  if (last) return { unitCost: lineValue(last, 1).subtotal, taxPct: last.taxPct };
  return { unitCost: variant.costPrice, taxPct: null };
}

type Picked = {
  billItemId: number | null;
  variantId: number;
  locationId: number;
  qty: number;
  unitCost: number | null;
  taxPct: number | null;
  subtotal: number;
  tax: number;
};

/**
 * Sends goods back to the dealer: bill lines (at the bill's rate) and/or extra products (at the entered cost). Takes the
 * stock off each line's location (refused when the shelf has fewer), records PURCHASE_RETURN movements and, when linked
 * to a bill, lowers what is owed on it, all in one transaction.
 */
export async function createReturn(input: z.infer<typeof returnBody>, userId: number) {
  return prisma.$transaction(async (tx) => {
    let bill: { id: number; supplierId: number | null; locationId: number | null; billNumber: string | null } | null = null;
    if (input.billId) {
      // Lock the bill so two returns against it cannot both pass the "not more than purchased" check.
      const locked = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM "PurchaseBill" WHERE id = ${input.billId} FOR UPDATE`;
      if (!locked.length) throw new HttpError(404, "Bill not found");
      const found = await tx.purchaseBill.findUniqueOrThrow({
        where: { id: input.billId },
        select: { id: true, status: true, supplierId: true, locationId: true, billNumber: true },
      });
      if (found.status === "DISCARDED") throw new HttpError(409, "This bill was discarded. Nothing can be returned against it.");
      bill = found;
    }
    const supplierId = bill ? bill.supplierId : (input.supplierId ?? null);
    if (!bill && supplierId && !(await tx.supplier.findUnique({ where: { id: supplierId }, select: { id: true } }))) {
      throw new HttpError(404, "Supplier not found");
    }

    const billItems = input.items.flatMap((i) => ("billItemId" in i ? [i] : []));
    const extras = input.items.flatMap((i) => ("variantId" in i ? [i] : []));
    const ids = billItems.map((i) => i.billItemId);
    const lines = bill && ids.length ? await tx.purchaseBillItem.findMany({ where: { id: { in: ids }, billId: bill.id } }) : [];
    if (lines.length !== ids.length) throw new HttpError(400, "A line is not on this bill");
    const byId = new Map(lines.map((l) => [l.id, l]));
    const already = ids.length ? await returnedByLine(tx, ids) : new Map<number, number>();

    const picked: Picked[] = billItems.map(({ billItemId, qty }) => {
      const line = byId.get(billItemId)!;
      if (!line.received || line.variantId === null) throw new HttpError(409, `Line ${line.line} was never added to stock, so it cannot be returned`);
      const locationId = line.locationId ?? bill!.locationId;
      if (locationId === null) throw new HttpError(409, `Line ${line.line} has no stock location`);
      const left = line.qty - (already.get(line.id) ?? 0);
      if (qty > left) throw new HttpError(400, `Line ${line.line}: only ${left} can still be returned`);
      return { billItemId: line.id, qty, locationId, variantId: line.variantId, unitCost: null, taxPct: null, ...lineValue(line, qty) };
    });

    if (extras.length) {
      const variantIds = [...new Set(extras.map((e) => e.variantId))];
      const locationIds = [...new Set(extras.map((e) => e.locationId))];
      const vCount = await tx.productVariant.count({ where: { id: { in: variantIds } } });
      const lCount = await tx.location.count({ where: { id: { in: locationIds } } });
      if (vCount !== variantIds.length) throw new HttpError(400, "A product was not found");
      if (lCount !== locationIds.length) throw new HttpError(400, "A location was not found");
      for (const e of extras) {
        const value = lineValue({ unitCost: e.unitCost, amount: null, qty: e.qty, discountPct: null, taxPct: e.taxPct }, e.qty);
        picked.push({ billItemId: null, variantId: e.variantId, locationId: e.locationId, qty: e.qty, unitCost: e.unitCost, taxPct: e.taxPct, ...value });
      }
    }

    const subtotal = picked.reduce((s, p) => s + p.subtotal, 0);
    const tax = picked.reduce((s, p) => s + p.tax, 0);
    const created = await tx.purchaseReturn.create({
      data: {
        billId: bill?.id ?? null,
        supplierId,
        returnDate: utcDate(input.returnDate),
        reason: input.reason,
        note: input.note ?? null,
        subtotal,
        tax,
        total: subtotal + tax,
        createdById: userId,
      },
      select: { id: true },
    });

    for (const p of picked) {
      const movementId = await applyStockChange(tx, {
        variantId: p.variantId,
        locationId: p.locationId,
        delta: -p.qty,
        reason: "PURCHASE_RETURN",
        refType: "PURCHASE_RETURN",
        refId: created.id,
        note: bill ? `${debitNoteNo(created.id)} · bill ${bill.billNumber ?? bill.id}` : debitNoteNo(created.id),
        userId,
      });
      await tx.purchaseReturnItem.create({
        data: {
          returnId: created.id,
          billItemId: p.billItemId,
          variantId: p.variantId,
          locationId: p.locationId,
          qty: p.qty,
          unitCost: p.unitCost,
          taxPct: p.taxPct,
          subtotal: p.subtotal,
          tax: p.tax,
          movementId,
        },
      });
    }
    if (bill) await tx.purchaseBill.update({ where: { id: bill.id }, data: { returnedTotal: { increment: subtotal + tax } } });

    return withNumber(await tx.purchaseReturn.findUniqueOrThrow({ where: { id: created.id }, include: returnInclude }));
  });
}

export async function getReturn(id: number) {
  const r = await prisma.purchaseReturn.findUnique({ where: { id }, include: returnInclude });
  if (!r) throw new HttpError(404, "Return not found");
  return withNumber(r);
}

export async function listReturns(f: z.infer<typeof returnsQuery>) {
  const where: Prisma.PurchaseReturnWhereInput = {
    ...(f.supplierId && { supplierId: f.supplierId }),
    ...(f.billId && { billId: f.billId }),
    ...(f.billNumber && { bill: { billNumber: { contains: f.billNumber, mode: "insensitive" } } }),
    ...((f.from || f.to) && { returnDate: { ...(f.from && { gte: utcDate(f.from) }), ...(f.to && { lte: utcDate(f.to) }) } }),
  };
  const [items, total] = await Promise.all([
    prisma.purchaseReturn.findMany({ where, include: returnInclude, orderBy: [{ returnDate: "desc" }, { id: "desc" }], skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
    prisma.purchaseReturn.count({ where }),
  ]);
  return { items: items.map(withNumber), total, page: f.page, pageSize: f.pageSize };
}

/** Purchase returns, mounted at /api/admin/purchase-returns with the same roles as purchase bills (see app.ts). */
export const purchaseReturnsRouter = Router();

purchaseReturnsRouter.get("/", async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(await listReturns(returnsQuery.parse(req.query)));
});

purchaseReturnsRouter.post("/", async (req, res) => {
  const ret = await createReturn(returnBody.parse(req.body), req.staff!.id);
  await audit(req, {
    action: "purchase.return_created",
    targetType: "purchase_return",
    targetId: ret.id,
fields: [ret.billId ? `bill:${ret.billId}` : `supplier:${ret.supplierId}`, `total:${ret.total}`],
  });
  res.status(201).json({ return: ret });
});

purchaseReturnsRouter.get("/variant-cost/:id", async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(await variantCost(idParam.parse(req.params).id));
});

purchaseReturnsRouter.get("/:id", async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ return: await getReturn(idParam.parse(req.params).id) });
});
