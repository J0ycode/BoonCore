import type { Prisma, StockMovementReason } from "../generated/prisma/client.js";
import { HttpError } from "../middleware/error.js";
import { triggerBackInStock } from "../modules/back-in-stock/service.js";

/**
 * Stock rules:
 * - InventoryLevel holds the quantity per (variant, location). Every change writes one StockMovement.
 * - All stock is received at the MAIN warehouse and transferred from there to the shops.
 * - The website sells pooled stock: per variant, the sum over every active physical location (not ONLINE) minus the
 *   product's websiteReserve, floored at 0. A level below zero (only a POS sale can do that) counts as 0.
 *   ProductVariant.stock caches that number and is refreshed by every change
 *   made through applyStockChange, so POS sales, transfers and adjustments update the website at once.
 * - Online orders take real stock from a physical location (MAIN first, then the shop with the most) and return it there.
 * - Call these only inside a transaction so the level, the cache and the movement commit together.
 */
export const MAIN_LOCATION_CODE = "MAIN";
export const ONLINE_LOCATION_CODE = "WEB";

type Tx = Prisma.TransactionClient;

export interface StockChange {
  variantId: number;
  locationId: number;
  delta: number;
  reason: StockMovementReason;
  refType?: string;
  refId?: number;
  note?: string;
  userId?: number;
  /** POS_SALE only: the shop may bill a size the system shows no stock for, taking its level below zero. */
  allowNegative?: boolean;
}

export async function mainLocationId(tx: Tx): Promise<number> {
  const main = await tx.location.findUnique({ where: { code: MAIN_LOCATION_CODE }, select: { id: true } });
  if (!main) throw new HttpError(500, "Main store room location is missing");
  return main.id;
}

export async function onlineLocationId(tx: Tx): Promise<number> {
  const online = await tx.location.findUnique({ where: { code: ONLINE_LOCATION_CODE }, select: { id: true } });
  if (!online) throw new HttpError(500, "Website stock location is missing");
  return online.id;
}

/**
 * Applies one stock change. A negative delta fails with 409 instead of taking the level below zero, except for a
 * POS_SALE with allowNegative, which may take the shop's level below zero (the website pool floors each level at 0).
 * Returns the ledger movement's id (null for a zero change, which writes nothing).
 */
export async function applyStockChange(tx: Tx, change: StockChange): Promise<number | null> {
  const { variantId, locationId, delta } = change;
  if (delta === 0) return null;

  if (delta < 0 && change.allowNegative && change.reason === "POS_SALE") {
    // The upsert locks the level row like the conditional decrement; a size with no level row starts at delta.
    await tx.inventoryLevel.upsert({
      where: { variantId_locationId: { variantId, locationId } },
      create: { variantId, locationId, quantity: delta },
      update: { quantity: { increment: delta } },
    });
  } else if (delta < 0) {
    // Conditional decrement: Postgres re-checks the predicate after the row lock, so the level never goes below zero.
    const { count } = await tx.inventoryLevel.updateMany({
      where: { variantId, locationId, quantity: { gte: -delta } },
      data: { quantity: { increment: delta } },
    });
    if (count === 0) throw new HttpError(409, "Not enough stock at this location");
  } else {
    await tx.inventoryLevel.upsert({
      where: { variantId_locationId: { variantId, locationId } },
      create: { variantId, locationId, quantity: delta },
      update: { quantity: { increment: delta } },
    });
  }

  await syncWebsiteStock(tx, [variantId]);

  const movement = await tx.stockMovement.create({
    data: {
      variantId,
      locationId,
      delta,
      reason: change.reason,
      refType: change.refType,
      refId: change.refId,
      note: change.note,
      userId: change.userId,
    },
    select: { id: true },
  });
  return movement.id;
}

/**
 * Recomputes the pooled website quantity (ProductVariant.stock) of these variants. The variant rows are locked first,
 * so the recompute runs on a fresh snapshot and two concurrent stock changes cannot leave a stale number behind.
 * NO KEY UPDATE does not conflict with the key-share locks that new order lines take on the variant.
 */
export async function syncWebsiteStock(tx: Tx, variantIds: number[]): Promise<void> {
  if (variantIds.length === 0) return;
  const ids = [...new Set(variantIds)].sort((a, b) => a - b);
  await tx.$queryRaw`SELECT id FROM "ProductVariant" WHERE id = ANY(${ids}::int[]) ORDER BY id FOR NO KEY UPDATE`;
  await tx.$executeRaw`
    UPDATE "ProductVariant" v SET stock = GREATEST(0, COALESCE((
      SELECT SUM(GREATEST(il.quantity, 0)) FROM "InventoryLevel" il JOIN "Location" l ON l.id = il."locationId"
      WHERE il."variantId" = v.id AND l.type <> 'ONLINE' AND l.active
    ), 0) - p."websiteReserve")
    FROM "Product" p
    WHERE p.id = v."productId" AND v.id = ANY(${ids}::int[])`;
  // Customers waiting on a size that is back on the website get their notice queued in the same transaction.
  await triggerBackInStock(tx, ids);
}

