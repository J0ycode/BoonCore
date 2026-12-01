import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { allowedLocationIds, assertLocationAllowed, hasFullAccess } from "../../lib/access.js";
import { audit } from "../../lib/audit.js";
import { istDateStart } from "../../lib/istTime.js";
import { prisma } from "../../lib/prisma.js";
import { applyStockChange } from "../../lib/stock.js";
import { HttpError } from "../../middleware/error.js";

/**
 * Damaged products: any staff role records a damaged item at a shop or store room it may use. Each entry takes the
 * stock down through applyStockChange (reason DAMAGED, 409 when there is not enough). The creator may delete an entry
 * within an hour, owners and developers at any time; deleting puts the stock back.
 */
export const damagedRouter = Router();

export const DAMAGE_TYPES = ["TORN", "BROKEN", "STAINED", "EXPIRED", "SUPPLIER_DEFECT", "OTHER"] as const;
const DELETE_WINDOW_MS = 60 * 60 * 1000;
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const createBody = z.object({
  variantId: z.number().int().positive(),
  locationId: z.number().int().positive(),
  qty: z.number().int().min(1).max(10_000),
  type: z.enum(DAMAGE_TYPES),
  note: z.string().trim().max(500).optional(),
});

const listQuery = z.object({
  from: ymd.optional(),
  to: ymd.optional(),
  locationId: z.coerce.number().int().positive().optional(),
  type: z.enum(DAMAGE_TYPES).optional(),
  userId: z.coerce.number().int().positive().optional(),
  q: z.string().trim().max(100).default(""),
});

const stockQuery = z.object({
  variantId: z.coerce.number().int().positive(),
  locationId: z.coerce.number().int().positive(),
});

const idParam = z.object({ id: z.coerce.number().int().positive() });

const entrySelect = {
  id: true,
  qty: true,
  type: true,
  note: true,
  createdAt: true,
  createdById: true,
  location: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  variant: { select: { id: true, sku: true, label: true, costPrice: true, product: { select: { name: true } } } },
} as const;

/** Active shops and store rooms (never the website pool) this user may record damage at. */
damagedRouter.get("/locations", async (req, res) => {
  const ids = await allowedLocationIds(req.staff!, "inventory");
  const items = await prisma.location.findMany({
    where: { active: true, type: { not: "ONLINE" }, ...(ids ? { id: { in: ids } } : {}) },
    orderBy: { name: "asc" },
    select: { id: true, name: true, type: true },
  });
  res.json({ items });
});

damagedRouter.get("/stock", async (req, res) => {
  const { variantId, locationId } = stockQuery.parse(req.query);
  await assertLocationAllowed(req.staff!, locationId, "inventory");
  const level = await prisma.inventoryLevel.findUnique({ where: { variantId_locationId: { variantId, locationId } }, select: { quantity: true } });
  res.json({ quantity: level?.quantity ?? 0 });
});

