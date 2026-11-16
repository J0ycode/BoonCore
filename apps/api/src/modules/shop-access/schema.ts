import { z } from "zod";

const queryId = z.coerce.number().int().positive();
/** Hours of access: 1-12, or null for today only (until 23:59 IST). */
const hours = z.number().int().min(1).max(12).nullable();

export const idParam = z.object({ id: queryId });

export const requestBody = z.object({
  locationId: z.number().int().positive(),
  note: z.string().trim().min(3, "Give a reason").max(300),
  hours: hours.default(null),
});

/** `hours` left out keeps what was asked for; given, it replaces it (null = today only). */
export const approveBody = z.object({
  hours: hours.optional(),
  note: z
    .string()
    .trim()
    .max(300)
    .transform((s) => s || null)
    .nullish(),
});

export const denyBody = z.object({ reason: z.string().trim().min(3, "Give a reason").max(300) });
export const revokeBody = z.object({
  reason: z
    .string()
    .trim()
    .max(300)
    .transform((s) => s || null)
    .nullish(),
});

export const listQuery = z.object({ view: z.enum(["pending", "active", "history"]).default("pending") });

export type RequestBody = z.infer<typeof requestBody>;
export type ApproveBody = z.infer<typeof approveBody>;
