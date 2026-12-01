import { z } from "zod";
import { billPrefixProblem } from "../../lib/orderNumbers.js";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => s || null)
    .nullish();

const queryBool = z.enum(["true", "false"]).transform((v) => v === "true");
const positiveId = z.number().int().positive();
const queryId = z.coerce.number().int().positive();

export const idParam = z.object({ id: queryId });

const paging = {
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const locationBody = z.object({
  name: z.string().trim().min(1).max(80),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{2,20}$/, "Code is 2-20 letters, digits or dashes"),
  // ONLINE is reserved for the seeded WEB location.
  type: z.enum(["WAREHOUSE", "STORE"]),
  address: optionalText(300),
  phone: optionalText(20),
  /** Public /stores/<slug> page address; empty makes one from name and town for shops. */
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .max(80)
    .refine((s) => s === "" || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s), "Use lowercase letters, digits and single dashes")
    .transform((s) => s || null)
    .nullish(),
  /** Start of the shop's POS bill numbers, e.g. POSB1 gives POSB1-00001. Empty clears it; missing keeps it. */
  billPrefix: z
    .string()
    .trim()
    .toUpperCase()
    .superRefine((s, ctx) => {
      const problem = s === "" ? null : billPrefixProblem(s);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    })
    .transform((s) => s || null)
    .nullish(),
  active: z.boolean().default(true),
});

export const levelsQuery = z.object({
  ...paging,
  locationId: queryId.optional(),
  lowStock: queryBool.optional(),
});

export const lowStockQuery = z.object({ ...paging, locationId: queryId.optional() });

export const thresholdBody = z.object({ lowStockThreshold: z.number().int().min(0).max(100_000) });

const quantity = z.number().int().min(-100_000).max(100_000);

export const adjustBody = z
  .object({
    locationId: positiveId,
    variantId: positiveId,
    delta: quantity.refine((n) => n !== 0, "Change must not be zero").optional(),
    setTo: z.number().int().min(0).max(100_000).optional(),
    reason: z.enum(["RECEIVE", "ADJUST"]),
    note: optionalText(300),
  })
  .refine((b) => (b.delta === undefined) !== (b.setTo === undefined), "Give either delta or setTo")
  .refine((b) => b.reason !== "RECEIVE" || (b.delta !== undefined && b.delta > 0), "Receiving needs a positive delta");

export const movementsQuery = z.object({
  page: paging.page,
  pageSize: paging.pageSize,
  variantId: queryId.optional(),
  locationId: queryId.optional(),
  reason: z
    .enum([
      "RECEIVE",
      "ADJUST",
      "TRANSFER_OUT",
      "TRANSFER_IN",
      "ONLINE_ORDER",
      "ONLINE_RELEASE",
      "POS_SALE",
      "POS_RETURN",
      "ORDER_CANCEL",
      "ORDER_DELETED",
      "POS_SALE_DELETED",
      "POS_SALE_EDIT",
      "STOCK_VERIFICATION",
      "PURCHASE_RETURN",
      "DAMAGED",
    ])
    .optional(),
});

export const variantsQuery = z.object({ q: z.string().trim().min(1).max(100), locationId: queryId.optional() });

export const transfersQuery = z.object({
  ...paging,
  status: z.enum(["DRAFT", "SENT", "RECEIVED", "CANCELLED"]).optional(),
});

const transferItems = z
  .array(z.object({ variantId: positiveId, qty: z.number().int().min(1).max(100_000) }))
  .min(1)
  .max(200)
  .refine((items) => new Set(items.map((i) => i.variantId)).size === items.length, "Each variant may appear once");

/** One destination, kept for existing callers. The draft is not checked against source stock; send is. */
const singleTransferBody = z
  .object({ fromLocationId: positiveId, toLocationId: positiveId, note: optionalText(300), items: transferItems })
  .refine((b) => b.fromLocationId !== b.toLocationId, "Source and destination must differ");

/** One source to one or more destinations: one transfer per destination, all checked against source stock. */
const multiTransferBody = z
  .object({
    fromLocationId: positiveId,
    note: optionalText(300),
    destinations: z
      .array(z.object({ toLocationId: positiveId, items: transferItems }))
      .min(1)
      .max(50),
  })
  .refine((b) => b.destinations.every((d) => d.toLocationId !== b.fromLocationId), "Source and destination must differ")
  .refine((b) => new Set(b.destinations.map((d) => d.toLocationId)).size === b.destinations.length, "Each destination may appear once");

export const transferBody = z.union([multiTransferBody, singleTransferBody]);