damagedRouter.get("/", async (req, res) => {
  const query = listQuery.parse(req.query);
  const allowed = await allowedLocationIds(req.staff!, "inventory");
  if (query.locationId) await assertLocationAllowed(req.staff!, query.locationId, "inventory");
  const base: Prisma.DamagedEntryWhereInput = {
    ...(query.locationId ? { locationId: query.locationId } : allowed ? { locationId: { in: allowed } } : {}),
    ...(query.from || query.to
      ? {
          createdAt: {
            ...(query.from ? { gte: istDateStart(query.from) } : {}),
            ...(query.to ? { lt: new Date(istDateStart(query.to).getTime() + 24 * 60 * 60 * 1000) } : {}),
          },
        }
      : {}),
  };
  const where: Prisma.DamagedEntryWhereInput = {
    ...base,
    ...(query.type ? { type: query.type } : {}),
    ...(query.userId ? { createdById: query.userId } : {}),
    ...(query.q
      ? {
          variant: {
            OR: [
              { sku: { contains: query.q, mode: "insensitive" } },
              { barcode: query.q },
              { product: { name: { contains: query.q, mode: "insensitive" } } },
            ],
          },
        }
      : {}),
  };
  const [items, all, staffIds] = await Promise.all([
    prisma.damagedEntry.findMany({ where, orderBy: { id: "desc" }, take: 500, select: entrySelect }),
    prisma.damagedEntry.findMany({ where, select: { qty: true, variant: { select: { costPrice: true } } } }),
    prisma.damagedEntry.findMany({ where: base, distinct: ["createdById"], select: { createdBy: { select: { id: true, name: true } } } }),
  ]);
  const totals = all.reduce(
    (t, e) => ({ qty: t.qty + e.qty, costValue: t.costValue + e.qty * (e.variant.costPrice ?? 0) }),
    { qty: 0, costValue: 0 },
  );
  const canDelete = (e: (typeof items)[number]) =>
    hasFullAccess(req.staff!.role) || (e.createdById === req.staff!.id && Date.now() - e.createdAt.getTime() < DELETE_WINDOW_MS);
  res.json({
    items: items.map((e) => ({ ...e, costValue: e.qty * (e.variant.costPrice ?? 0), canDelete: canDelete(e) })),
    totals: { count: all.length, ...totals },
    staff: staffIds.flatMap((s) => (s.createdBy ? [s.createdBy] : [])),
  });
});

damagedRouter.post("/", async (req, res) => {
  const body = createBody.parse(req.body);
  await assertLocationAllowed(req.staff!, body.locationId, "inventory");
  const userId = req.staff!.id;
  const entry = await prisma.$transaction(async (tx) => {
    const location = await tx.location.findUnique({ where: { id: body.locationId }, select: { active: true, type: true } });
    if (!location || !location.active || location.type === "ONLINE") throw new HttpError(404, "Shop not found");
    const variant = await tx.productVariant.findUnique({ where: { id: body.variantId }, select: { id: true } });
    if (!variant) throw new HttpError(404, "Product not found");
    const created = await tx.damagedEntry.create({
      data: { variantId: body.variantId, locationId: body.locationId, qty: body.qty, type: body.type, note: body.note || null, createdById: userId },
      select: { id: true },
    });
    await applyStockChange(tx, {
      variantId: body.variantId,
      locationId: body.locationId,
      delta: -body.qty,
      reason: "DAMAGED",
      refType: "DAMAGED",
      refId: created.id,
      note: body.note ? `${body.type}: ${body.note}` : body.type,
      userId,
    });
    return tx.damagedEntry.findUniqueOrThrow({ where: { id: created.id }, select: entrySelect });
  });
  await audit(req, { action: "stock.damaged", targetType: "ProductVariant", targetId: body.variantId, fields: ["quantity"] });
  res.locals.activityDetail = `recorded ${body.qty} damaged`;
  res.status(201).json(entry);
});

damagedRouter.delete("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const staff = req.staff!;
  await prisma.$transaction(async (tx) => {
    // Lock the entry so two deletes cannot both put the stock back.
    const rows = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM "DamagedEntry" WHERE id = ${id} FOR UPDATE`;
    if (rows.length === 0) throw new HttpError(404, "Entry not found");
    const entry = await tx.damagedEntry.findUniqueOrThrow({ where: { id } });
    await assertLocationAllowed(staff, entry.locationId, "inventory");
    const own = entry.createdById === staff.id && Date.now() - entry.createdAt.getTime() < DELETE_WINDOW_MS;
    if (!hasFullAccess(staff.role) && !own) throw new HttpError(403, "Only the person who recorded it can delete it, within one hour");
    await applyStockChange(tx, {
      variantId: entry.variantId,
      locationId: entry.locationId,
      delta: entry.qty,
      reason: "DAMAGED",
      refType: "DAMAGED_DELETED",
      refId: entry.id,
      note: "Damaged entry deleted",
      userId: staff.id,
    });
    await tx.damagedEntry.delete({ where: { id } });
  });
  await audit(req, { action: "stock.damaged_deleted", targetType: "DamagedEntry", targetId: id });
  res.status(204).end();
});
