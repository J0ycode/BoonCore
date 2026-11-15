import { Router } from "express";
import { clearSession, optionalCustomerId, requireCustomer, setSession } from "../../lib/auth.js";
import { prisma } from "../../lib/prisma.js";
import { limitByIp, RateLimiter } from "../../lib/rateLimit.js";
import { requestOtpBody, updateMeBody, verifyOtpBody } from "./schema.js";
import { customerSelect, OTP_COOLDOWN_SECONDS, requestOtp, verifyOtp } from "./service.js";

export const otpIpLimiter = new RateLimiter(20, 3600_000);
export const otpPhoneLimiter = new RateLimiter(5, 3600_000);
export const verifyIpLimiter = new RateLimiter(30, 15 * 60_000);

export const authRouter = Router();

authRouter.post("/request-otp", limitByIp(otpIpLimiter), async (req, res) => {
  const { name, phone } = requestOtpBody.parse(req.body);
  // Keyed on phone and client IP so a third party cannot burn a victim's hourly allowance.
  otpPhoneLimiter.consume(`${phone}|${req.ip ?? "unknown"}`);
  await requestOtp(name, phone, req.ip ?? "unknown");
  res.status(202).json({ ok: true, cooldownSeconds: OTP_COOLDOWN_SECONDS });
});

authRouter.post("/verify-otp", limitByIp(verifyIpLimiter), async (req, res) => {
  const { phone, otp } = verifyOtpBody.parse(req.body);
  const { tokenVersion, ...customer } = await verifyOtp(phone, otp);
  setSession(res, "customer", customer.id, tokenVersion);
  res.json({ customer });
});

// Guests get 200 with customer null (not 401): every shop page asks this on load, and a 401 for normal
// logged-out visitors shows up as a console error to browsers and audits.
authRouter.get("/me", async (req, res) => {
  const id = await optionalCustomerId(req, res);
  const customer = id ? await prisma.customer.findUnique({ where: { id }, select: customerSelect }) : null;
  res.set("Cache-Control", "no-store").json({ customer });
});

authRouter.patch("/me", requireCustomer, async (req, res) => {
  const data = updateMeBody.parse(req.body);
  const customer = await prisma.customer.update({ where: { id: req.customerId }, data, select: customerSelect });
  res.json({ customer });
});

authRouter.post("/logout", async (req, res) => {
  const id = await optionalCustomerId(req, res);
  // Bumping tokenVersion revokes this token even if a copy of it outlives the cookie.
  if (id) await prisma.customer.update({ where: { id }, data: { tokenVersion: { increment: 1 } } });
  clearSession(res, "customer");
  res.status(204).end();
});
