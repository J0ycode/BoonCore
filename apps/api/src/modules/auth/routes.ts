import { Router } from "express";
import { clearSession, optionalCustomerId, requireCustomer, setSession } from "../../lib/auth.js";
import { prisma } from "../../lib/prisma.js";
import { limitByIp, RateLimiter } from "../../lib/rateLimit.js";
import { isProduction, otpLoginEnabled } from "../../lib/config.js";
import { HttpError } from "../../middleware/error.js";
import { EMAIL_OTP_COOLDOWN_SECONDS, requestEmailOtp, verifyEmailOtp } from "./emailOtp.js";
import { consumeOAuthState, customerForGoogle, googleApi, OAUTH_TTL_MS, safeReturnTo, startGoogleLogin, verifyIdToken } from "./google.js";
import { googleCallbackQuery, requestEmailOtpBody, requestOtpBody, updateMeBody, verifyEmailOtpBody, verifyOtpBody } from "./schema.js";
import { customerSelect, OTP_COOLDOWN_SECONDS, requestOtp, verifyOtp } from "./service.js";
import { phoneLogin, phoneLoginBody, phoneSessionCustomer } from "./phoneLogin.js";

export const otpIpLimiter = new RateLimiter(20, 3600_000);
export const otpPhoneLimiter = new RateLimiter(5, 3600_000);
export const verifyIpLimiter = new RateLimiter(30, 15 * 60_000);
export const emailOtpIpLimiter = new RateLimiter(20, 3600_000);
export const emailOtpEmailLimiter = new RateLimiter(5, 3600_000);
export const googleStartLimiter = new RateLimiter(30, 15 * 60_000);
export const phoneLoginIpLimiter = new RateLimiter(10, 15 * 60_000);
export const phoneLoginPhoneLimiter = new RateLimiter(5, 3600_000);

/** Binds a Google sign-in to the browser that started it, so a stolen callback link cannot sign someone else in. */
const OAUTH_COOKIE = "bb_oauth_state";
const oauthCookie = { httpOnly: true, sameSite: "lax" as const, secure: isProduction, path: "/api/auth/google" };

/** Records a website sign-in, which makes the customer a website customer in the admin (see customers/scope.ts). */
export const markWebsiteLogin = (id: number) => prisma.customer.update({ where: { id }, data: { websiteLoginAt: new Date() } });

export const authRouter = Router();

/** The OTP sign-in is switched off unless CUSTOMER_OTP_LOGIN=true (see otpLoginEnabled). */
const requireOtpLogin: import("express").RequestHandler = (_req, _res, next) => {
  if (!otpLoginEnabled()) throw new HttpError(404, "OTP sign-in is not available");
  next();
};

/**
 * Phone + name sign-in, no code. Unverified, so the session is limited (see phoneLogin.ts): masked addresses, order
 * summaries only, no Boon Credits. Rate-limited by IP and by phone; every attempt is in the activity log.
 */
authRouter.post("/phone-login", limitByIp(phoneLoginIpLimiter), async (req, res) => {
  const { name, phone } = phoneLoginBody.parse(req.body);
  phoneLoginPhoneLimiter.consume(phone);
  const { customer, session, tokenVersion } = await phoneLogin(name, phone);
  await markWebsiteLogin(customer.id);
  setSession(res, "customer", customer.id, tokenVersion, undefined, undefined, session);
  res.json({ customer: phoneSessionCustomer(customer, session) });
});

authRouter.post("/request-otp", requireOtpLogin, limitByIp(otpIpLimiter), async (req, res) => {
  const { name, phone } = requestOtpBody.parse(req.body);
  // Keyed on phone and client IP so a third party cannot burn a victim's hourly allowance.
  otpPhoneLimiter.consume(`${phone}|${req.ip ?? "unknown"}`);
  await requestOtp(name, phone, req.ip ?? "unknown");
  res.status(202).json({ ok: true, cooldownSeconds: OTP_COOLDOWN_SECONDS });
});

authRouter.post("/verify-otp", requireOtpLogin, limitByIp(verifyIpLimiter), async (req, res) => {
  const { phone, otp } = verifyOtpBody.parse(req.body);
  // Signed in without a phone (Google or email-code account): a proven phone is added to that account.
  const { tokenVersion, ...customer } = await verifyOtp(phone, otp, await optionalCustomerId(req, res));
  await markWebsiteLogin(customer.id);
  setSession(res, "customer", customer.id, tokenVersion);
  res.json({ customer });
});

