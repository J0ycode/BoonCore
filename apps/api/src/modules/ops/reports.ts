import { Prisma } from "../../generated/prisma/client.js";
import { istDateStart } from "../../lib/istTime.js";
import { prisma } from "../../lib/prisma.js";
import { SOLD_STATUSES } from "./customers.js";

const DAY_MS = 24 * 3600_000;
const TOP_LIMIT = 20;
const LOW_STOCK_LIMIT = 500;

export type Range = { from: string; to: string; groupBy: "day" | "month" };

/** UTC bounds of the IST date range, `to` inclusive. */
const bounds = (r: Range) => ({ start: istDateStart(r.from), end: new Date(istDateStart(r.to).getTime() + DAY_MS) });

/** SQL filter for sold orders whose sale date (paidAt, else createdAt) falls in the IST range. Expects the orders table aliased "o". */
export function soldInRange(r: Range) {
  const { start, end } = bounds(r);
  const statuses = Prisma.join(SOLD_STATUSES.map((s) => Prisma.sql`${s}::"OrderStatus"`));
  return Prisma.sql`o."status" IN (${statuses}) AND COALESCE(o."paidAt", o."createdAt") >= ${start} AND COALESCE(o."paidAt", o."createdAt") < ${end}`;
}

const num = (v: bigint | number | null) => Number(v ?? 0);

/** Sales per IST day or month and channel, plus POS sales per shop (from PosSale; POS orders without one count as "Unknown shop"). */
export async function salesReport(r: Range) {
  const unit = r.groupBy === "month" ? "month" : "day";
  const fmt = r.groupBy === "month" ? "YYYY-MM" : "YYYY-MM-DD";
  const rows = await prisma.$queryRaw<
    { period: string; channel: "ONLINE" | "POS"; orders: bigint; revenue: bigint; discount: bigint }[]
  >`
    SELECT to_char(date_trunc(${unit}, COALESCE(o."paidAt", o."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata'), ${fmt}) AS "period",
           o."channel"::text AS "channel", COUNT(*) AS "orders", SUM(o."total")::bigint AS "revenue", SUM(o."discount")::bigint AS "discount"
    FROM "Order" o
    WHERE ${soldInRange(r)}
    GROUP BY 1, 2
    ORDER BY 1, 2`;
  const periods = new Map<string, { period: string; online: number; pos: number; revenue: number; orders: number; discount: number }>();
  const byChannel = { ONLINE: { orders: 0, revenue: 0 }, POS: { orders: 0, revenue: 0 } };
  for (const row of rows) {
    const p = periods.get(row.period) ?? { period: row.period, online: 0, pos: 0, revenue: 0, orders: 0, discount: 0 };
    const revenue = num(row.revenue);
    if (row.channel === "POS") p.pos += revenue;
    else p.online += revenue;
    p.revenue += revenue;
    p.orders += num(row.orders);
    p.discount += num(row.discount);
    periods.set(row.period, p);
    byChannel[row.channel].orders += num(row.orders);
    byChannel[row.channel].revenue += revenue;
  }
  const series = [...periods.values()];
  const totals = series.reduce(
    (t, p) => ({ orders: t.orders + p.orders, revenue: t.revenue + p.revenue, discount: t.discount + p.discount }),
    { orders: 0, revenue: 0, discount: 0 },
  );
  const shops = await prisma.$queryRaw<{ locationId: number | null; name: string | null; orders: bigint; revenue: bigint }[]>`
    SELECT ps."locationId", l."name", COUNT(*) AS "orders", SUM(o."total")::bigint AS "revenue"
    FROM "Order" o
    LEFT JOIN "PosSale" ps ON ps."orderId" = o."id"
    LEFT JOIN "Location" l ON l."id" = ps."locationId"
    WHERE ${soldInRange(r)} AND o."channel" = 'POS'::"OrderChannel"
    GROUP BY ps."locationId", l."name"
    ORDER BY 4 DESC`;
  const byLocation = shops.map((l) => ({
    locationId: l.locationId,
    name: l.name ?? "Unknown shop",
    orders: num(l.orders),
    revenue: num(l.revenue),
  }));
  return { range: r, series, byChannel, totals, byLocation };
}

export async function topProducts(r: Range, limit = TOP_LIMIT) {
  const rows = await prisma.$queryRaw<{ productId: number | null; name: string; qty: bigint; revenue: bigint }[]>`
    SELECT i."productId", MAX(i."productName") AS "name", SUM(i."qty")::bigint AS "qty", SUM(i."price" * i."qty")::bigint AS "revenue"
    FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId"
    WHERE ${soldInRange(r)}
    GROUP BY i."productId", CASE WHEN i."productId" IS NULL THEN i."productName" END`;
  const products = rows.map((p) => ({ productId: p.productId, name: p.name, qty: num(p.qty), revenue: num(p.revenue) }));
  return {
    byRevenue: [...products].sort((a, b) => b.revenue - a.revenue).slice(0, limit),
    byQty: [...products].sort((a, b) => b.qty - a.qty).slice(0, limit),
  };
}

