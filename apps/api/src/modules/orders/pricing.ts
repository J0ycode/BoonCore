import type { Prisma } from "../../generated/prisma/client.js";
import { commerce } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { getCheckoutSettings } from "../admin-settings/service.js";

type Db = Prisma.TransactionClient | typeof prisma;

type CouponRow = {
  id: number;
  code: string;
  type: "PERCENT" | "FLAT";
  value: number;
  minSubtotal: number;
  maxDiscount: number | null;
  startsAt: Date | null;
  endsAt: Date | null;
  usageLimit: number | null;
  usedCount: number;
  active: boolean;
};

export function deliveryFeeFor(payable: number) {
  const { freeDeliveryThresholdPaise, deliveryFeePaise } = commerce();
  return payable >= freeDeliveryThresholdPaise ? 0 : deliveryFeePaise;
}

export function discountFor(coupon: Pick<CouponRow, "type" | "value" | "maxDiscount">, subtotal: number) {
  const raw = coupon.type === "PERCENT" ? Math.floor((subtotal * coupon.value) / 100) : coupon.value;
  return Math.min(raw, coupon.maxDiscount ?? raw, subtotal);
}

/** Throws 400 with a customer-facing reason when the coupon cannot be applied. */
export async function findApplicableCoupon(db: Db, code: string, subtotal: number, now = new Date()) {
  const coupon = (await db.coupon.findUnique({ where: { code: code.trim().toUpperCase() } })) as CouponRow | null;
  if (!coupon || !coupon.active || (coupon.startsAt && coupon.startsAt > now) || (coupon.endsAt && coupon.endsAt <= now)) {
    throw new HttpError(400, "This coupon is not valid");
  }
  if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
    throw new HttpError(400, "This coupon has reached its usage limit");
  }
  if (subtotal < coupon.minSubtotal) {
    throw new HttpError(400, `Add items worth ₹${(coupon.minSubtotal / 100).toFixed(2)} or more to use this coupon`, {
      minSubtotal: coupon.minSubtotal,
    });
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
  const coupon = couponCode ? await findApplicableCoupon(db, couponCode, subtotal) : null;
  const discount = coupon ? discountFor(coupon, subtotal) : 0;
  const deliveryFee = deliveryFeeFor(subtotal - discount);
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
