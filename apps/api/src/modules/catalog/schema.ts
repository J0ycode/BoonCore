import { z } from "zod";
import { AgeBand, Gender } from "../../generated/prisma/enums.js";

const csv = <T extends z.ZodType<unknown, string>>(item: T) =>
  z
    .string()
    .transform((s) => s.split(",").filter(Boolean))
    .pipe(z.array(item).max(10));

const slug = z.string().regex(/^[a-z0-9-]{1,80}$/);

/** Listing price filter bands, in paise, inclusive. The shop renders these from the facets response. */
export const priceBands = [
  { key: "u500", label: "Under ₹500", max: 49_999 },
  { key: "500-999", label: "₹500 – ₹999", min: 50_000, max: 99_999 },
  { key: "1000-1999", label: "₹1,000 – ₹1,999", min: 100_000, max: 199_999 },
  { key: "2000", label: "₹2,000 & above", min: 200_000 },
] as const;

export type PriceBandKey = (typeof priceBands)[number]["key"];

export const listProductsQuery = z.object({
  category: slug.optional(),
  collection: slug.optional(),
  age: csv(z.enum(AgeBand)).optional(),
  gender: csv(z.enum(Gender)).optional(),
  price: z.enum(priceBands.map((b) => b.key) as [PriceBandKey, ...PriceBandKey[]]).optional(),
  q: z.string().trim().min(1).max(80).optional(),
  sort: z.enum(["featured", "newest", "price-asc", "price-desc"]).default("featured"),
  /** "1": only products with at least one size in stock. */
  inStock: z.enum(["1"]).optional().transform((v) => v === "1"),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(48).default(24),
});

export type ListProductsQuery = z.infer<typeof listProductsQuery>;

export const slugParam = z.object({ slug });

export const suggestQuery = z.object({ q: z.string().trim().min(2).max(80) });
