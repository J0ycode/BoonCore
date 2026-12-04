import { Prisma } from "../../generated/prisma/client.js";
import { z } from "zod";
import { istDateStart, istDayStart } from "../../lib/istTime.js";
import { prisma } from "../../lib/prisma.js";
import { applyStockChange } from "../../lib/stock.js";
import { HttpError } from "../../middleware/error.js";
import { requireShop } from "./service.js";

/**
 * Stock verification at the till: staff count one size on the shelf and the shop's level is set to that number.
 * Each save is one STOCK_VERIFICATION movement (delta = counted minus system quantity), written even when the count
 * matched (delta 0), so the ledger shows who checked what and when.
 */
export const verifyBody = z.object({
  locationId: z.number().int().positive(),
  variantId: z.number().int().positive(),
  counted: z.number().int().min(0).max(100_000),
});

export const verificationsQuery = z.object({ locationId: z.coerce.number().int().positive() });

const movementSelect = {
  id: true,
  variantId: true,
  delta: true,
  note: true,
  createdAt: true,
  user: { select: { id: true, name: true } },
  variant: { select: { sku: true, label: true, product: { select: { name: true } } } },
} as const;

export async function verifyStock(input: z.infer<typeof verifyBody>, userId: number) {
  const { locationId, variantId, counted } = input;
  return prisma.$transaction(async (tx) => {
    await requireShop(tx, locationId);
    const variant = await tx.productVariant.findUnique({ where: { id: variantId }, select: { id: true } });
    if (!variant) throw new HttpError(404, "Product not found");

    // Lock the level so a sale landing during the save cannot be lost: the difference is taken from the current stock.
    const rows = await tx.$queryRaw<{ quantity: number }[]>`
      SELECT quantity FROM "InventoryLevel"
      WHERE "variantId" = ${variantId} AND "locationId" = ${locationId} FOR UPDATE`;
    const system = rows[0]?.quantity ?? 0;
    const delta = counted - system;
    const note = `Counted ${counted}, system ${system}`;

    let movementId = await applyStockChange(tx, { variantId, locationId, delta, reason: "STOCK_VERIFICATION", refType: "verification", note, userId });
    if (movementId === null) {
      const m = await tx.stockMovement.create({
        data: { variantId, locationId, delta: 0, reason: "STOCK_VERIFICATION", refType: "verification", note, userId },
        select: { id: true },
      });
      movementId = m.id;
    }
    const movement = await tx.stockMovement.findUniqueOrThrow({ where: { id: movementId }, select: movementSelect });
    return { movement, system, counted, delta };
  });
}

/** Today's (IST) verifications at the shop, newest first, so the on-screen list survives a reload. */
export async function listVerifications(locationId: number) {
  await requireShop(prisma, locationId);
  const items = await prisma.stockMovement.findMany({
    where: { locationId, reason: "STOCK_VERIFICATION", createdAt: { gte: istDayStart() } },
    orderBy: { id: "desc" },
    take: 500,
    select: movementSelect,
  });
  return { items };
}

