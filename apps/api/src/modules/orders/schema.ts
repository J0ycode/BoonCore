import { z } from "zod";
import { WEB_ORDER_NO_RE } from "../../lib/orderNumbers.js";
import { indianPhone } from "../../lib/validators.js";

const couponCode = z
  .string()
  .trim()
  .max(40)
  .transform((s) => s.toUpperCase() || undefined)
  .optional();

export const checkoutBody = z.object({
  addressId: z.number().int().positive(),
  couponCode,
  giftWrap: z.boolean().default(false),
  /** Spend as many Boon Credits as the order allows. The server works out how many. */
  useCredits: z.boolean().default(false),
  /** Printed on the packing slip; only kept when gift wrap is chosen. */
  giftNote: z
    .string()
    .trim()
    .max(300)
    .optional()
    .transform((s) => s || undefined),
});

export const orderNo = z
  .string()
  .trim()
  .toUpperCase()
  // BBW26-00001, or the older BB-2026-000123.
  .regex(WEB_ORDER_NO_RE, "Enter a valid order number");

export const orderNoParam = z.object({ orderNo });

export const ordersQuery = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export const trackBody = z.object({ orderNo, phone: indianPhone });
