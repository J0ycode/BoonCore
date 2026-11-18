import { Prisma } from "../../generated/prisma/client.js";
import { removeImageFiles } from "../../lib/images.js";
import { prisma } from "../../lib/prisma.js";
import { MAIN_LOCATION_CODE, ONLINE_LOCATION_CODE } from "../../lib/stock.js";
import { HttpError } from "../../middleware/error.js";
import { IMPORT_REF_TYPE } from "../stock-imports/service.js";
import { auditDelete, type Actor } from "./common.js";

/**
 * Opening stock from "Import stock" is not history worth keeping: a product that only has those movements (no sale,
 * transfer or other stock change) can still be deleted, so a wrongly imported product does not have to be archived.
 */
const notImport = { OR: [{ refType: null }, { refType: { not: IMPORT_REF_TYPE } }] };

async function productHistory(id: number) {
  const variants = { variantId: { in: (await prisma.productVariant.findMany({ where: { productId: id }, select: { id: true } })).map((v) => v.id) } };
  const [orderItems, movements, transferItems] = await Promise.all([
    prisma.orderItem.count({ where: { OR: [variants, { productId: id }] } }),
    prisma.stockMovement.count({ where: { ...variants, ...notImport } }),
    prisma.stockTransferItem.count({ where: variants }),
  ]);
  return { orderItems, movements, transferItems };
}

const historyMessage = "This product has sales, stock movements or transfers on record. Archive it instead so that history stays intact.";

export async function productDeletePreview(id: number) {
  const product = await prisma.product.findUnique({ where: { id }, select: { id: true, isActive: true } });
  if (!product) throw new HttpError(404, "Product not found");
  const history = await productHistory(id);
  const blocked = history.orderItems + history.movements + history.transferItems > 0;
  return { id, isActive: product.isActive, history, blocked: blocked ? historyMessage : null, canArchive: product.isActive };
}

/** Hard delete only without history; variants, images, levels, cart lines, wishlist and reviews go by DB cascade. */
export async function deleteProduct(id: number, reason: string, actor: Actor) {
  const keys = await deleteProductRows(id, reason, actor).catch((err: unknown) => {
    // A sale or transfer recorded since the history check keeps its variant (Restrict FK): archive instead.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") throw new HttpError(409, historyMessage, { canArchive: true });
    throw err;
  });
  // Files go after the commit so a rolled-back delete never loses images.
  await Promise.all(keys.map((k) => removeImageFiles(k)));
}

async function deleteProductRows(id: number, reason: string, actor: Actor) {
  return prisma.$transaction(async (tx) => {
    const product = await tx.product.findUnique({ where: { id }, select: { images: { select: { storageKey: true } }, _count: { select: { variants: true } } } });
    if (!product) throw new HttpError(404, "Product not found");
    const history = await productHistory(id);
    if (history.orderItems + history.movements + history.transferItems > 0) {
      throw new HttpError(409, historyMessage, { canArchive: true });
    }
    // Opening-stock movements restrict the variant delete, so they go first. Any other movement (say a sale made since
    // the check) is left alone and still blocks the delete through its foreign key.
    const openingStock = await tx.stockMovement.deleteMany({ where: { variant: { productId: id }, refType: IMPORT_REF_TYPE } });
    await tx.product.delete({ where: { id } });
    await auditDelete(tx, actor, {
      action: "product.delete",
      targetType: "Product",
      targetId: id,
      reason,
      counts: { variants: product._count.variants, images: product.images.length, openingStockMovements: openingStock.count },
    });
    return product.images.map((i) => i.storageKey).filter((k): k is string => Boolean(k));
  });
}

export async function archiveProduct(id: number, reason: string, actor: Actor) {
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.product.updateMany({ where: { id }, data: { isActive: false } });
    if (count === 0) throw new HttpError(404, "Product not found");
    await auditDelete(tx, actor, { action: "product.archive", targetType: "Product", targetId: id, reason });
  });
}

export async function deleteTransfer(id: number, reason: string, actor: Actor) {
  await prisma.$transaction(async (tx) => {
    const transfer = await tx.stockTransfer.findUnique({ where: { id }, select: { number: true, status: true, _count: { select: { items: true } } } });
    if (!transfer) throw new HttpError(404, "Transfer not found");
    if (transfer.status === "SENT" || transfer.status === "RECEIVED") {
      throw new HttpError(409, `A ${transfer.status.toLowerCase()} transfer moved stock and cannot be deleted. Its movements are part of the stock history.`);
    }
    await tx.stockTransfer.delete({ where: { id } });
    await auditDelete(tx, actor, {
      action: "transfer.delete",
      targetType: "StockTransfer",
      targetId: transfer.number,
      reason,
      counts: { status: transfer.status, lines: transfer._count.items },
    });
  });
}

const locationUsage = (id: number) =>
  prisma.location.findUnique({
    where: { id },
    select: {
      code: true,
      active: true,
      _count: { select: { inventory: true, movements: true, transfersOut: true, transfersIn: true, posSales: true, posReturns: true, posDayCloses: true, posDayOpens: true } },
    },
  });

function locationBlock(loc: NonNullable<Awaited<ReturnType<typeof locationUsage>>>): string | null {
  if (loc.code === MAIN_LOCATION_CODE || loc.code === ONLINE_LOCATION_CODE) return "The main store room and the website location are built in and cannot be deleted.";
  const used = Object.values(loc._count).some((n) => n > 0);
  return used ? "This location has stock, movements, transfers or sales on record. Deactivate it instead to keep that history." : null;
}

export async function locationDeletePreview(id: number) {
  const loc = await locationUsage(id);
  if (!loc) throw new HttpError(404, "Location not found");
  return { id, active: loc.active, blocked: locationBlock(loc), canDeactivate: loc.active && loc.code !== MAIN_LOCATION_CODE && loc.code !== ONLINE_LOCATION_CODE };
}

export async function deleteLocation(id: number, reason: string, actor: Actor) {
  await prisma.$transaction(async (tx) => {
    const loc = await locationUsage(id);
    if (!loc) throw new HttpError(404, "Location not found");
    const blocked = locationBlock(loc);
    if (blocked) throw new HttpError(409, blocked, { canDeactivate: loc.active });
    await tx.location.delete({ where: { id } });
    await auditDelete(tx, actor, { action: "location.delete", targetType: "Location", targetId: loc.code, reason });
  });
}
