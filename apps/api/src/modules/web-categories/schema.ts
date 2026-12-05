import { z } from "zod";

const name = z.string().trim().min(2, "Name must be at least 2 characters").max(80);
const id = z.number().int().positive();

export const idParam = z.object({ id: z.coerce.number().int().positive() });
export const createBody = z.object({ name, parentId: id }).strict();
export const renameBody = z.object({ name }).strict();
/** Subcategory ids of one main category, in their new order. */
export const reorderBody = z.object({ parentId: id, ids: z.array(id).min(1).max(500) }).strict();
export const unplacedQuery = z.object({
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
/** Set the website category of up to 200 products at once. */
export const assignBody = z.object({ productIds: z.array(id).min(1).max(200), websiteCategoryId: id }).strict();
