import { randomUUID } from "node:crypto";
import type { Prisma } from "../../generated/prisma/client.js";
import type { OrderStatus } from "../../generated/prisma/enums.js";
import { cashfreeConfig, commerce } from "../../lib/config.js";
import { webOrderKey, webOrderNo } from "../../lib/orderNumbers.js";
import { prisma } from "../../lib/prisma.js";
import { nextNumber } from "../../lib/sequence.js";
import { returnOnlineStock, takeOnlineStock } from "../../lib/stock.js";
import { HttpError } from "../../middleware/error.js";
import { addItemsToCart } from "../account/cart.js";
import { CREDIT_VALUE, maxRedeemable } from "../credits/calc.js";
import { earnCredits, lockedBalance, redeemCredits, restoreRedeemed } from "../credits/service.js";
import { logSystemActivity } from "../activity/log.js";
import { cashfreeApi, CashfreeError, MIN_ORDER_EXPIRY_MINUTES, requireCashfree } from "../payments/cashfree.js";
import { quoteCart } from "./pricing.js";
import { createRefundTask, notifyRefundTask } from "../refunds/service.js";
import { notifyInBackground, notifyOrderPaid } from "../security/notify.js";
import { notifyOrderPicks } from "../stock-requests/notify.js";

const unavailable = (variantId: number) =>
  new HttpError(409, "Some items are no longer available in that quantity", { problems: [{ variantId }] });

export async function checkout(
  customerId: number,
  addressId: number,
  couponCode?: string,
  gift: { giftWrap?: boolean; giftNote?: string } = {},
  opts: { useCredits?: boolean; session?: string } = {},
) {
  const cf = requireCashfree();
  const address = await prisma.address.findFirst({ where: { id: addressId, customerId } });
  if (!address) throw new HttpError(404, "Address not found");

  const order = await prisma.$transaction(async (tx) => {
    // Serialises checkouts of one customer so a double submit cannot order the same cart twice.
    await tx.$queryRaw`SELECT id FROM "Cart" WHERE "customerId" = ${customerId} FOR UPDATE`;
    const quote = await quoteCart(tx, customerId, couponCode, gift.giftWrap ?? false);

    if (quote.coupon) {
      const claimed = await tx.$executeRaw`
        UPDATE "Coupon" SET "usedCount" = "usedCount" + 1
        WHERE id = ${quote.coupon.id} AND active AND ("usageLimit" IS NULL OR "usedCount" < "usageLimit")`;
      if (claimed === 0) throw new HttpError(400, "This coupon has reached its usage limit");
    }

    const now = new Date();
    // Boon Credits on the bill before credits (Rs 2000+), as many as the locked balance and the bill allow.
    const credits = opts.useCredits ? maxRedeemable(await lockedBalance(tx, customerId, now), quote.total) : 0;
    const creditDiscount = credits * CREDIT_VALUE;
    const total = quote.total - creditDiscount;
    const holdMinutes = Math.max(commerce().reservationMinutes, MIN_ORDER_EXPIRY_MINUTES);
    const created = await tx.order.create({
      data: {
        orderNo: `TMP-${randomUUID()}`,
        customerId,
        loginSessionId: opts.session ?? null,
        shipName: address.name,
        shipPhone: address.phone,
        shipLine1: address.line1,
        shipLine2: address.line2,
        shipLandmark: address.landmark,
        shipCity: address.city,
        shipState: address.state,
        shipPincode: address.pincode,
        subtotal: quote.subtotal,
        discount: quote.discount,
        deliveryFee: quote.deliveryFee,
        giftWrap: quote.giftWrap,
        giftWrapFee: quote.giftWrapFee,
        giftNote: quote.giftWrap ? (gift.giftNote ?? null) : null,
        total,
        creditsRedeemed: credits,
        creditDiscount,
        couponCode: quote.coupon?.code ?? null,
        couponId: quote.coupon?.id ?? null,
        // Same instant as the Cashfree order expiry, so a payment can never land after the stock is released.
        reservedUntil: new Date(now.getTime() + holdMinutes * 60_000),
        items: {
          create: quote.items.map((i) => ({
            variantId: i.variantId,
            productId: i.productId,
            productName: i.productName,
            variantLabel: i.variantLabel,
            sku: i.sku,
            price: i.price,
            mrp: i.mrp,
            qty: i.qty,
          })),
        },
        events: { create: { status: "PENDING_PAYMENT" } },
      },
      select: { id: true },
    });
    await redeemCredits(tx, { customerId, orderId: created.id, credits }, now);
    // Takes real stock from the physical locations under row locks (quote items are in variant order, so locks are
    // taken in a consistent order), re-checking pooled availability so concurrent checkouts cannot oversell.
    const lines = await tx.orderItem.findMany({ where: { orderId: created.id }, select: { id: true, variantId: true } });
    for (const item of quote.items) {
      const picks = await takeOnlineStock(tx, { variantId: item.variantId, qty: item.qty, orderId: created.id });
      if (!picks) throw unavailable(item.variantId);
      const line = lines.find((l) => l.variantId === item.variantId);
      if (line) await tx.orderItem.update({ where: { id: line.id }, data: { pickFrom: picks } });
    }
    // BBW26-00001: a per-year (IST) counter, taken last so a sold-out cart does not use up a number.
    const orderNo = webOrderNo(await nextNumber(tx, webOrderKey(now)), now);
    const updated = await tx.order.update({
      where: { id: created.id },
      data: { orderNo, payments: { create: { providerOrderId: orderNo, amount: total } } },
      select: { id: true, orderNo: true, total: true, reservedUntil: true },
    });
    await tx.cartItem.deleteMany({ where: { cart: { customerId } } });
    return updated;
  });

  const customer = await prisma.customer.findUniqueOrThrow({
    where: { id: customerId },
    select: { id: true, name: true, phone: true, email: true },
  });
  try {
    const cfOrder = await cashfreeApi.createOrder({
      orderId: order.orderNo,
      amountPaise: order.total,
      expiresAt: order.reservedUntil!,
      // Google and email-code accounts may have no phone yet; Cashfree needs one, so the delivery phone stands in.
      customer: { ...customer, phone: customer.phone ?? address.phone },
    });
    if (!cfOrder.payment_session_id) throw new Error("Cashfree response had no payment_session_id");
    await prisma.payment.update({
      where: { providerOrderId: order.orderNo },
      data: { paymentSessionId: cfOrder.payment_session_id },
    });
    return { orderNo: order.orderNo, paymentSessionId: cfOrder.payment_session_id, cashfreeEnv: cf.env };
  } catch (err) {
    console.error(`[checkout] Cashfree order creation failed for ${order.orderNo}`, err);
    await releaseOrder(order.id, "CANCELLED");
    throw new HttpError(502, "Could not start payment, please try again");
  }
}

