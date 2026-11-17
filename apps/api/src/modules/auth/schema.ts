import { z } from "zod";
import { indianPhone, personName } from "../../lib/validators.js";

export const requestOtpBody = z.object({ name: personName, phone: indianPhone });
export const updateMeBody = z
  .object({
    name: personName.optional(),
    email: z.string().trim().toLowerCase().max(254).pipe(z.email()).nullable().optional(),
  })
  .refine((b) => b.name !== undefined || b.email !== undefined, "Nothing to update");
export const verifyOtpBody = z.object({ phone: indianPhone, otp: z.string().regex(/^\d{6}$/) });
const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
export const requestEmailOtpBody = z.object({ email }).strict();
export const verifyEmailOtpBody = z.object({ email, code: z.string().regex(/^\d{6}$/), name: personName.optional() }).strict();
export const googleCallbackQuery = z.object({
  code: z.string().min(1).max(2048).optional(),
  state: z.string().min(1).max(200),
  error: z.string().max(200).optional(),
});
