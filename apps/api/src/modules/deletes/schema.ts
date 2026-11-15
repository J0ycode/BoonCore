import { z } from "zod";
import { currentPassword } from "../credentials/reauth.js";

export const BULK_DELETE_MAX = 100;

/** Body every delete takes. `restock` omitted means "use the default for this record"; `confirm` is the typed order no. / phone. */
export const deleteBody = z.object({
  reason: z.string().trim().min(3, "Give a reason for deleting (at least 3 characters)").max(500),
  password: currentPassword,
  restock: z.boolean().optional(),
  confirm: z.string().trim().max(40).optional(),
});
export type DeleteInput = z.infer<typeof deleteBody>;

export const customerDeleteQuery = z.object({ mode: z.enum(["anonymise", "cascade"]).optional() });
export type CustomerDeleteMode = "anonymise" | "cascade";

export const bulkOrdersBody = deleteBody.extend({
  orderNos: z.array(z.string().trim().min(1).max(40)).min(1).max(BULK_DELETE_MAX, `At most ${BULK_DELETE_MAX} at a time`),
  /** Bulk deletes confirm with the word DELETE instead of each order number. */
  confirm: z.string().trim().max(40).optional(),
});

export const bulkCustomersBody = deleteBody.extend({
  ids: z.array(z.coerce.number().int().positive()).min(1).max(BULK_DELETE_MAX, `At most ${BULK_DELETE_MAX} at a time`),
  mode: z.enum(["anonymise", "cascade"]).optional(),
});

export const noteParams = z.object({ id: z.coerce.number().int().positive(), noteId: z.coerce.number().int().positive() });