/**
 * Moves a still-pending order to CANCELLED/EXPIRED, returns its stock and coupon use, and puts its items back in the
 * customer's cart. A second call is a no-op.
 */
export async function releaseOrder(orderId: number, to: Extract<OrderStatus, "CANCELLED" | "EXPIRED">) {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.order.updateMany({
      where: { id: orderId, status: "PENDING_PAYMENT" },
      data: { status: to, reservedUntil: null },
    });
    if (count === 0) return false;
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        customerId: true,
        couponId: true,
        items: { select: { variantId: true, qty: true }, orderBy: { variantId: "asc" } },
      },
    });
    for (const item of order.items) {
      if (item.variantId) {
        await returnOnlineStock(tx, {
          variantId: item.variantId,
          qty: item.qty,
          orderId,
          reason: "ONLINE_RELEASE",
          refType: "order",
        });
      }
    }
    if (order.couponId) {
      await tx.coupon.updateMany({
        where: { id: order.couponId, usedCount: { gt: 0 } },
        data: { usedCount: { decrement: 1 } },
      });
    }
    // After the restock so the cart quantities are clamped against the stock just returned.
    const restorable = order.items.flatMap((i) => (i.variantId ? [{ variantId: i.variantId, qty: i.qty }] : []));
    await addItemsToCart(tx, order.customerId, restorable);
    await restoreRedeemed(tx, orderId);
    await tx.orderStatusEvent.create({ data: { orderId, status: to } });
    return true;
  });
}

/** Returns the open Cashfree session of a pending order so the customer can pay again before the hold runs out. */
export async function retryPayment(customerId: number, orderNo: string) {
  const cf = requireCashfree();
  // Ownership: only the customer's own order is found; anyone else gets the same 404 as a missing order.
  const order = await prisma.order.findFirst({
    where: { orderNo, customerId },
    select: { status: true, reservedUntil: true, total: true, payments: { where: { providerOrderId: orderNo }, select: { amount: true } } },
  });
  if (!order) throw new HttpError(404, "Order not found");
  const mismatch = new HttpError(409, "The amount of this order does not match its payment. Please contact us.");
  if (order.payments[0]?.amount !== order.total) throw mismatch;
  const closed = new HttpError(409, "This order can no longer be paid. Its items are back in your cart.");
  if (order.status !== "PENDING_PAYMENT") {
    throw order.status === "CANCELLED" || order.status === "EXPIRED" ? closed : new HttpError(409, "This order is already paid");
  }
  if (!order.reservedUntil || order.reservedUntil.getTime() <= Date.now()) throw closed;

  let cfOrder;
  try {
    cfOrder = await cashfreeApi.getOrder(orderNo);
  } catch (err) {
    if (err instanceof CashfreeError && err.status === 404) throw closed;
    console.error(`[payments] retry lookup failed for ${orderNo}`, err);
    throw new HttpError(502, "Could not reach the payment gateway, please try again");
  }
  if (cfOrder.order_status === "PAID") {
    await syncPaymentStatus(orderNo);
    throw new HttpError(409, "This order is already paid");
  }
  if (cfOrder.order_status !== "ACTIVE" || !cfOrder.payment_session_id) throw closed;
  // The gateway must charge exactly the stored total; anything else is never reopened.
  if (Math.round(cfOrder.order_amount * 100) !== order.total) {
    console.error(`[payments] retry amount mismatch for ${orderNo}: gateway ${cfOrder.order_amount}, order ${order.total} paise`);
    throw mismatch;
  }
  return { orderNo, paymentSessionId: cfOrder.payment_session_id, cashfreeEnv: cf.env };
}

