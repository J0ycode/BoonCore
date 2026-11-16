import { z } from "zod";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => s || null)
    .nullish();

const positiveId = z.number().int().positive();
const queryId = z.coerce.number().int().positive();
const qty = z.number().int().min(1).max(10_000);

export const idParam = z.object({ id: queryId });
export const locationQuery = z.object({ locationId: queryId });

export const shopLevelsQuery = z.object({
  locationId: queryId,
  q: z.string().trim().max(100).optional(),
  categoryId: queryId.optional(),
  lowOnly: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

const requestLines = z
  .array(z.object({ variantId: positiveId, qty }))
  .min(1)
  .max(200)
  .refine((lines) => new Set(lines.map((l) => l.variantId)).size === lines.length, "Each size may appear only once");

/** A shop asks the store for stock. */
export const shopRequestBody = z.object({ locationId: positiveId, lines: requestLines, note: optionalText(500) });

/** The store asks a shop to send stock back to MAIN or on to another shop. */
export const returnRequestBody = z
  .object({ fromLocationId: positiveId, toLocationId: positiveId, lines: requestLines, note: optionalText(500) })
  .refine((b) => b.fromLocationId !== b.toLocationId, "Pick a different destination");

/** Quantities actually sent per request line; 0 leaves a line out. */
const sendLines = z
  .array(z.object({ lineId: positiveId, qty: z.number().int().min(0).max(10_000) }))
  .min(1)
  .max(200);

export const approveBody = z.object({ sourceLocationId: positiveId.optional(), lines: sendLines, note: optionalText(500) });
export const fulfilBody = z.object({ locationId: positiveId, lines: sendLines, note: optionalText(500) });

export const declineBody = z.object({ reason: z.string().trim().min(3, "Give a reason").max(500) });
export const shopDeclineBody = declineBody.extend({ locationId: positiveId });
export const shopActionBody = z.object({ locationId: positiveId });

export const receiveBody = z.object({
  locationId: positiveId,
  lines: z
    .array(z.object({ itemId: positiveId, receivedQty: z.number().int().min(0).max(10_000) }))
    .min(1)
    .max(500),
  note: optionalText(500),
});

export const requestsQuery = z.object({
  type: z.enum(["SHOP_REQUEST", "RETURN_REQUEST"]).optional(),
  status: z.enum(["OPEN", "APPROVED", "PARTIAL", "DECLINED", "CANCELLED", "FULFILLED"]).optional(),
  locationId: queryId.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
