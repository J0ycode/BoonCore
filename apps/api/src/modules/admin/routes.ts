import argon2 from "argon2";
import { Router } from "express";
import { z } from "zod";
import { allowedLocationIds, requireOtpAccess } from "../../lib/access.js";
import { clearSession, requireStaff, setSession } from "../../lib/auth.js";
import { prisma } from "../../lib/prisma.js";
import { limitByIp, RateLimiter } from "../../lib/rateLimit.js";
import { idParam } from "../../lib/validators.js";
import { HttpError } from "../../middleware/error.js";
import { otpMessageText } from "../auth/otpSender.js";
import { detectApp } from "../dev/apps.js";

export const loginIpLimiter = new RateLimiter(20, 15 * 60_000);
export const loginIdLimiter = new RateLimiter(5, 15 * 60_000);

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

adminRouter.post("/auth/login", limitByIp(loginIpLimiter), async (req, res) => {
  const { username, password } = loginBody.parse(req.body);
  loginIdLimiter.consume(username);
  const user = await prisma.user.findUnique({ where: { username } });
  const ok = await argon2.verify(user?.passwordHash ?? (await getDummyHash()), password);
  if (!user || !ok) throw new HttpError(401, "Invalid login ID or password");
  if (!user.active) throw new HttpError(403, "This account is deactivated");
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date(), lastLoginApp: detectApp(req.headers) } });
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
  setSession(res, "staff", updated.id, updated.tokenVersion);
  res.status(204).end();
});

adminRouter.post("/auth/logout", async (req, res) => {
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
