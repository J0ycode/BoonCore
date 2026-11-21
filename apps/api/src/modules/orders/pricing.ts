import type { Prisma } from "../../generated/prisma/client.js";
import { commerce } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import type { CouponType, OrderStatus } from "../../generated/prisma/enums.js";
import { getCheckoutSettings } from "../admin-settings/service.js";

type Db = Prisma.TransactionClient | typeof prisma;

type CouponRow = {
  id: number;
  code: string;
  type: CouponType;
  value: number;
  minSubtotal: number;
  minQuantity: number;
  maxDiscount: number | null;
  startsAt: Date | null;
  endsAt: Date | null;
  usageLimit: number | null;
  perCustomerLimit: number | null;
  firstOrderOnly: boolean;
  usedCount: number;
  active: boolean;
};

/** What the coupon checks look at: the cart total and item count, and who is buying. */
export type CouponCart = { subtotal: number; itemCount: number; customerId: number };

/** Orders that still hold a coupon use or count as "an earlier order". Cancelled and expired ones gave theirs back. */
export const countedOrderStatuses: OrderStatus[] = ["PENDING_PAYMENT", "PAID", "PACKED", "SHIPPED", "DELIVERED"];

export function deliveryFeeFor(payable: number) {
  const { freeDeliveryThresholdPaise, deliveryFeePaise } = commerce();
  return payable >= freeDeliveryThresholdPaise ? 0 : deliveryFeePaise;
}

export function discountFor(coupon: Pick<CouponRow, "type" | "value" | "maxDiscount">, subtotal: number) {
  if (coupon.type === "FREE_SHIPPING") return 0;
  const raw = coupon.type === "PERCENT" ? Math.floor((subtotal * coupon.value) / 100) : coupon.value;
  return Math.min(raw, coupon.maxDiscount ?? raw, subtotal);
}

const rupees = (paise: number) => `₹${(paise / 100).toFixed(2)}`;

/** Throws 400 with a customer-facing reason when the coupon cannot be applied. */
export async function findApplicableCoupon(db: Db, code: string, cart: CouponCart, now = new Date()) {
  const coupon = (await db.coupon.findUnique({ where: { code: code.trim().toUpperCase() } })) as CouponRow | null;
  if (!coupon || !coupon.active) throw new HttpError(400, "This coupon code is not valid", { reason: "invalid" });
  if (coupon.startsAt && coupon.startsAt > now) {
    throw new HttpError(400, "This coupon is not active yet", { reason: "not_started" });
  }
  if (coupon.endsAt && coupon.endsAt <= now) throw new HttpError(400, "This coupon has expired", { reason: "expired" });
  if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
    throw new HttpError(400, "This coupon has reached its usage limit", { reason: "used_up" });
  }
  if (cart.subtotal < coupon.minSubtotal) {
    throw new HttpError(400, `Add items worth ${rupees(coupon.minSubtotal)} or more to use this coupon`, {
      reason: "min_subtotal",
      minSubtotal: coupon.minSubtotal,
    });
  }
  if (cart.itemCount < coupon.minQuantity) {
    throw new HttpError(400, `Add ${coupon.minQuantity} or more items to your cart to use this coupon`, {
      reason: "min_quantity",
      minQuantity: coupon.minQuantity,
    });
  }
  if (coupon.firstOrderOnly) {
    // Website coupons: an earlier website order makes this not the first. Shop (POS) bills do not count.
    const earlier = await db.order.count({
      where: { customerId: cart.customerId, channel: "ONLINE", status: { in: countedOrderStatuses } },
    });
    if (earlier > 0) throw new HttpError(400, "This coupon is only for your first order", { reason: "first_order" });
  }
  if (coupon.perCustomerLimit !== null) {
    const mine = await db.order.count({
      where: { customerId: cart.customerId, couponId: coupon.id, status: { in: countedOrderStatuses } },
    });
    if (mine >= coupon.perCustomerLimit) {
      const message =
        coupon.perCustomerLimit === 1
          ? "You have already used this coupon"
          : `You have already used this coupon ${coupon.perCustomerLimit} times, the most allowed`;
      throw new HttpError(400, message, { reason: "per_customer" });
    }
  }
  return coupon;
}

/** Prices the customer's DB cart. Client-sent prices are never used. */
/** Only live, non-archived products can be bought on the website. */
const onSale = (p: { isActive: boolean; websiteStatus: string }) => p.isActive && p.websiteStatus === "LIVE";

export async function quoteCart(db: Db, customerId: number, couponCode?: string, giftWrap = false) {
  const rows = await db.cartItem.findMany({
    where: { cart: { customerId } },
    orderBy: { variantId: "asc" },
    select: {
      qty: true,
      variant: {
        select: {
          id: true,
          sku: true,
          label: true,
          price: true,
          mrp: true,
          stock: true,
          product: { select: { id: true, name: true, slug: true, isActive: true, websiteStatus: true } },
        },
      },
    },
  });
  if (rows.length === 0) throw new HttpError(400, "Your cart is empty");

  const problems = rows
    .filter((r) => !onSale(r.variant.product) || r.qty > r.variant.stock)
    .map((r) => ({ variantId: r.variant.id, available: onSale(r.variant.product) ? r.variant.stock : 0 }));
  if (problems.length > 0) throw new HttpError(409, "Some items are no longer available in that quantity", { problems });

  const items = rows.map(({ qty, variant: v }) => ({
    variantId: v.id,
    productId: v.product.id,
    productName: v.product.name,
    slug: v.product.slug,
    variantLabel: v.label,
    sku: v.sku,
    price: v.price,
    mrp: v.mrp,
    qty,
    lineTotal: v.price * qty,
  }));
  const subtotal = items.reduce((sum, i) => sum + i.lineTotal, 0);
  const itemCount = items.reduce((sum, i) => sum + i.qty, 0);
  const coupon = couponCode ? await findApplicableCoupon(db, couponCode, { subtotal, itemCount, customerId }) : null;
  const discount = coupon ? discountFor(coupon, subtotal) : 0;
  const deliveryFee = coupon?.type === "FREE_SHIPPING" ? 0 : deliveryFeeFor(subtotal - discount);
  // Priced from settings on the server; the client only says yes or no.
  const extras = await getCheckoutSettings(db);
  const giftWrapFee = giftWrap ? extras.giftWrapFee : 0;
  return {
    items,
    subtotal,
    discount,
    deliveryFee,
    giftWrap,
    giftWrapFee,
    /** What gift wrap costs if chosen, so checkout can show it before the box is ticked. */
    giftWrapPrice: extras.giftWrapFee,
    deliveryDays: { min: extras.deliveryDaysMin, max: extras.deliveryDaysMax },
    total: subtotal - discount + deliveryFee + giftWrapFee,
    coupon: coupon ? { id: coupon.id, code: coupon.code, type: coupon.type, value: coupon.value } : null,
  };
}
