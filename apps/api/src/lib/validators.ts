import { z } from "zod";

/** Accepts 10-digit Indian mobiles with optional +91 / 91 / 0 prefix and normalises to E.164 (+91XXXXXXXXXX). */
export const indianPhone = z
  .string()
  .trim()
  .transform((s) => s.replace(/[\s-]/g, ""))
  .pipe(z.string().regex(/^(?:\+91|91|0)?[6-9]\d{9}$/, "Enter a valid 10-digit Indian mobile number"))
  .transform((s) => `+91${s.slice(-10)}`);

export const personName = z.string().trim().min(1).max(80);

export const idParam = z.object({ id: z.coerce.number().int().positive() });