// Guests get 200 with customer null (not 401): every shop page asks this on load, and a 401 for normal
// logged-out visitors shows up as a console error to browsers and audits.
authRouter.get("/me", async (req, res) => {
  const id = await optionalCustomerId(req, res, true);
  const found = id ? await prisma.customer.findUnique({ where: { id }, select: customerSelect }) : null;
  const pl = res.locals.phoneLoginSession;
  const customer = found && pl ? phoneSessionCustomer(found, pl) : found;
  res.set("Cache-Control", "no-store").json({ customer });
});

authRouter.patch("/me", requireCustomer, async (req, res) => {
  const data = updateMeBody.parse(req.body);
  const current = await prisma.customer.findUniqueOrThrow({ where: { id: req.customerId }, select: { email: true } });
  // A typed-in address is unproven: changing it drops the verification, so it can never be used to link accounts.
  const emailChanged = data.email !== undefined && data.email !== current.email;
  const customer = await prisma.customer.update({
    where: { id: req.customerId },
    data: { ...data, ...(emailChanged && { emailVerifiedAt: null }) },
    select: customerSelect,
  });
  res.json({ customer });
});

authRouter.post("/logout", async (req, res) => {
  const id = await optionalCustomerId(req, res, true);
  // Bumping tokenVersion revokes this token even if a copy of it outlives the cookie. A phone + name session ends only
  // itself: bumping would sign the account's real owner out everywhere.
  if (id && !res.locals.phoneLoginSession) await prisma.customer.update({ where: { id }, data: { tokenVersion: { increment: 1 } } });
  clearSession(res, "customer");
  res.status(204).end();
});

authRouter.post("/email/request", limitByIp(emailOtpIpLimiter), async (req, res) => {
  const { email } = requestEmailOtpBody.parse(req.body);
  emailOtpEmailLimiter.consume(email);
  await requestEmailOtp(email, req.ip ?? "unknown");
  res.status(202).json({ ok: true, cooldownSeconds: EMAIL_OTP_COOLDOWN_SECONDS });
});

authRouter.post("/email/verify", limitByIp(verifyIpLimiter), async (req, res) => {
  const { email, code, name } = verifyEmailOtpBody.parse(req.body);
  const { customer: found } = await verifyEmailOtp(email, code, await optionalCustomerId(req, res), name);
  const { tokenVersion, ...customer } = found;
  await markWebsiteLogin(customer.id);
  setSession(res, "customer", customer.id, tokenVersion);
  res.json({ customer });
});

/** Full-page navigation from the shop's "Continue with Google" link. */
authRouter.get("/google/start", limitByIp(googleStartLimiter), async (req, res) => {
  const { url, state } = await startGoogleLogin(safeReturnTo(req.query.returnTo), await optionalCustomerId(req, res));
  res.cookie(OAUTH_COOKIE, state, { ...oauthCookie, maxAge: OAUTH_TTL_MS });
  res.set("Cache-Control", "no-store").redirect(302, url);
});

authRouter.get("/google/callback", limitByIp(googleStartLimiter), async (req, res) => {
  res.set("Cache-Control", "no-store");
  const cookieState = req.cookies?.[OAUTH_COOKIE];
  res.clearCookie(OAUTH_COOKIE, oauthCookie);
  let returnTo = "/";
  try {
    const query = googleCallbackQuery.parse(req.query);
    if (typeof cookieState !== "string" || cookieState !== query.state) throw new HttpError(400, "Sign-in was started in another browser");
    const pending = await consumeOAuthState(query.state);
    returnTo = pending.returnTo;
    if (query.error || !query.code) throw new HttpError(400, "Google sign-in was cancelled");
    const tokens = await googleApi.exchangeCode(query.code, pending.codeVerifier);
    if (!tokens.id_token) throw new HttpError(401, "Google sign-in could not be verified");
    const claims = await verifyIdToken(tokens.id_token, pending.nonce);
    const { customer } = await customerForGoogle(claims, pending.linkCustomerId);
    await markWebsiteLogin(customer.id);
    setSession(res, "customer", customer.id, customer.tokenVersion);
    res.redirect(302, returnTo);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status >= 500) console.error("[auth] google callback failed", err instanceof Error ? err.message : err);
    const reason = status === 409 ? "google_linked_elsewhere" : "google_failed";
    const target = new URL(safeReturnTo(returnTo), "http://shop.invalid");
    target.searchParams.set("login_error", reason);
    res.redirect(302, target.pathname.startsWith("//") ? "/" : `${target.pathname}${target.search}`);
  }
});
