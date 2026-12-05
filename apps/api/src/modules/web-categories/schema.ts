import { z } from "zod";

const name = z.string().trim().min(2, "Name must be at least 2 characters").max(80);
const id = z.number().int().positive();

export const idParam = z.object({ id: z.coerce.number().int().positive() });
export const createBody = z.object({ name, parentId: id }).strict();
export const renameBody = z.object({ name }).strict();
/** Subcategory ids of one main category, in their new order. */
export const reorderBody = z.object({ parentId: id, ids: z.array(id).min(1).max(500) }).strict();
/** Store category → website category; null removes the link. */
export const mappingBody = z.object({ webCategoryId: id.nullable() }).strict();
