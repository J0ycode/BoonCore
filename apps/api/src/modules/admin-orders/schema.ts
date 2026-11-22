import { z } from "zod";
import { normalizeOrderNo } from "../../lib/orderNumbers.js";
import { TEMPLATE_KEYS } from "../admin-settings/templates.js";

const ORDER_STATUSES = ["PENDING_PAYMENT", "PAID", "PACKED", "SHIPPED", "DELIVERED", "CANCELLED", "EXPIRED"] as const;
const ymd = z.iso.date();
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((s) => s || undefined);

export const listQuery = z.object({
  q: z.string().trim().max(80).optional(),
  status: z.enum(ORDER_STATUSES).optional(),
  channel: z.enum(["ONLINE", "POS"]).optional(),
  from: ymd.optional(),
  to: ymd.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

/** Order numbers are stored upper case, so a typed "bbw26-00001" finds BBW26-00001. */
export const orderNoParam = z.object({ orderNo: z.string().trim().min(1).max(40).transform(normalizeOrderNo) });
export const messageParams = orderNoParam.extend({ key: z.enum(TEMPLATE_KEYS) });

const httpUrl = z
  .url({ protocol: /^https?$/ })
  .max(500);

export const statusBody = z.discriminatedUnion("status", [
  z.object({ status: z.literal("PACKED") }),
  z.object({
    status: z.literal("SHIPPED"),
    courier: z.string().trim().min(1, "Courier is required").max(80),
    trackingNo: optionalText(80),
    trackingUrl: z.union([z.literal("").transform(() => undefined), httpUrl]).optional(),
  }),
  z.object({ status: z.literal("DELIVERED") }),
  z.object({ status: z.literal("CANCELLED"), reason: z.string().trim().min(1, "Cancel reason is required").max(500) }),
]);
export type StatusChange = z.infer<typeof statusBody>;

export const noteBody = z.object({ note: z.string().trim().max(2000) });