export type MarkPaidResult = "paid" | "already" | "mismatch" | "unknown" | "late";

/**
 * Marks an order PAID when the amount matches. Returns "paid" only on the transition so the confirmation
 * is sent once. Payments that land on an already released order are recorded and logged for manual refund.
 */
export async function markOrderPaid(
  tx: Prisma.TransactionClient,
  providerOrderId: string,
  amountPaise: number,
  providerPaymentId: string | null,
  raw?: Prisma.InputJsonValue,
): Promise<MarkPaidResult> {
  const payment = await tx.payment.findUnique({
    where: { providerOrderId },
    select: { id: true, amount: true, order: { select: { id: true, total: true, status: true } } },
  });
  if (!payment) return "unknown";
  if (amountPaise !== payment.amount || amountPaise !== payment.order.total) {
    console.error(`[payments] amount mismatch for ${providerOrderId}: got ${amountPaise}, expected ${payment.order.total}`);
    if (raw !== undefined) await tx.payment.update({ where: { id: payment.id }, data: { rawWebhook: raw } });
    return "mismatch";
  }
  await tx.payment.update({
    where: { id: payment.id },
    data: {
      status: "SUCCESS",
      ...(providerPaymentId ? { providerPaymentId } : {}),
      ...(raw === undefined ? {} : { rawWebhook: raw }),
    },
  });
  const { count } = await tx.order.updateMany({
    where: { id: payment.order.id, status: "PENDING_PAYMENT" },
    data: { status: "PAID", paidAt: new Date(), reservedUntil: null },
  });
  if (count === 1) {
    await tx.orderStatusEvent.create({ data: { orderId: payment.order.id, status: "PAID" } });
    await earnCredits(tx, payment.order.id);
    return "paid";
  }
  if (payment.order.status === "EXPIRED" || payment.order.status === "CANCELLED") {
    console.error(`[payments] payment received for released order ${providerOrderId}; refund or re-fulfil manually`);
    // The owner refunds it by hand; a replayed webhook finds the same dedupe key and adds nothing.
    const task = await createRefundTask(tx, {
      orderId: payment.order.id,
      amount: amountPaise,
      reason: `Payment arrived after the order was ${payment.order.status.toLowerCase()}`,
      source: "LATE_PAYMENT",
      dedupeKey: `late-${payment.id}`,
    });
    notifyRefundTask(task);
    return "late";
  }
  return "already";
}

/** Asks Cashfree about a pending order and records the payment if it went through. Returns true when paid. */
export async function syncPaymentStatus(orderNo: string) {
  let cfOrder;
  try {
    cfOrder = await cashfreeApi.getOrder(orderNo);
  } catch (err) {
    if (err instanceof CashfreeError && err.status === 404) return false;
    throw err;
  }
  if (cfOrder.order_status !== "PAID") return false;
  const result = await prisma.$transaction((tx) => markOrderPaid(tx, orderNo, Math.round(cfOrder.order_amount * 100), null));
  if (result === "paid") {
    notifyInBackground(() => notifyOrderPaid(orderNo));
    notifyInBackground(() => notifyOrderPicks(orderNo));
  }
  return result === "paid" || result === "already";
}

/** Expires unpaid orders past their hold and restocks them. Orders Cashfree reports as PAID are marked paid instead. */
export async function expireStaleOrders(now = new Date()) {
  const stale = await prisma.order.findMany({
    where: { status: "PENDING_PAYMENT", reservedUntil: { lt: now } },
    select: { id: true, orderNo: true },
    orderBy: { id: "asc" },
    take: 200,
  });
  const gateway = cashfreeConfig() !== null;
  let expired = 0;
  for (const order of stale) {
    if (gateway) {
      try {
        if (await syncPaymentStatus(order.orderNo)) continue;
      } catch (err) {
        // Gateway unreachable: retry next tick rather than expire an order that may have been paid.
        console.error(`[expiry] could not check ${order.orderNo}`, err);
        continue;
      }
    }
    if (await releaseOrder(order.id, "EXPIRED")) {
      expired += 1;
      logSystemActivity({
        category: "orders",
        route: "job:order-expiry",
        targetType: "Order",
        targetId: order.orderNo,
        summary: `System expired unpaid order ${order.orderNo} and restocked it`,
      });
    }
  }
  return expired;
}

export function startExpiryJob() {
  const ms = commerce().expiryIntervalSeconds * 1000;
  if (ms === 0) return null;
  const timer = setInterval(() => {
    expireStaleOrders().catch((err) => console.error("[expiry] run failed", err));
  }, ms);
  timer.unref();
  return timer;
}
