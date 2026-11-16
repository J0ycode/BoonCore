import { Router } from "express";
import { audit } from "../../lib/audit.js";
import { istTime, notifyInBackground } from "../security/notify.js";
import { approveBody, denyBody, idParam, listQuery, requestBody, revokeBody } from "./schema.js";
import * as shopAccess from "./service.js";

/**
 * Mounted at /api/admin/pos/access-requests (inside the POS router, so the pos roles). STAFF and STORE_STAFF see every
 * shop with their access to it, ask for access to a shop they are not assigned to, and withdraw a pending request.
 */
export const posAccessRouter = Router();

posAccessRouter.get("/", async (req, res) => {
  res.json(await shopAccess.myShops(req.staff!));
});

posAccessRouter.post("/", async (req, res) => {
  const body = requestBody.parse(req.body);
  const { request, shop } = await shopAccess.createRequest(req.staff!, body);
  await audit(req, { action: "shop_access.requested", targetType: "ShopAccessRequest", targetId: request.id, fields: ["locationId", "note", "hours"] });
  res.locals.activityDetail = shop.name;
  notifyInBackground(() => shopAccess.notifyRequested(request.id, req.staff!, shop.name, body.note, body.hours));
  res.status(201).json({ request });
});

posAccessRouter.post("/:id/cancel", async (req, res) => {
  const { id } = idParam.parse(req.params);
  await shopAccess.cancelRequest(req.staff!, id);
  await audit(req, { action: "shop_access.cancelled", targetType: "ShopAccessRequest", targetId: id });
  res.status(204).end();
});

/** Mounted at /api/admin/shop-access behind requireStaff and the full-access roles (DEVELOPER, OWNER). See app.ts. */
export const shopAccessRouter = Router();

shopAccessRouter.get("/", async (req, res) => {
  const { view } = listQuery.parse(req.query);
  res.json(await shopAccess.list(view));
});

shopAccessRouter.get("/pending-count", async (_req, res) => {
  res.json({ count: await shopAccess.pendingCount() });
});

shopAccessRouter.post("/:id/approve", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const done = await shopAccess.approve(req.staff!, id, approveBody.parse(req.body));
  await audit(req, { action: "shop_access.approved", targetType: "ShopAccessRequest", targetId: id, fields: ["validUntil"] });
  res.locals.activitySubject = done.userName;
  res.locals.activityDetail = `${done.shopName} until ${istTime(done.validUntil!)}`;
  res.json({ validUntil: done.validUntil });
});

shopAccessRouter.post("/:id/deny", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { reason } = denyBody.parse(req.body);
  const done = await shopAccess.deny(req.staff!, id, reason);
  await audit(req, { action: "shop_access.denied", targetType: "ShopAccessRequest", targetId: id, fields: ["decisionNote"] });
  res.locals.activitySubject = done.userName;
  res.locals.activityDetail = done.shopName;
  res.status(204).end();
});

shopAccessRouter.post("/:id/revoke", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { reason } = revokeBody.parse(req.body);
  const done = await shopAccess.revoke(req.staff!, id, reason);
  await audit(req, { action: "shop_access.revoked", targetType: "ShopAccessRequest", targetId: id, fields: reason ? ["decisionNote"] : [] });
  res.locals.activitySubject = done.userName;
  res.locals.activityDetail = done.shopName;
  res.status(204).end();
});
