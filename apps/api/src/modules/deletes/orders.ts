import type { OrderStatus } from "../../generated/prisma/enums.js";
import { prisma } from "../../lib/prisma.js";
import { applyStockChange, onlineLocationId } from "../../lib/stock.js";
import { HttpError } from "../../middleware/error.js";
import { auditDelete, TX_OPTIONS, type Actor, type Tx } from "./common.js";

/** Stock for these was already put back (cancel restocks, expiry releases), so a delete never restocks them again. */
const STOCK_ALREADY_RETURNED: OrderStatus[] = ["CANCELLED", "EXPIRED"];
const PAID_STATUSES: OrderStatus[] = ["PAID", "PACKED", "SHIPPED", "DELIVERED"];
/** Online orders whose goods are still with us by default; shipped goods are with the customer. */
const RESTOCK_BY_DEFAULT: OrderStatus[] = ["PENDING_PAYMENT", "PAID", "PACKED"];

const orderSelect = {
  id: true,
  orderNo: true,
  status: true,
  channel: true,
  paidAt: true,
  couponId: true,
  createdAt: true,
  items: { select: { variantId: true, qty: true } },
  payments: { select: { provider: true, status: true, amount: true } },
  posSale: { select: { locationId: true, createdAt: true } },
  _count: { select: { posReturns: true } },
} as const;

type LoadedOrder = NonNullable<Awaited<ReturnType<typeof loadOrder>>>;

const loadOrder = (db: Tx | typeof prisma, orderNo: string) => db.order.findUnique({ where: { orderNo }, select: orderSelect });

export const istDay = (at: Date) => new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);

/** Whether deleting needs the order number typed back: anything money was taken for. */
export const isHighImpactOrder = (o: { status: OrderStatus; paidAt: Date | null; posSale: unknown }) =>
  o.posSale !== null || o.paidAt !== null || PAID_STATUSES.includes(o.status);

export type OrderDeleteResult = {
  orderNo: string;
  restocked: boolean;
  /** Paise taken through Cashfree that are not refunded by the delete. 0 when nothing was paid online. */
  unrefundedOnline: number;
  /** POS sale whose shop day was already closed: that Z report no longer matches. */
  dayClosed: boolean;
  warnings: string[];
};

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** Preview shown in the dialog before deleting: defaults and warnings, no changes. */
export async function orderDeletePreview(orderNo: string) {
  const order = await loadOrder(prisma, orderNo);
  if (!order) throw new HttpError(404, "Order not found");
  return describe(prisma, order);
}

async function describe(db: Tx | typeof prisma, order: LoadedOrder) {
  const blocked = await blockedReason(db, order);
  const canRestock = !STOCK_ALREADY_RETURNED.includes(order.status) && order.items.some((i) => i.variantId !== null);
  const restockDefault = canRestock && (order.posSale !== null || RESTOCK_BY_DEFAULT.includes(order.status));
  const unrefundedOnline = order.payments
    .filter((p) => p.provider === "CASHFREE" && p.status === "SUCCESS")
    .reduce((sum, p) => sum + p.amount, 0);
  const dayClosed =
    order.posSale !== null &&
    (await db.posDayClose.count({ where: { locationId: order.posSale.locationId, day: istDay(order.posSale.createdAt) } })) > 0;
  const warnings: string[] = [];
  if (unrefundedOnline > 0) {
    warnings.push(`The ${rupees(unrefundedOnline)} payment is not refunded automatically — refund in Cashfree.`);
  }
  if (dayClosed) warnings.push("That day is already closed at the shop: its Z report will no longer match.");
  return {
    orderNo: order.orderNo,
    status: order.status,
    pos: order.posSale !== null,
    itemCount: order.items.reduce((n, i) => n + i.qty, 0),
    canRestock,
    restockDefault,
    highImpact: isHighImpactOrder(order),
    unrefundedOnline,
    dayClosed,
    blocked,
    warnings,
  };
}

/** Returns are tied to a sale's lines and their own restock; reversing them cleanly is not possible, so those sales stay. */
async function blockedReason(db: Tx | typeof prisma, order: LoadedOrder): Promise<string | null> {
  if (order._count.posReturns > 0) {
    return "This sale has returns recorded against it. Deleting it would leave the returned stock and refunds unexplained.";
  }
  const exchangeFor = await db.posReturn.count({ where: { exchangeOrderId: order.id } });
  if (exchangeFor > 0) return "This bill settled an exchange. Deleting it would leave that return pointing at a missing bill.";
  return null;
}

/**
 * Deletes one order inside the caller's transaction. `restock` undefined means the default for its status.
 * Order rows go child-first so Restrict relations (invoice) never block.
 */
