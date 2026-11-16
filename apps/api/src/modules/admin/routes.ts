import argon2 from "argon2";
import { Router } from "express";
import { z } from "zod";
import { allowedLocationIds, requireOtpAccess } from "../../lib/access.js";
import { clearSession, requireStaff, setSession } from "../../lib/auth.js";
import { prisma } from "../../lib/prisma.js";
import { RateLimiter } from "../../lib/rateLimit.js";
import { idParam } from "../../lib/validators.js";
import { HttpError } from "../../middleware/error.js";
import { otpMessageText } from "../auth/otpSender.js";
import { detectApp } from "../dev/apps.js";
import { loginIpBrake, recordFailedStaffLogin } from "../security/alerts.js";
import { notifyInBackground, notifyStaffLogin } from "../security/notify.js";
import { forgetAllDevices } from "../security/push.js";

/** The silent per-IP anti-bot brake (see LoginIpBrake). Exported so tests can reset it. */
export const loginIpLimiter = loginIpBrake;

/** Login IDs: 3-64 characters of letters, digits and . _ - @ (an email address also works as an ID). Stored lowercase. */
export const loginId = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._@-]{3,64}$/, "Login ID must be 3-64 letters, digits or . _ - @");

const loginBody = z.object({
  username: loginId,
  password: z.string().min(1).max(200),
});

// Verified against when the login ID is unknown, so response time does not reveal which IDs exist.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= argon2.hash("boon-baby-timing-equaliser"));

export const adminRouter = Router();

// Staff are never locked out of their login ID; repeated failures alert the developers instead.
adminRouter.post("/auth/login", async (req, res) => {
  const ip = req.ip ?? "unknown";
  loginIpBrake.check(ip);
  const { username, password } = loginBody.parse(req.body);
  const user = await prisma.user.findUnique({ where: { username } });
  const ok = await argon2.verify(user?.passwordHash ?? (await getDummyHash()), password);
  if (!user || !ok) {
    loginIpBrake.fail(ip);
    try {
      await recordFailedStaffLogin({ username, accountExists: !!user, ip, app: detectApp(req.headers) });
    } catch (err) {
      console.error("[security] failed-login alert not recorded", err instanceof Error ? err.message : err);
    }
    throw new HttpError(401, "Invalid login ID or password");
  }
  if (!user.active) throw new HttpError(403, "This account is deactivated");
  const app = detectApp(req.headers);
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date(), lastLoginApp: app } });
  notifyInBackground(() => notifyStaffLogin(user, app, req.ip ?? null));
  setSession(res, "staff", user.id, user.tokenVersion);
  const { id, name, role, canSendOtp } = user;
  // Same shape as /auth/me so the apps can cache it as the signed-in user.
  res.json({ user: { id, name, username, role, canSendOtp, allowedLocationIds: await allowedLocationIds(user) } });
});

adminRouter.use(requireStaff);

/** allowedLocationIds: the shops a STAFF member may use; null means every location. */
adminRouter.get("/auth/me", async (req, res) => {
  res.json({ user: { ...req.staff!, allowedLocationIds: await allowedLocationIds(req.staff!) } });
});

export const passwordChangeLimiter = new RateLimiter(5, 15 * 60_000);

const passwordChangeBody = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(6, "New password must be at least 6 characters").max(200),
});

/** Changes the signed-in staff member's password, signs out their other sessions and keeps this one. */
adminRouter.post("/auth/password", async (req, res) => {
  const { currentPassword, newPassword } = passwordChangeBody.parse(req.body);
  passwordChangeLimiter.consume(String(req.staff!.id));
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.staff!.id } });
  if (!(await argon2.verify(user.passwordHash, currentPassword))) {
    throw new HttpError(400, "Current password is incorrect");
  }
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await argon2.hash(newPassword), tokenVersion: { increment: 1 } },
  });
  // A new password also ends notifications on every device, phones included; this device can turn them on again.
  await forgetAllDevices(updated.id);
  setSession(res, "staff", updated.id, updated.tokenVersion);
  res.status(204).end();
});

const logoutBody = z.object({ pushEndpoint: z.string().max(1000).optional() }).optional();

adminRouter.post("/auth/logout", async (req, res) => {
  // A computer stops getting notifications on sign-out when the app sends its push endpoint; phones keep them.
  const pushEndpoint = logoutBody.safeParse(req.body).data?.pushEndpoint;
  if (pushEndpoint) {
    await prisma.pushSubscription.deleteMany({ where: { endpoint: pushEndpoint, userId: req.staff!.id, deviceClass: "DESKTOP" } });
  }
  // Bumping tokenVersion revokes this token even if a copy of it outlives the cookie.
  await prisma.user.update({ where: { id: req.staff!.id }, data: { tokenVersion: { increment: 1 } } });
  clearSession(res, "staff");
  res.status(204).end();
});

adminRouter.get("/otp-requests", requireOtpAccess, async (_req, res) => {
  const rows = await prisma.otpRequest.findMany({
    where: { expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, phone: true, otp: true, createdAt: true, expiresAt: true, sentAt: true },
  });
  const requests = rows.map((r) => ({
    ...r,
    waLink: `https://wa.me/${r.phone.replace(/\D/g, "")}?text=${encodeURIComponent(otpMessageText(r.otp))}`,
  }));
  res.json({ requests });
});

adminRouter.post("/otp-requests/:id/mark-sent", requireOtpAccess, async (req, res) => {
  const { id } = idParam.parse(req.params);
  const updated = await prisma.otpRequest.updateMany({
    where: { id, expiresAt: { gt: new Date() } },
    data: { sentAt: new Date(), sentByUserId: req.staff!.id },
  });
  if (updated.count === 0) throw new HttpError(404, "OTP request not found or expired");
  res.status(204).end();
});
