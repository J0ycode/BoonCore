import { z } from "zod";
import { istDayStart } from "../../lib/istTime.js";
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