/** Recomputes every variant of a product, e.g. after its websiteReserve changed. */
export async function syncProductWebsiteStock(tx: Tx, productId: number): Promise<void> {
  const variants = await tx.productVariant.findMany({ where: { productId }, select: { id: true } });
  await syncWebsiteStock(tx, variants.map((v) => v.id));
}

/** Recomputes every variant stocked at a location, e.g. after the location was switched on or off. */
export async function syncLocationWebsiteStock(tx: Tx, locationId: number): Promise<void> {
  const levels = await tx.inventoryLevel.findMany({ where: { locationId }, select: { variantId: true } });
  await syncWebsiteStock(tx, levels.map((l) => l.variantId));
}

export type PickLine = { locationId: number; name: string; qty: number };

/**
 * Takes qty of a variant for an online order from physical stock: MAIN first, then the shop with the most stock,
 * split across locations when needed. The level rows are locked, so the availability check (pooled stock minus the
 * reserve) and the decrements cannot race another checkout or a POS sale. Returns where the stock was taken, or null
 * when the website cannot sell that many (nothing is changed then).
 */
export async function takeOnlineStock(
  tx: Tx,
  input: { variantId: number; qty: number; orderId: number; userId?: number },
): Promise<PickLine[] | null> {
  const levels = await tx.$queryRaw<{ locationId: number; name: string; code: string; quantity: number }[]>`
    SELECT il."locationId", l.name, l.code, il.quantity
    FROM "InventoryLevel" il JOIN "Location" l ON l.id = il."locationId"
    WHERE il."variantId" = ${input.variantId} AND l.type <> 'ONLINE' AND l.active
    ORDER BY il.id
    FOR UPDATE OF il`;
  const [{ websiteReserve }] = await tx.$queryRaw<{ websiteReserve: number }[]>`
    SELECT p."websiteReserve" FROM "Product" p JOIN "ProductVariant" v ON v."productId" = p.id WHERE v.id = ${input.variantId}`;
  // A shop level below zero (POS billed stock the system did not show) counts as 0, matching syncWebsiteStock.
  const total = levels.reduce((sum, l) => sum + Math.max(l.quantity, 0), 0);
  if (total - websiteReserve < input.qty) return null;

  const order = [...levels]
    .filter((l) => l.quantity > 0)
    .sort((a, b) => Number(b.code === MAIN_LOCATION_CODE) - Number(a.code === MAIN_LOCATION_CODE) || b.quantity - a.quantity || a.locationId - b.locationId);
  const picks: PickLine[] = [];
  let left = input.qty;
  for (const level of order) {
    if (left === 0) break;
    const take = Math.min(level.quantity, left);
    await applyStockChange(tx, {
      variantId: input.variantId,
      locationId: level.locationId,
      delta: -take,
      reason: "ONLINE_ORDER",
      refType: "order",
      refId: input.orderId,
      userId: input.userId,
    });
    picks.push({ locationId: level.locationId, name: level.name, qty: take });
    left -= take;
  }
  return picks;
}

/**
 * Puts an online order line's stock back where checkout took it, read from the ONLINE_ORDER movements.
 * Orders from before pooled stock took it from WEB; that stock now lives in MAIN, so it returns there.
 */
export async function returnOnlineStock(
  tx: Tx,
  input: { variantId: number; qty: number; orderId: number; reason: StockMovementReason; refType: string; note?: string; userId?: number },
): Promise<void> {
  const taken = await tx.stockMovement.findMany({
    where: { refType: "order", refId: input.orderId, variantId: input.variantId, reason: "ONLINE_ORDER" },
    select: { locationId: true, delta: true, location: { select: { type: true } } },
    orderBy: { id: "asc" },
  });
  const mainId = await mainLocationId(tx);
  const back = new Map<number, number>();
  let left = input.qty;
  for (const m of taken) {
    if (left === 0) break;
    const qty = Math.min(-m.delta, left);
    const to = m.location.type === "ONLINE" ? mainId : m.locationId;
    back.set(to, (back.get(to) ?? 0) + qty);
    left -= qty;
  }
  if (left > 0) back.set(mainId, (back.get(mainId) ?? 0) + left);
  for (const [locationId, qty] of [...back.entries()].sort((a, b) => a[0] - b[0])) {
    await applyStockChange(tx, {
      variantId: input.variantId,
      locationId,
      delta: qty,
      reason: input.reason,
      refType: input.refType,
      refId: input.orderId,
      note: input.note,
      userId: input.userId,
    });
  }
}
