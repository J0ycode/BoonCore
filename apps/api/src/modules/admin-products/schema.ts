import { z } from "zod";

const paise = z.number().int().min(0).max(100_000_000);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => s || null)
    .nullish();

const queryBool = z.enum(["true", "false"]).transform((v) => v === "true");

export const idParam = z.object({ id: z.coerce.number().int().positive() });
export const imageParam = z.object({ id: z.coerce.number().int().positive(), imageId: z.coerce.number().int().positive() });

export const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  categoryId: z.coerce.number().int().positive().optional(),
  active: queryBool.optional(),
  lowStock: queryBool.optional(),
});

export const variantInput = z
  .object({
    id: z.number().int().positive().optional(),
    sku: z.string().trim().min(1).max(64),
    label: z.string().trim().min(1).max(60),
    ageBand: z.enum(["NEWBORN", "M0_3", "M3_6", "M6_12", "M12_24", "Y2_4", "Y4_PLUS", "MOM"]).nullish(),
    mrp: paise,
    price: paise,
    barcode: optionalText(64),
    isActive: z.boolean().default(true),
    sortOrder: z.number().int().min(0).max(10_000).default(0),
  })
  .refine((v) => v.price <= v.mrp, { message: "Price cannot be above MRP", path: ["price"] });

export const productBody = z
  .object({
    name: z.string().trim().min(2).max(160),
    description: z.string().trim().max(10_000).default(""),
    gender: z.enum(["BOY", "GIRL", "UNISEX"]).default("UNISEX"),
    isActive: z.boolean().default(true),
    categoryId: z.number().int().positive().optional(),
    newSubcategory: z.object({ name: z.string().trim().min(2).max(80), parentId: z.number().int().positive() }).optional(),
    collectionIds: z.array(z.number().int().positive()).max(50).default([]),
    variants: z.array(variantInput).min(1, "Add at least one variant").max(100),
  })
  .refine((b) => (b.categoryId === undefined) !== (b.newSubcategory === undefined), {
    message: "Pick a category or create a subcategory",
    path: ["categoryId"],
  })
  .refine((b) => new Set(b.variants.map((v) => v.sku.toUpperCase())).size === b.variants.length, {
    message: "SKUs must be unique",
    path: ["variants"],
  });

export type ProductInput = z.infer<typeof productBody>;

export const imageOrderBody = z.object({ imageIds: z.array(z.number().int().positive()).min(1).max(10) });

export const imageAltBody = z.object({ alt: z.string().trim().max(200).default("") });
