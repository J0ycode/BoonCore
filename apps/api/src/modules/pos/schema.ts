import { z } from "zod";
import { normalizeOrderNo } from "../../lib/orderNumbers.js";
import { indianPhone, personName } from "../../lib/validators.js";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => s || null)
    .nullish();

const positiveId = z.number().int().positive();
const queryId = z.coerce.number().int().positive();
const paise = z.number().int().min(0).max(100_000_000);
const method = z.enum(["CASH", "CARD", "UPI"]);
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const percent = z.number().int().min(0).max(100);
const count = z.number().int().min(0).max(100_000);

/** OWNER/DEVELOPER credentials typed at the till to approve a discount beyond the staff cap. Verified server-side. */
export const approval = z.object({ username: z.string().trim().toLowerCase().min(3).max(64), password: z.string().min(1).max(200) });

/** Bill numbers are stored upper case, so "posb1-00012" finds POSB1-00012. */
export const orderNoParam = z.object({ orderNo: z.string().trim().min(1).max(40).transform(normalizeOrderNo) });

export const searchQuery = z.object({
  locationId: queryId,
  q: z.string().trim().min(1).max(100),
});

export const customerQuery = z.object({ phone: indianPhone });

export const saleBody = z.object({
  locationId: positiveId,
  lines: z
    .array(
      z.object({
        variantId: positiveId,
        qty: z.number().int().min(1).max(999),
        /** Charged price per unit in paise; defaults to MRP and must lie between the selling price and MRP. */
        unitPrice: paise.optional(),
      }),
    )
    .min(1)
    .max(200),
  discount: z
    .object({ type: z.enum(["FLAT", "PERCENT"]), value: paise })
    .refine((d) => d.type === "FLAT" || d.value <= 100, { message: "Percent discount is at most 100" })
    .optional(),
  customer: z.object({ phone: indianPhone, name: personName.optional() }).optional(),
  /** Boon Credits to spend (needs a customer). The server checks the balance, the Rs 2000 minimum and the cap. */
  credits: z.number().int().min(0).max(100_000).optional(),
  payments: z
    .array(z.object({ method, amount: paise.refine((n) => n > 0, "Amount must be positive"), reference: optionalText(80) }))
    .max(5),
  /** Cash handed over; must cover the cash payment. The difference is the change. */
  cashTendered: paise.optional(),
  approval: approval.optional(),
  /** Staff member who helped the customer, picked on the till. Checked server-side: active and not a TEST login. */
  assistedById: positiveId.nullish(),
});

export const returnBody = z.object({
  lines: z
    .array(
      z.object({
        orderItemId: positiveId,
        qty: z.number().int().min(1).max(999),
      }),
    )
    .min(1)
    .max(200),
  /**
   * Returns are exchange only, no refunds. The one exception: the cashier ticks that the items were damaged when bought.
   * Then every line is recorded DAMAGED (not restocked) and whatever the new bill does not use is paid back in cash.
   */
  damaged: z.boolean().default(false),
  /** The cashier ticked that every item is unused and undamaged. Not asked for a damaged-when-bought return. */
  unusedConfirmed: z.boolean().optional(),
  reason: optionalText(200),
  /**
   * Paise of the bill's discount the cashier takes back from this return, from 0 up to what is left of the discount
   * given on the bill (line discounts plus the bill discount, less earlier returns). Checked server-side.
   */
  discountTakeBack: z.number().int().min(0).max(100_000_000).default(0),
}).superRefine((b, ctx) => {
  if (!b.damaged && b.unusedConfirmed !== true) {
    ctx.addIssue({ code: "custom", path: ["unusedConfirmed"], message: "Confirm the items are unused and undamaged" });
  }
  if (b.damaged && (b.reason ?? "").length < 5) {
    ctx.addIssue({ code: "custom", path: ["reason"], message: "Write a short note on the damage (at least 5 characters)" });
  }
});

export const salesQuery = z.object({
  locationId: queryId,
  day: ymd.optional(),
  q: z.string().trim().max(40).optional(),
  method: method.optional(),
  returned: z.enum(["1"]).optional(),
});

/** A bill edit within its 60-minute window: the bill as a whole, at its own shop, plus who billed it. */
export const editSaleBody = saleBody.omit({ locationId: true }).extend({ cashierId: positiveId.optional() });

/** A return plus a new bill in one go; the returned value pays for the new bill first. */
export const exchangeBody = returnBody.and(z.object({ sale: saleBody }));

export const settingsBody = z.object({
  maxLineDiscountPct: percent,
  maxBillDiscountPct: percent,
  roundOff: z.boolean(),
  /** Kiosk attendance needs the person's own PIN. Left out by older clients: saved as off. */
  attendanceRequirePin: z.boolean().default(false),
});

export const locationQuery = z.object({ locationId: queryId });
export const optionalLocationQuery = z.object({ locationId: queryId.optional() });

export const favouritesBody = z.object({
  locationId: positiveId,
  variantIds: z
    .array(positiveId)
    .max(48)
    .refine((ids) => new Set(ids).size === ids.length, "Each product can be a quick item once"),
});

export const dayQuery = z.object({ locationId: queryId, day: ymd.optional() });

/**
 * CARRIED takes the float from the last closed day's counted cash (the client's amount is ignored). MANUAL needs
 * openingFloat, and an overrideReason when it differs from an available carry-over.
 */
export const openBody = z
  .object({
    locationId: positiveId,
    day: ymd.optional(),
    openingFloat: paise.optional(),
    floatSource: z.enum(["CARRIED", "MANUAL"]).default("MANUAL"),
    overrideReason: optionalText(300),
  })
  .refine((b) => b.floatSource === "CARRIED" || b.openingFloat !== undefined, {
    message: "Enter the opening float",
    path: ["openingFloat"],
  });

/** Counted notes by face value in rupees, plus the coin total in paise. */
export const denominations = z.object({
  "500": count,
  "200": count,
  "100": count,
  "50": count,
  "20": count,
  "10": count,
  coins: paise,
});

export const tallyBody = z.object({
  locationId: positiveId,
  day: ymd.optional(),
  note: optionalText(500),
  denominations: denominations.optional(),
});

export type SaleBody = z.infer<typeof saleBody>;
export type ReturnBody = z.infer<typeof returnBody>;
export type SalesQuery = z.infer<typeof salesQuery>;
export type ExchangeBody = z.infer<typeof exchangeBody>;
export type EditSaleBody = z.infer<typeof editSaleBody>;
export type SettingsBody = z.infer<typeof settingsBody>;
export type Denominations = z.infer<typeof denominations>;
export type Approval = z.infer<typeof approval>;
export type OpenBody = z.infer<typeof openBody>;
