import { z } from "zod";

export const scopedListQuery = z.object({
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const customerIdParam = z.object({ id: z.coerce.number().int().positive() });
