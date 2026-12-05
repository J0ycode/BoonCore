import { type Request, Router } from "express";
import { requireCustomer, requirePhoneOrCustomer } from "../../lib/auth.js";
import { cashfreeConfig } from "../../lib/config.js";
import { assertLaunched } from "../../lib/launch.js";
import { prisma } from "../../lib/prisma.js";
import { limitByIp, RateLimiter } from "../../lib/rateLimit.js";
import { HttpError } from "../../middleware/error.js";
import { maxRedeemable } from "../credits/calc.js";
import { sessionAddressIds } from "../account/addresses.js";
import { creditSummary } from "../credits/service.js";
import { quoteCart } from "./pricing.js";
import { getMyOrder, getMyOrderStatus, listMyOrders, trackOrder } from "./queries.js";
import { checkoutBody, orderNoParam, ordersQuery, trackBody } from "./schema.js";
import { checkout, retryPayment, syncPaymentStatus } from "./service.js";

export const trackLimiter = new RateLimiter(10, 15 * 60_000);
export const checkoutLimiter = new RateLimiter(20, 15 * 60_000);
// Each quote can test a coupon code, so a per-customer cap stops coupon guessing.
export const quoteLimiter = new RateLimiter(30, 10 * 60_000);

export const ordersRouter = Router();

/** A phone + name session ships only to an address it added itself, never to the account owner's saved ones. */
async function assertSessionAddress(req: Request, addressId: number) {
  const pl = req.phoneLoginSession;
  if (pl && !(await sessionAddressIds(req.customerId!, pl.sid)).has(addressId)) {
    throw new HttpError(403, "Please add a delivery address to use with this sign-in");
  }
}

/** A phone + name session may act only on orders it placed itself. */
async function assertSessionOrder(req: Request, orderNo: string) {
  const pl = req.phoneLoginSession;
  if (!pl) return;
  const order = await prisma.order.findFirst({ where: { orderNo, customerId: req.customerId }, select: { loginSessionId: true } });
  if (order?.loginSessionId !== pl.sid) throw new HttpError(403, "Not available for this order in this sign-in");
}

ordersRouter.post("/checkout/quote", requirePhoneOrCustomer, async (req, res) => {
  quoteLimiter.consume(String(req.customerId));
  const { addressId, couponCode, giftWrap } = checkoutBody.parse(req.body);
  await assertSessionAddress(req, addressId);
  const address = await prisma.address.findFirst({ where: { id: addressId, customerId: req.customerId }, select: { id: true } });
  if (!address) throw new HttpError(404, "Address not found");
  const { coupon, ...quote } = await quoteCart(prisma, req.customerId!, couponCode, giftWrap);
  // Boon Credits cannot be redeemed (or seen) in an unverified phone + name sign-in.
  const { balance } = req.phoneLoginSession ? { balance: 0 } : await creditSummary(req.customerId!);
  const credits = { balance, usable: maxRedeemable(balance, quote.total) };
  res.json({ ...quote, coupon: coupon && { code: coupon.code, type: coupon.type, value: coupon.value }, credits });
});

ordersRouter.post("/checkout", requirePhoneOrCustomer, async (req, res) => {
  checkoutLimiter.consume(String(req.customerId));
  const { addressId, couponCode, giftWrap, giftNote, useCredits } = checkoutBody.parse(req.body);
  await assertLaunched();
  await assertSessionAddress(req, addressId);
  const session = req.phoneLoginSession?.sid;
  if (session && useCredits) throw new HttpError(403, "Boon Credits are coming soon for this sign-in. Please order without them.");
  res.status(201).json(await checkout(req.customerId!, addressId, couponCode, { giftWrap, giftNote }, { useCredits, session }));
});

/** Boon Credits balance and the soonest expiry, for the account page. */
ordersRouter.get("/credits", requireCustomer, async (req, res) => {
  res.json(await creditSummary(req.customerId!));
});

ordersRouter.get("/orders", requirePhoneOrCustomer, async (req, res) => {
  const { page, limit } = ordersQuery.parse(req.query);
  res.json(await listMyOrders(req.customerId!, page, limit, req.phoneLoginSession?.sid));
});

ordersRouter.get("/orders/:orderNo", requirePhoneOrCustomer, async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  res.json({ order: await getMyOrder(req.customerId!, orderNo, req.phoneLoginSession?.sid) });
});

ordersRouter.get("/orders/:orderNo/payment-status", requirePhoneOrCustomer, async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  await assertSessionOrder(req, orderNo);
  let order = await getMyOrderStatus(req.customerId!, orderNo);
  if (order.status === "PENDING_PAYMENT" && cashfreeConfig()) {
    try {
      if (await syncPaymentStatus(orderNo)) order = await getMyOrderStatus(req.customerId!, orderNo);
    } catch (err) {
      // The webhook remains the source of truth; report the stored status if Cashfree is unreachable.
      console.error(`[payments] status check failed for ${orderNo}`, err);
    }
  }
  res.json({ orderNo: order.orderNo, status: order.status, paid: order.status !== "PENDING_PAYMENT" && order.status !== "CANCELLED" && order.status !== "EXPIRED" });
});

ordersRouter.post("/orders/:orderNo/retry-payment", requirePhoneOrCustomer, async (req, res) => {
  checkoutLimiter.consume(String(req.customerId));
  const { orderNo } = orderNoParam.parse(req.params);
  await assertSessionOrder(req, orderNo);
  res.json(await retryPayment(req.customerId!, orderNo));
});

ordersRouter.post("/track", limitByIp(trackLimiter), async (req, res) => {
  const { orderNo, phone } = trackBody.parse(req.body);
  res.json(await trackOrder(orderNo, phone));
});
