import { z } from "zod";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => s || null)
    .nullish();

const queryId = z.coerce.number().int().positive();
const ymd = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, "Use YYYY-MM-DD");
/** Calendar month as YYYY-MM. Defaults to the current IST month in the service. */
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM");

export const monthQuery = z.object({ month: month.optional() });

export const checkInBody = z.object({ locationId: z.number().int().positive(), note: optionalText(300) });

export const checkOutBody = z.object({ note: optionalText(300) });

/** Attendance PIN as typed on the kiosk keypad. Only checked when the attendanceRequirePin POS setting is on. */
const pin = z.string().regex(/^\d{4,6}$/, "PIN is 4 to 6 digits").optional();

export const kioskQuery = z.object({ locationId: queryId });

export const kioskCheckInBody = z.object({
  userId: z.number().int().positive(),
  locationId: z.number().int().positive(),
  pin,
  note: optionalText(300),
});

export const kioskCheckOutBody = z.object({ userId: z.number().int().positive(), pin, note: optionalText(300) });

export const pendingQuery = z
  .object({ locationId: queryId.optional(), from: ymd.optional(), to: ymd.optional() })
  .refine((q) => !q.from || !q.to || q.from <= q.to, "from must be on or before to");

export const reviewBody = z.object({
  ids: z
    .array(z.number().int().positive())
    .min(1)
    .max(200)
    .refine((ids) => new Set(ids).size === ids.length, "Each record can be reviewed once"),
  status: z.enum(["APPROVED", "REJECTED"]),
  reviewNote: optionalText(300),
});

export const reportQuery = z.object({
  month: month.optional(),
  locationId: queryId.optional(),
  role: z.enum(["STAFF", "STORE_STAFF"]).optional(),
});

export type ReviewBody = z.infer<typeof reviewBody>;
export type ReportQuery = z.infer<typeof reportQuery>;
export type PendingQuery = z.infer<typeof pendingQuery>;