export const verificationItemsQuery = z.object({
  locationId: z.coerce.number().int().positive(),
  since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  status: z.enum(["all", "verified", "unverified", "difference", "matching"]).default("all"),
  q: z.string().trim().max(100).default(""),
  categoryId: z.coerce.number().int().positive().optional(),
  stock: z.enum(["all", "in", "zero", "negative", "low"]).default("all"),
  diff: z.enum(["all", "plus", "minus"]).default("all"),
  sort: z.enum(["name", "quantity", "verified", "difference"]).default("name"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

export const VERIFICATION_PAGE_SIZE = 50;

type ItemRow = {
  variantId: number;
  sku: string;
  barcode: string | null;
  label: string;
  /** MRP in paise; null when not set (the list then shows the selling price). */
  mrp: number | null;
  price: number;
  productName: string;
  categoryName: string;
  quantity: number;
  lowStockThreshold: number;
  delta: number | null;
  verifiedAt: Date | null;
  verifiedBy: string | null;
  total: number;
};

const orderBy: Record<z.infer<typeof verificationItemsQuery>["sort"], Prisma.Sql> = {
  name: Prisma.sql`"productName", "sortOrder", "variantId"`,
  quantity: Prisma.sql`quantity, "productName", "variantId"`,
  verified: Prisma.sql`"verifiedAt" DESC NULLS LAST, "productName", "variantId"`,
  difference: Prisma.sql`ABS(delta) DESC NULLS LAST, "productName", "variantId"`,
};

/**
 * Every active size with its level at the shop, marked verified when it has a STOCK_VERIFICATION movement there since
 * the given IST day (default today). One query for the page (latest count per size via DISTINCT ON), one for the totals.
 */
export async function listVerificationItems(input: z.infer<typeof verificationItemsQuery>) {
  const { locationId, status, q, categoryId, stock, diff, sort, page } = input;
  await requireShop(prisma, locationId);
  const since = input.since ? istDateStart(input.since) : istDayStart();
  if (Number.isNaN(since.getTime())) throw new HttpError(400, "Invalid date");

  const base = Prisma.sql`
    WITH last AS (
      SELECT DISTINCT ON (sm."variantId") sm."variantId", sm.delta, sm."createdAt", u.name AS "userName"
      FROM "StockMovement" sm LEFT JOIN "User" u ON u.id = sm."userId"
      WHERE sm."locationId" = ${locationId} AND sm.reason = 'STOCK_VERIFICATION' AND sm."createdAt" >= ${since}
      ORDER BY sm."variantId", sm.id DESC
    ), items AS (
      SELECT pv.id AS "variantId", pv.sku, pv.barcode, pv.label, pv.mrp, pv.price, pv."sortOrder", p.name AS "productName",
        p."categoryId", c."parentId" AS "categoryParentId", c.name AS "categoryName",
        COALESCE(il.quantity, 0) AS quantity, COALESCE(il."lowStockThreshold", 3) AS "lowStockThreshold",
        last.delta, last."createdAt" AS "verifiedAt", last."userName" AS "verifiedBy"
      FROM "ProductVariant" pv
      JOIN "Product" p ON p.id = pv."productId"
      JOIN "Category" c ON c.id = p."categoryId"
      LEFT JOIN "InventoryLevel" il ON il."variantId" = pv.id AND il."locationId" = ${locationId}
      LEFT JOIN last ON last."variantId" = pv.id
      WHERE pv."isActive" AND p."isActive"
    )`;

  const where: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    where.push(Prisma.sql`("productName" ILIKE ${like} OR sku ILIKE ${like} OR barcode ILIKE ${like} OR label ILIKE ${like})`);
  }
  if (categoryId) where.push(Prisma.sql`("categoryId" = ${categoryId} OR "categoryParentId" = ${categoryId})`);
  if (status === "verified") where.push(Prisma.sql`"verifiedAt" IS NOT NULL`);
  if (status === "unverified") where.push(Prisma.sql`"verifiedAt" IS NULL`);
  if (status === "difference") where.push(Prisma.sql`delta <> 0`);
  if (status === "matching") where.push(Prisma.sql`delta = 0`);
  if (diff === "plus") where.push(Prisma.sql`delta > 0`);
  if (diff === "minus") where.push(Prisma.sql`delta < 0`);
  if (stock === "in") where.push(Prisma.sql`quantity > 0`);
  if (stock === "zero") where.push(Prisma.sql`quantity = 0`);
  if (stock === "negative") where.push(Prisma.sql`quantity < 0`);
  if (stock === "low") where.push(Prisma.sql`quantity > 0 AND quantity <= "lowStockThreshold"`);

  const [rows, sums] = await Promise.all([
    prisma.$queryRaw<ItemRow[]>`${base}
      SELECT "variantId", sku, barcode, label, mrp, price, "productName", "categoryName", quantity, "lowStockThreshold",
        delta, "verifiedAt", "verifiedBy", COUNT(*) OVER()::int AS total
      FROM items WHERE ${Prisma.join(where, " AND ")}
      ORDER BY ${orderBy[sort]}
      LIMIT ${VERIFICATION_PAGE_SIZE} OFFSET ${(page - 1) * VERIFICATION_PAGE_SIZE}`,
    prisma.$queryRaw<{ total: number; verified: number; difference: number }[]>`${base}
      SELECT COUNT(*)::int AS total, COUNT("verifiedAt")::int AS verified, COUNT(*) FILTER (WHERE delta <> 0)::int AS difference
      FROM items`,
  ]);
  const s = sums[0] ?? { total: 0, verified: 0, difference: 0 };
  return {
    items: rows.map(({ total: _total, ...r }) => r),
    total: rows[0]?.total ?? 0,
    page,
    pageSize: VERIFICATION_PAGE_SIZE,
    since: since.toISOString(),
    summary: { total: s.total, verified: s.verified, unverified: s.total - s.verified, difference: s.difference },
  };
}