/** Line revenue (before order-level discounts) per category. Lines of deleted products are grouped as "Deleted products". */
export async function revenueByCategory(r: Range, limit?: number) {
  const rows = await prisma.$queryRaw<{ categoryId: number | null; name: string | null; qty: bigint; revenue: bigint }[]>`
    SELECT c."id" AS "categoryId", c."name", SUM(i."qty")::bigint AS "qty", SUM(i."price" * i."qty")::bigint AS "revenue"
    FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId"
    LEFT JOIN "Product" p ON p."id" = i."productId"
    LEFT JOIN "Category" c ON c."id" = p."categoryId"
    WHERE ${soldInRange(r)}
    GROUP BY c."id", c."name"
    ORDER BY 4 DESC`;
  return {
    categories: rows.slice(0, limit).map((c) => ({
      categoryId: c.categoryId,
      name: c.name ?? "Deleted products",
      qty: num(c.qty),
      revenue: num(c.revenue),
    })),
  };
}

export async function discountsReport(r: Range) {
  const rows = await prisma.$queryRaw<{ code: string | null; orders: bigint; discount: bigint }[]>`
    SELECT o."couponCode" AS "code", COUNT(*) AS "orders", SUM(o."discount")::bigint AS "discount"
    FROM "Order" o
    WHERE ${soldInRange(r)} AND o."discount" > 0
    GROUP BY o."couponCode"
    ORDER BY 3 DESC`;
  const byCode = rows.map((d) => ({ code: d.code, orders: num(d.orders), discount: num(d.discount) }));
  return {
    totalDiscount: byCode.reduce((s, d) => s + d.discount, 0),
    discountedOrders: byCode.reduce((s, d) => s + d.orders, 0),
    byCode,
  };
}

/** Locator of the "In transit" row: sent transfers have left the sender's level and are not yet in the receiver's. */
export const IN_TRANSIT_ROW = { locationId: 0, name: "In transit", code: "TRANSIT" } as const;

/**
 * Current stock value per location at variant sale price and MRP, and at purchase price where a size has one
 * (owner/developer route), plus one row for stock in sent, not yet received transfers.
 * A level below zero (a shop may bill sizes it shows no stock for) counts as zero, so it cannot cancel out other stock.
 */
export async function stockValue() {
  type Row = { locationId: number; name: string; code: string; units: bigint; value: bigint; mrpValue: bigint; costValue: bigint; costedUnits: bigint };
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT l."id" AS "locationId", l."name", l."code",
           COALESCE(SUM(GREATEST(s."quantity", 0)), 0)::bigint AS "units",
           COALESCE(SUM(GREATEST(s."quantity", 0)::bigint * v."price"), 0)::bigint AS "value",
           COALESCE(SUM(GREATEST(s."quantity", 0)::bigint * v."mrp"), 0)::bigint AS "mrpValue",
           COALESCE(SUM(GREATEST(s."quantity", 0)::bigint * v."costPrice"), 0)::bigint AS "costValue",
           COALESCE(SUM(GREATEST(s."quantity", 0)) FILTER (WHERE v."costPrice" IS NOT NULL), 0)::bigint AS "costedUnits"
    FROM "Location" l
    LEFT JOIN "InventoryLevel" s ON s."locationId" = l."id"
    LEFT JOIN "ProductVariant" v ON v."id" = s."variantId"
    WHERE l."active" = true
    GROUP BY l."id", l."name", l."code"
    ORDER BY l."name"`;
  const [transit] = await prisma.$queryRaw<Omit<Row, "locationId" | "name" | "code">[]>`
    SELECT COALESCE(SUM(i."qty"), 0)::bigint AS "units",
           COALESCE(SUM(i."qty"::bigint * v."price"), 0)::bigint AS "value",
           COALESCE(SUM(i."qty"::bigint * v."mrp"), 0)::bigint AS "mrpValue",
           COALESCE(SUM(i."qty"::bigint * v."costPrice"), 0)::bigint AS "costValue",
           COALESCE(SUM(i."qty") FILTER (WHERE v."costPrice" IS NOT NULL), 0)::bigint AS "costedUnits"
    FROM "StockTransfer" t
    JOIN "StockTransferItem" i ON i."transferId" = t."id"
    JOIN "ProductVariant" v ON v."id" = i."variantId"
    WHERE t."status" = 'SENT'`;
  if (transit && transit.units > 0n) rows.push({ ...IN_TRANSIT_ROW, ...transit });
  return {
    locations: rows.map((l) => ({
      ...l,
      units: num(l.units),
      value: num(l.value),
      mrpValue: num(l.mrpValue),
      costValue: num(l.costValue),
      costedUnits: num(l.costedUnits),
    })),
  };
}

/** Active variants at or below their low-stock threshold, per location. */
export async function lowStock(locationId?: number) {
  const rows = await prisma.inventoryLevel.findMany({
    where: {
      ...(locationId ? { locationId } : {}),
      location: { active: true },
      variant: { isActive: true, product: { isActive: true } },
      quantity: { lte: prisma.inventoryLevel.fields.lowStockThreshold },
    },
    orderBy: [{ locationId: "asc" }, { quantity: "asc" }],
    take: LOW_STOCK_LIMIT,
    select: {
      quantity: true,
      lowStockThreshold: true,
      location: { select: { id: true, name: true, code: true } },
      variant: { select: { id: true, sku: true, label: true, product: { select: { name: true } } } },
    },
  });
  return {
    items: rows.map((r) => ({
      location: r.location,
      variantId: r.variant.id,
      sku: r.variant.sku,
      productName: r.variant.product.name,
      variantLabel: r.variant.label,
      quantity: r.quantity,
      lowStockThreshold: r.lowStockThreshold,
    })),
  };
}
