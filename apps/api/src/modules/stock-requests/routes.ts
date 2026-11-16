import { Router, type Request } from "express";
import { assertLocationAllowed } from "../../lib/access.js";
import { audit } from "../../lib/audit.js";
import { notifyInBackground } from "../security/notify.js";
import {
  listStockNotifications,
  markAllStockNotificationsRead,
  markStockNotificationRead,
  notifyRequestCreated,
  notifyRequestDecided,
  notifyTransferReceived,
  notifyTransferSent,
  SHOP_STOCK,
  STORE_STOCK,
} from "./notify.js";
import {
  approveBody,
  declineBody,
  fulfilBody,
  idParam,
  locationQuery,
  receiveBody,
  requestsQuery,
  returnRequestBody,
  shopActionBody,
  shopDeclineBody,
  shopLevelsQuery,
  shopRequestBody,
} from "./schema.js";
import * as stock from "./service.js";

/** The shop id from the query or body, checked against the staff member's allowed shops (403 otherwise). */
async function shopFrom(req: Request, source: unknown) {
  const { locationId } = locationQuery.parse(source);
  await assertLocationAllowed(req.staff!, locationId);
  return locationId;
}

/**
 * Mounted at /api/admin/pos/stock behind requireStaff and the pos roles (see app.ts). Everything is scoped to one shop
 * (locationId); STAFF may only use their allowed shops.
 */
export const posStockRouter = Router();

posStockRouter.get("/levels", async (req, res) => {
  const query = shopLevelsQuery.parse(req.query);
  await shopFrom(req, req.query);
  res.json(await stock.shopLevels(query));
});

posStockRouter.get("/categories", async (_req, res) => {
  res.json({ items: await stock.stockCategories() });
});

posStockRouter.get("/overview", async (req, res) => {
  res.json(await stock.shopOverview(await shopFrom(req, req.query)));
});

posStockRouter.get("/incoming", async (req, res) => {
  res.json(await stock.shopIncoming(await shopFrom(req, req.query)));
});

posStockRouter.post("/transfers/:id/receive", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const body = receiveBody.parse(req.body);
  const locationId = await shopFrom(req, body);
  const result = await stock.receiveAtShop(id, locationId, body, req.staff!.id);
  await audit(req, { action: "transfer.received", targetType: "StockTransfer", targetId: result.number, fields: result.short > 0 ? ["receivedQty", "receiveNote"] : ["receivedQty"] });
  notifyInBackground(() => notifyTransferReceived(id, req.staff!.id));
  res.json(result);
});

posStockRouter.get("/picks", async (req, res) => {
  res.json({ items: await stock.shopPicks(await shopFrom(req, req.query)) });
});

for (const step of ["picked", "handed-over"] as const) {
  posStockRouter.post(`/picks/:id/${step}`, async (req, res) => {
    const { id } = idParam.parse(req.params);
    const locationId = await shopFrom(req, shopActionBody.parse(req.body));
    const result = await stock.markPick(id, locationId, step, req.staff!.id);
    await audit(req, { action: `order.pick_${step.replace("-", "_")}`, targetType: "OrderItem", targetId: id, fields: [step === "picked" ? "pickedAt" : "handedOverAt"] });
    res.json(result);
  });
}

posStockRouter.get("/requests", async (req, res) => {
  res.json(await stock.shopRequests(await shopFrom(req, req.query), "SHOP_REQUEST"));
});

posStockRouter.post("/requests", async (req, res) => {
  const body = shopRequestBody.parse(req.body);
  await shopFrom(req, body);
  const created = await stock.createShopRequest(body, req.staff!.id);
  await audit(req, { action: "stock_request.created", targetType: "StockRequest", targetId: created.number, fields: ["lines"] });
  notifyInBackground(() => notifyRequestCreated(created.id, req.staff!.id));
  res.status(201).json(created);
});

posStockRouter.post("/requests/:id/cancel", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const locationId = await shopFrom(req, shopActionBody.parse(req.body));
  const result = await stock.cancelRequest(id, { type: "SHOP_REQUEST", toLocationId: locationId }, req.staff!.id);
  await audit(req, { action: "stock_request.cancelled", targetType: "StockRequest", targetId: id, fields: ["status"] });
  res.json(result);
});

posStockRouter.get("/returns", async (req, res) => {
  res.json(await stock.shopRequests(await shopFrom(req, req.query), "RETURN_REQUEST"));
});

