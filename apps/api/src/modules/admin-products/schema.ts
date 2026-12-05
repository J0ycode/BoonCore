import { z } from "zod";
import { barcodeProblem } from "../../lib/barcode.js";

const paise = z.number().int().min(0).max(100_000_000);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => s || null)
    .nullish();

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-18").refine((d) => {
  // Date.parse rolls 2026-02-31 over to March, so the parsed day must read back as typed.
  const t = Date.parse(`${d}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(d);
}, "Not a valid date");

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
  websiteStatus: z.enum(["NOT_LISTED", "DRAFT", "LIVE"]).optional(),
  supplierId: z.coerce.number().int().positive().optional(),
  /** Date added (yyyy-mm-dd, India time): the "in stock since" date of a size, else the day the product was created. */
  addedFrom: isoDay.optional(),
  addedTo: isoDay.optional(),
}).refine((q) => !q.addedFrom || !q.addedTo || q.addedFrom <= q.addedTo, { message: "The From date must be on or before the To date", path: ["addedTo"] });

export const variantInput = z
  .object({
    id: z.number().int().positive().optional(),
    /** Empty = generate one ("B" + month + product id). */
    sku: z.string().trim().max(64).default(""),
    label: z.string().trim().min(1).max(60),
    ageBand: z.enum(["NEWBORN", "M0_3", "M3_6", "M6_12", "M12_24", "Y2_4", "Y4_PLUS", "MOM"]).nullish(),
    mrp: paise,
    price: paise,
    barcode: optionalText(48).refine((b) => !b || !barcodeProblem(b), { message: "Barcode is not a valid EAN-13 or Code 128 code" }),
    /** Purchase price; owner/developer only (routes drop it for other roles). Omitted = unchanged, null = cleared. */
    costPrice: paise.nullish(),
    isActive: z.boolean().default(true),
    sortOrder: z.number().int().min(0).max(10_000).default(0),
  })
  .refine((v) => v.price <= v.mrp, { message: "Price cannot be above MRP", path: ["price"] });

export const productBody = z
  .object({
    name: z.string().trim().min(2).max(160),
    /** Omitted by the store system when it leaves the website description untouched. */
    description: z.string().trim().max(10_000).optional(),
    gender: z.enum(["BOY", "GIRL", "UNISEX"]).default("UNISEX"),
    isActive: z.boolean().default(true),
    /** Pieces kept back for the shops; 0 = not applicable (sell the full stock online). Omitted = unchanged (2 on create). */
    websiteReserve: z.number().int().min(0).max(10_000).optional(),
    categoryId: z.number().int().positive().optional(),
    newSubcategory: z.object({ name: z.string().trim().min(2).max(80), parentId: z.number().int().positive() }).optional(),
    /** Website content; omitted by the store system so its edits never clear collections. */
    collectionIds: z.array(z.number().int().positive()).max(50).optional(),
    variants: z.array(variantInput).min(1, "Add at least one variant").max(100),
  })
  .refine((b) => (b.categoryId === undefined) !== (b.newSubcategory === undefined), {
    message: "Pick a category or create a subcategory",
    path: ["categoryId"],
  })
  .refine((b) => {
    const typed = b.variants.flatMap((v) => (v.sku ? [v.sku.toUpperCase()] : []));
    return new Set(typed).size === typed.length;
  }, {
    message: "SKUs must be unique",
    path: ["variants"],
  });

export type ProductInput = z.infer<typeof productBody>;

export const imageOrderBody = z.object({ imageIds: z.array(z.number().int().positive()).min(1).max(10) });

export const imageAltBody = z.object({ alt: z.string().trim().max(200).default("") });

export const websiteStatusValue = z.enum(["NOT_LISTED", "DRAFT", "LIVE"]);

/** Fields owned by the store system. The website admin may not send them. */
export const STORE_ONLY_FIELDS = ["name", "variants", "price", "mrp", "sku", "barcode", "gender", "isActive", "websiteReserve"] as const;

/** Website admin product edit: content only. Sizes, SKUs and prices belong to the store system. */
export const websiteContentBody = z
  .object({
    description: z.string().trim().max(10_000).default(""),
    /** Website category (WebCategory, Product.websiteCategoryId). The store category (categoryId) is never changed from here. */
    websiteCategoryId: z.number().int().positive().optional(),
    newSubcategory: z.object({ name: z.string().trim().min(2).max(80), parentId: z.number().int().positive() }).optional(),
    collectionIds: z.array(z.number().int().positive()).max(50).default([]),
    websiteStatus: websiteStatusValue,
  })
  .strict()
  .refine((b) => (b.websiteCategoryId === undefined) !== (b.newSubcategory === undefined), {
    message: "Pick a website category or create a subcategory",
    path: ["websiteCategoryId"],
  });

export type WebsiteContentInput = z.infer<typeof websiteContentBody>;

/** Going LIVE needs a website category: the product's own, or this one set in the same step. */
export const websiteStatusBody = z.object({ websiteStatus: websiteStatusValue, websiteCategoryId: z.number().int().positive().optional() }).strict();
