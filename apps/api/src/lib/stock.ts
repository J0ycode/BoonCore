import type { Prisma, StockMovementReason } from "../generated/prisma/client.js";
import { HttpError } from "../middleware/error.js";

/**
 * Stock rules:
 * - InventoryLevel holds the quantity per (variant, location). Every change writes one StockMovement.
 * - All stock is received at the MAIN warehouse and transferred from there to the shops and to the website.
 * - ProductVariant.stock is what the website can sell. It always equals the quantity at the WEB location (type ONLINE),
 *   which holds only the stock transferred to the website. Changing WEB through this helper keeps both in step.
 * - Call these only inside a transaction so the level, the mirror and the movement commit together.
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

/** Applies one stock change. A negative delta fails with 409 instead of taking the level below zero. */
export async function applyStockChange(tx: Tx, change: StockChange): Promise<void> {
  const { variantId, locationId, delta } = change;
  if (delta === 0) return;

  if (delta < 0) {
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

  if (locationId === (await onlineLocationId(tx))) {
    await tx.productVariant.update({ where: { id: variantId }, data: { stock: { increment: delta } } });
  }

  await tx.stockMovement.create({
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
  });
}

/**
 * Records a WEB-location change that the caller already applied to ProductVariant.stock
 * (online checkout and release keep their own conditional update on the variant row).
 */
export async function recordOnlineMirror(tx: Tx, change: Omit<StockChange, "locationId">): Promise<void> {
  const locationId = await onlineLocationId(tx);
  await tx.inventoryLevel.upsert({
    where: { variantId_locationId: { variantId: change.variantId, locationId } },
    create: { variantId: change.variantId, locationId, quantity: Math.max(change.delta, 0) },
    update: { quantity: { increment: change.delta } },
  });
  await tx.stockMovement.create({ data: { ...change, locationId } });
}
