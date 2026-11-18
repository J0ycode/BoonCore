import { Router } from "express";
import { access } from "../../lib/access.js";
import { requireRole, requireStaff } from "../../lib/auth.js";
import { prisma } from "../../lib/prisma.js";
import { MAIN_LOCATION_CODE, ONLINE_LOCATION_CODE } from "../../lib/stock.js";
import { idParam } from "../../lib/validators.js";
import { HttpError } from "../../middleware/error.js";
import { orderNoParam } from "../admin-orders/schema.js";
import { archiveProduct, deleteLocation, deleteProduct, deleteTransfer, locationDeletePreview, productDeletePreview } from "./catalog.js";
import { billDeletePreview, deleteBill } from "./bills.js";
import { auditDelete, authorise } from "./common.js";
import { bulkDeleteCustomers, customerDeletePreview, deleteCustomer, deleteCustomerNote } from "./customers.js";
import { bulkDeleteOrders, deleteOrder, orderDeletePreview } from "./orders.js";
import { bulkCustomersBody, bulkOrdersBody, customerDeleteQuery, deleteBody, noteParams } from "./schema.js";

/**
 * Mounted at /api/admin before the module routers. Each route carries its own guard, so paths shared with
 * routers open to STAFF/STORE_STAFF (pos, products, inventory) stay open for everything except deletes.
 */
export const deletesRouter = Router();
const owner = [requireStaff, requireRole(...access.full)];

/** Bulk deletes are confirmed with this word instead of each order number / phone. */
export const BULK_CONFIRM_WORD = "DELETE";
const assertBulkConfirm = (confirm?: string) => {
  if (confirm !== BULK_CONFIRM_WORD) throw new HttpError(400, `Type ${BULK_CONFIRM_WORD} to confirm`);
};
const summary = <T extends { ok: boolean }>(results: T[]) => ({
  results,
  deleted: results.filter((r) => r.ok).length,
  failed: results.filter((r) => !r.ok).length,
});

// ---- Online orders (admin) and POS sales

deletesRouter.post("/orders/bulk-delete", ...owner, async (req, res) => {
  const { input, actor } = await authorise(req, bulkOrdersBody);
  assertBulkConfirm(input.confirm);
  res.json(summary(await bulkDeleteOrders(input.orderNos, input, actor)));
});

deletesRouter.get("/orders/:orderNo/delete-preview", ...owner, async (req, res) => {
  res.json(await orderDeletePreview(orderNoParam.parse(req.params).orderNo));
});

deletesRouter.delete("/orders/:orderNo", ...owner, async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  const { input, actor } = await authorise(req, deleteBody);
  res.json(await deleteOrder(orderNo, input, actor));
});

deletesRouter.get("/pos/sales/:orderNo/delete-preview", ...owner, async (req, res) => {
  const preview = await orderDeletePreview(orderNoParam.parse(req.params).orderNo);
  if (!preview.pos) throw new HttpError(404, "Sale not found");
  res.json(preview);
});

deletesRouter.delete("/pos/sales/:orderNo", ...owner, async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  const { input, actor } = await authorise(req, deleteBody);
  res.json(await deleteOrder(orderNo, { ...input, posOnly: true }, actor));
});

// ---- Customers (ops)

deletesRouter.post("/ops/customers/bulk-delete", ...owner, async (req, res) => {
  const { input, actor } = await authorise(req, bulkCustomersBody);
  assertBulkConfirm(input.confirm);
  res.json(summary(await bulkDeleteCustomers(input.ids, input, actor)));
});

deletesRouter.get("/ops/customers/:id/delete-preview", ...owner, async (req, res) => {
  res.json(await customerDeletePreview(idParam.parse(req.params).id));
});

deletesRouter.delete("/ops/customers/:id/notes/:noteId", ...owner, async (req, res) => {
  const { id, noteId } = noteParams.parse(req.params);
  const { input, actor } = await authorise(req, deleteBody);
  await deleteCustomerNote(id, noteId, input.reason, actor);
  res.status(204).end();
});

deletesRouter.delete("/ops/customers/:id", ...owner, async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { mode } = customerDeleteQuery.parse(req.query);
  const { input, actor } = await authorise(req, deleteBody);
  res.json(await deleteCustomer(id, { ...input, mode }, actor));
});

// ---- Products

deletesRouter.get("/products/:id/delete-preview", ...owner, async (req, res) => {
  res.json(await productDeletePreview(idParam.parse(req.params).id));
});

deletesRouter.delete("/products/:id", ...owner, async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { input, actor } = await authorise(req, deleteBody);
  await deleteProduct(id, input.reason, actor);
  res.status(204).end();
});

deletesRouter.post("/products/:id/archive", ...owner, async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { input, actor } = await authorise(req, deleteBody);
  await archiveProduct(id, input.reason, actor);
  res.status(204).end();
});

// ---- Purchase bills (store app); verified bills added stock and stay

deletesRouter.get("/purchase-bills/:id/delete-preview", ...owner, async (req, res) => {
  res.json(await billDeletePreview(idParam.parse(req.params).id));
});

deletesRouter.delete("/purchase-bills/:id", ...owner, async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { input, actor } = await authorise(req, deleteBody);
  await deleteBill(id, input.reason, actor);
  res.status(204).end();
});

// ---- Store: transfers and locations

deletesRouter.delete("/inventory/transfers/:id", ...owner, async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { input, actor } = await authorise(req, deleteBody);
  await deleteTransfer(id, input.reason, actor);
  res.status(204).end();
});

deletesRouter.get("/inventory/locations/:id/delete-preview", ...owner, async (req, res) => {
  res.json(await locationDeletePreview(idParam.parse(req.params).id));
});

deletesRouter.delete("/inventory/locations/:id", ...owner, async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { input, actor } = await authorise(req, deleteBody);
  await deleteLocation(id, input.reason, actor);
  res.status(204).end();
});

deletesRouter.post("/inventory/locations/:id/deactivate", ...owner, async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { input, actor } = await authorise(req, deleteBody);
  await prisma.$transaction(async (tx) => {
    const loc = await tx.location.findUnique({ where: { id }, select: { code: true } });
    if (!loc) throw new HttpError(404, "Location not found");
    if (loc.code === MAIN_LOCATION_CODE || loc.code === ONLINE_LOCATION_CODE) {
      throw new HttpError(409, "The main store room and the website location are built in and cannot be deactivated.");
    }
    await tx.location.update({ where: { id }, data: { active: false } });
    await auditDelete(tx, actor, { action: "location.deactivate", targetType: "Location", targetId: id, reason: input.reason });
  });
  res.status(204).end();
});