posStockRouter.post("/returns/:id/send", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const body = fulfilBody.parse(req.body);
  const locationId = await shopFrom(req, body);
  const result = await stock.fulfilReturnRequest(id, locationId, body.lines, body.note, req.staff!.id);
  await audit(req, { action: "stock_request.sent", targetType: "StockRequest", targetId: id, fields: ["status", "sentQty"] });
  notifyInBackground(() => notifyRequestDecided(id, req.staff!.id));
  notifyInBackground(() => notifyTransferSent(result.transfer.id, req.staff!.id));
  res.json(result);
});

posStockRouter.post("/returns/:id/decline", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const body = shopDeclineBody.parse(req.body);
  const locationId = await shopFrom(req, body);
  const result = await stock.declineRequest(id, { type: "RETURN_REQUEST", fromLocationId: locationId }, body.reason, req.staff!.id);
  await audit(req, { action: "stock_request.declined", targetType: "StockRequest", targetId: id, fields: ["status", "decisionNote"] });
  notifyInBackground(() => notifyRequestDecided(id, req.staff!.id));
  res.json(result);
});

posStockRouter.get("/notifications", async (req, res) => {
  const locationId = await shopFrom(req, req.query);
  res.set("Cache-Control", "no-store");
  res.json(await listStockNotifications(req.staff!.id, { category: SHOP_STOCK, locationId }));
});

posStockRouter.post("/notifications/read-all", async (req, res) => {
  const locationId = await shopFrom(req, req.query);
  await markAllStockNotificationsRead(req.staff!.id, { category: SHOP_STOCK, locationId });
  res.status(204).end();
});

posStockRouter.post("/notifications/:id/read", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const locationId = await shopFrom(req, req.query);
  const ok = await markStockNotificationRead(req.staff!.id, { category: SHOP_STOCK, locationId }, id);
  res.status(ok ? 204 : 404).end();
});

/**
 * Mounted at /api/admin/stock-requests behind requireStaff and the catalog roles (STORE_STAFF, OWNER, DEVELOPER):
 * shop requests to approve or decline, return requests to shops, and the store's stock notifications.
 */
export const storeStockRouter = Router();

storeStockRouter.get("/notifications", async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(await listStockNotifications(req.staff!.id, { category: STORE_STOCK }));
});

storeStockRouter.post("/notifications/read-all", async (req, res) => {
  await markAllStockNotificationsRead(req.staff!.id, { category: STORE_STOCK });
  res.status(204).end();
});

storeStockRouter.post("/notifications/:id/read", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const ok = await markStockNotificationRead(req.staff!.id, { category: STORE_STOCK }, id);
  res.status(ok ? 204 : 404).end();
});

storeStockRouter.get("/", async (req, res) => {
  res.json(await stock.listRequests(requestsQuery.parse(req.query)));
});

storeStockRouter.post("/returns", async (req, res) => {
  const created = await stock.createReturnRequest(returnRequestBody.parse(req.body), req.staff!.id);
  await audit(req, { action: "stock_request.return_created", targetType: "StockRequest", targetId: created.number, fields: ["lines"] });
  notifyInBackground(() => notifyRequestCreated(created.id, req.staff!.id));
  res.status(201).json(created);
});

storeStockRouter.get("/:id", async (req, res) => {
  res.json(await stock.getRequest(idParam.parse(req.params).id));
});

storeStockRouter.post("/:id/approve", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const result = await stock.approveShopRequest(id, approveBody.parse(req.body), req.staff!.id);
  await audit(req, { action: "stock_request.approved", targetType: "StockRequest", targetId: id, fields: ["status", "sentQty"] });
  notifyInBackground(() => notifyRequestDecided(id, req.staff!.id));
  notifyInBackground(() => notifyTransferSent(result.transfer.id, req.staff!.id));
  res.json(result);
});

storeStockRouter.post("/:id/decline", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { reason } = declineBody.parse(req.body);
  const result = await stock.declineRequest(id, { type: "SHOP_REQUEST" }, reason, req.staff!.id);
  await audit(req, { action: "stock_request.declined", targetType: "StockRequest", targetId: id, fields: ["status", "decisionNote"] });
  notifyInBackground(() => notifyRequestDecided(id, req.staff!.id));
  res.json(result);
});

storeStockRouter.post("/:id/cancel", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const result = await stock.cancelRequest(id, { type: "RETURN_REQUEST" }, req.staff!.id);
  await audit(req, { action: "stock_request.cancelled", targetType: "StockRequest", targetId: id, fields: ["status"] });
  notifyInBackground(() => notifyRequestDecided(id, req.staff!.id));
  res.json(result);
});
