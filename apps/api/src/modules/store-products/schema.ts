import { z } from "zod";
import { productBody, variantInput } from "../admin-products/schema.js";

const paise = z.number().int().min(0).max(100_000_000);
const receivedQty = z.number().int().min(1).max(100_000);

/**
 * A size of the product being created: `index` (position in `product.variants`) or, if absent, its typed SKU.
 * MRP and price come from that size.
 */
const newProductSize = z
  .object({ index: z.number().int().min(0).max(99).optional(), sku: z.string().trim().max(64).default(""), qty: receivedQty, unitCost: paise.nullish() })
  .refine((s) => s.index !== undefined || s.sku !== "", { message: "Pick the size received", path: ["index"] });

/** A size of an existing product (`variantId`) or one added now (`newSize`), with an optional MRP / price update. */
const existingProductSize = z
  .object({
    variantId: z.number().int().positive().optional(),
    newSize: variantInput.optional(),
    qty: receivedQty,
    unitCost: paise.nullish(),
    mrp: paise.nullish(),
    sellingPrice: paise.nullish(),
    updateMrp: z.boolean().default(false),
    updatePrice: z.boolean().default(false),
  })
  .refine((s) => (s.variantId === undefined) !== (s.newSize === undefined), { message: "Pick a size or add a new one", path: ["variantId"] });

/**
 * Add product: create a product (`product`) or restock one (`productId`), putting each size's pieces into `locationId`
 * at once. `billId` optionally links a saved purchase bill (each size becomes a line on it).
 */
export const receiveBody = z
  .object({
    locationId: z.number().int().positive(),
    billId: z.number().int().positive().optional(),
    product: productBody.optional(),
    productId: z.number().int().positive().optional(),
    newSizes: z.array(newProductSize).max(100).default([]),
    sizes: z.array(existingProductSize).max(100).default([]),
  })
  .refine((b) => (b.product === undefined) !== (b.productId === undefined), { message: "Create a product or pick an existing one", path: ["productId"] })
  .refine((b) => (b.product ? b.newSizes.length > 0 && b.sizes.length === 0 : b.sizes.length > 0 && b.newSizes.length === 0), {
    message: "Enter the quantity received for at least one size",
    path: ["sizes"],
  })
  .refine((b) => new Set(b.newSizes.map((s) => (s.index !== undefined ? `#${s.index}` : s.sku.toUpperCase()))).size === b.newSizes.length, { message: "Each size can be received once", path: ["newSizes"] })
  .refine(
    (b) => {
      const ids = b.sizes.flatMap((s) => (s.variantId ? [s.variantId] : []));
      return new Set(ids).size === ids.length;
    },
    { message: "Each size can be received once", path: ["sizes"] },
  );

export type ReceiveInput = z.infer<typeof receiveBody>;

export const movementParam = z.object({ movementId: z.coerce.number().int().positive() });

export const categoryBody = z.object({ name: z.string().trim().min(2).max(80) });
