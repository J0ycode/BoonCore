import { z } from "zod";
import { indianPhone, personName } from "../../lib/validators.js";

const positiveId = z.coerce.number().int().positive();

export const variantParam = z.object({ variantId: positiveId });
export const productParam = z.object({ productId: positiveId });

export const MAX_QTY = 99;
export const qtyBody = z.object({ qty: z.number().int().min(1).max(MAX_QTY) });

export const mergeBody = z.object({
  items: z
    .array(z.object({ variantId: z.number().int().positive(), qty: z.number().int().min(1).max(MAX_QTY) }))
    .max(100),
});

export const wishlistBody = z.object({ productId: z.number().int().positive() });

const optionalText = z
  .string()
  .trim()
  .max(120)
  .transform((s) => s || null)
  .nullable()
  .optional();

export const addressBody = z.object({
  name: personName,
  phone: indianPhone,
  line1: z.string().trim().min(1).max(120),
  line2: optionalText,
  landmark: optionalText,
  city: z.string().trim().min(1).max(60),
  state: z.string().trim().min(2).max(60),
  pincode: z.string().trim().regex(/^[1-9]\d{5}$/, "Enter a valid 6-digit pincode"),
  isDefault: z.boolean().optional(),
});

export const addressPatch = addressBody.partial();
