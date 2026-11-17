import { Router } from "express";
import { z } from "zod";
import { audit } from "../../lib/audit.js";
import { changeStatus } from "../admin-orders/service.js";
import { orderNoParam } from "../admin-orders/schema.js";
import { listToFulfil, packingSlipPdf, pickList } from "./service.js";

const listQuery = z.object({ status: z.enum(["PAID", "PACKED"]).optional() });

const shippedBody = z.object({
  courier: z.string().trim().min(1, "Courier is required").max(80),
  trackingNo: z.string().trim().min(1, "Tracking number is required").max(80),
  trackingUrl: z.union([z.literal("").transform(() => undefined), z.url({ protocol: /^https?$/ }).max(500)]).optional(),
});

/**
 * Mounted at /api/admin/fulfilment behind requireStaff and the catalog roles (DEVELOPER, OWNER, STORE_STAFF): the store
 * app's "Online orders" screen. Shop STAFF are refused by the mount. Status changes go through the same flow as the admin
 * order page (PAID to PACKED to SHIPPED), so stock rules and the timeline stay in one place.
 */
export const fulfilmentRouter = Router();

fulfilmentRouter.get("/", async (req, res) => {
  const { status } = listQuery.parse(req.query);
  res.set("Cache-Control", "private, no-store");
  res.json(await listToFulfil(status));
});

fulfilmentRouter.get("/:orderNo", async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  res.set("Cache-Control", "private, no-store");
  res.json({ order: await pickList(orderNo) });
});

fulfilmentRouter.get("/:orderNo/packing-slip.pdf", async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  const pdf = await packingSlipPdf(orderNo);
  res
    .type("application/pdf")
    .set("Content-Disposition", `inline; filename="packing-slip-${orderNo}.pdf"`)
    .set("Cache-Control", "private, no-store")
    .send(pdf);
});

fulfilmentRouter.post("/:orderNo/packed", async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  await changeStatus(orderNo, { status: "PACKED" }, req.staff!.id, { onlineOnly: true });
  await audit(req, { action: "order.packed", targetType: "Order", targetId: orderNo, fields: ["status"] });
  res.json({ order: await pickList(orderNo) });
});

fulfilmentRouter.post("/:orderNo/shipped", async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  const { courier, trackingNo, trackingUrl } = shippedBody.parse(req.body);
  await changeStatus(orderNo, { status: "SHIPPED", courier, trackingNo, trackingUrl }, req.staff!.id, { onlineOnly: true });
  await audit(req, { action: "order.shipped", targetType: "Order", targetId: orderNo, fields: ["status", "courier", "trackingNo", "trackingUrl"] });
  res.json({ order: await pickList(orderNo) });
});