export async function deleteOrderTx(
  tx: Tx,
  orderNo: string,
  opts: { reason: string; restock?: boolean; confirm?: string; skipConfirm?: boolean; via?: string },
  actor: Actor,
): Promise<OrderDeleteResult> {
  const order = await loadOrder(tx, orderNo);
  if (!order) throw new HttpError(404, `Order ${orderNo} not found`);
  const info = await describe(tx, order);
  if (info.blocked) throw new HttpError(409, info.blocked, { blocked: true });
  if (info.highImpact && !opts.skipConfirm && opts.confirm !== order.orderNo) {
    throw new HttpError(400, `Type the order number ${order.orderNo} to confirm`);
  }
  const restock = info.canRestock && (opts.restock ?? info.restockDefault);

  if (restock) {
    const pos = order.posSale;
    const locationId = pos ? pos.locationId : await takenFrom(tx, order.id);
    for (const item of order.items) {
      if (item.variantId === null) continue;
      await applyStockChange(tx, {
        variantId: item.variantId,
        locationId,
        delta: item.qty,
        reason: pos ? "POS_SALE_DELETED" : "ORDER_DELETED",
        refType: "ORDER",
        refId: order.id,
        note: `Deleted ${order.orderNo}`,
        userId: actor.id,
      });
    }
  }
  // Expiry already gave the coupon use back; every other status still holds it.
  if (order.couponId && order.status !== "EXPIRED") {
    await tx.coupon.updateMany({ where: { id: order.couponId, usedCount: { gt: 0 } }, data: { usedCount: { decrement: 1 } } });
  }

  const where = { orderId: order.id };
  await tx.invoice.deleteMany({ where });
  await tx.payment.deleteMany({ where });
  await tx.orderStatusEvent.deleteMany({ where });
  await tx.orderShipment.deleteMany({ where });
  await tx.messageLog.deleteMany({ where });
  await tx.posSale.deleteMany({ where });
  await tx.orderItem.deleteMany({ where });
  await tx.order.delete({ where: { id: order.id } });

  await auditDelete(tx, actor, {
    action: order.posSale ? "pos-sale.delete" : "order.delete",
    targetType: "Order",
    targetId: order.orderNo,
    reason: opts.reason,
    counts: {
      status: order.status,
      lines: order.items.length,
      restocked: restock ? "yes" : "no",
      unrefunded: info.unrefundedOnline,
      ...(opts.via && { via: opts.via }),
    },
  });
  return { orderNo: order.orderNo, restocked: restock, unrefundedOnline: info.unrefundedOnline, dayClosed: info.dayClosed, warnings: info.warnings };
}

/** Online checkout takes stock from WEB and records it against the order; fall back to WEB for older orders. */
async function takenFrom(tx: Tx, orderId: number) {
  const taken = await tx.stockMovement.findFirst({
    where: { refType: "order", refId: orderId, reason: "ONLINE_ORDER" },
    select: { locationId: true },
  });
  return taken?.locationId ?? (await onlineLocationId(tx));
}

export async function deleteOrder(
  orderNo: string,
  opts: { reason: string; restock?: boolean; confirm?: string; posOnly?: boolean },
  actor: Actor,
) {
  return prisma.$transaction(async (tx) => {
    if (opts.posOnly) {
      const sale = await tx.order.findUnique({ where: { orderNo }, select: { posSale: { select: { id: true } } } });
      if (!sale?.posSale) throw new HttpError(404, "Sale not found");
    }
    return deleteOrderTx(tx, orderNo, opts, actor);
  }, TX_OPTIONS);
}

export type BulkItemResult = { key: string; ok: true; result: OrderDeleteResult } | { key: string; ok: false; status: number; error: string };

/** Each order in its own transaction so one blocked order does not undo the rest. */
export async function bulkDeleteOrders(
  orderNos: string[],
  opts: { reason: string; restock?: boolean },
  actor: Actor,
): Promise<BulkItemResult[]> {
  const results: BulkItemResult[] = [];
  for (const orderNo of [...new Set(orderNos)]) {
    try {
      const result = await prisma.$transaction(
        (tx) => deleteOrderTx(tx, orderNo, { ...opts, skipConfirm: true, via: "bulk" }, actor),
        TX_OPTIONS,
      );
      results.push({ key: orderNo, ok: true, result });
    } catch (err) {
      results.push(failure(orderNo, err));
    }
  }
  return results;
}

export function failure(key: string, err: unknown): { key: string; ok: false; status: number; error: string } {
  if (err instanceof HttpError) return { key, ok: false, status: err.status, error: err.message };
  throw err;
}
