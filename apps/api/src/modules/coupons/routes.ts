import { Router, type Request } from "express";
import { couponBody, couponListQuery, idParam } from "./schema.js";
import * as coupons from "./service.js";

const id = (params: unknown) => idParam.parse(params).id;
const actor = (req: Request) => ({ id: req.staff!.id, ip: req.ip ?? null });

/** Mounted at /api/admin/coupons behind requireStaff and the owner/developer role check (see app.ts). */
export const adminCouponsRouter = Router();

adminCouponsRouter.get("/", async (req, res) => {
  res.json(await coupons.listCoupons(couponListQuery.parse(req.query)));
});
adminCouponsRouter.get("/:id", async (req, res) => {
  res.json(await coupons.getCoupon(id(req.params)));
});
adminCouponsRouter.post("/", async (req, res) => {
  res.status(201).json({ coupon: await coupons.createCoupon(couponBody.parse(req.body), actor(req)) });
});
adminCouponsRouter.put("/:id", async (req, res) => {
  res.json({ coupon: await coupons.updateCoupon(id(req.params), couponBody.parse(req.body), actor(req)) });
});
adminCouponsRouter.delete("/:id", async (req, res) => {
  await coupons.deleteCoupon(id(req.params), actor(req));
  res.status(204).end();
});
