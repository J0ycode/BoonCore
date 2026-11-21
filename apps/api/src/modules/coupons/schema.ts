import { z } from "zod";

/** ISO instant with offset (the admin sends IST as +05:30); null clears it. */
const instant = z.iso
  .datetime({ offset: true })
  .transform((s) => new Date(s))
  .nullish()
  .transform((d) => d ?? null);
const limit = z.number().int().positive().max(1_000_000).nullish().transform((n) => n ?? null);

export const couponStatuses = ["active", "scheduled", "expired", "disabled"] as const;
export type CouponStatus = (typeof couponStatuses)[number];

/** Field rules here; rules across fields (type vs value, dates) are in the service so they get readable messages. */
export const couponBody = z.object({
  code: z
    .string()
    .trim()
    .min(3, "The code needs at least 3 characters")
    .max(40)
    .regex(/^[A-Za-z0-9_-]+$/, "Use letters, numbers, - and _ only")
    .transform((s) => s.toUpperCase()),
  type: z.enum(["PERCENT", "FLAT", "FREE_SHIPPING"]),
  /** Whole percent for PERCENT, paise for FLAT, ignored for FREE_SHIPPING. */
  value: z.number().int().min(0).max(100_000_000).default(0),
  minRequirement: z.enum(["NONE", "SUBTOTAL", "QUANTITY"]).default("NONE"),
  minSubtotal: z.number().int().min(0).max(100_000_000).default(0),
  minQuantity: z.number().int().min(0).max(1_000).default(0),
  /** PERCENT only: the most it takes off, in paise. */
  maxDiscount: limit,
  firstOrderOnly: z.boolean().default(false),
  usageLimit: limit,
  perCustomerLimit: limit,
  startsAt: instant,
  endsAt: instant,
  active: z.boolean().default(true),
  note: z
    .string()
    .trim()
    .max(500)
    .nullish()
    .transform((s) => s || null),
});
export type CouponBody = z.infer<typeof couponBody>;

export const couponListQuery = z.object({
  q: z.string().trim().max(60).optional(),
  status: z.enum(couponStatuses).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

export const idParam = z.object({ id: z.coerce.number().int().positive() });
