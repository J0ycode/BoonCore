import argon2 from "argon2";
import { Router, type Response } from "express";
import type { StaffRole } from "../../generated/prisma/enums.js";
import { z } from "zod";
import { allowedLocationIds, requireOtpAccess } from "../../lib/access.js";
import { clearSession, readStaffSubject, requireStaff, setSession } from "../../lib/auth.js";
import { ACTING_ROLES, isStaging } from "../../lib/config.js";
import { isTestMode, mainPrisma, prisma, runWithClient } from "../../lib/prisma.js";
import { TEST_ROLES, sandboxFor } from "../../lib/testSandbox.js";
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
  /** TEST logins only: the role to act as. Without it a TEST login is answered with the roles to choose from. */
  testRole: z.enum(TEST_ROLES).optional(),
});

// Verified against when the login ID is unknown, so response time does not reveal which IDs exist.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= argon2.hash("boon-baby-timing-equaliser"));

export const adminRouter = Router();

// Staff are never locked out of their login ID; repeated failures alert the developers instead.
adminRouter.post("/auth/login", async (req, res) => {
  const ip = req.ip ?? "unknown";
  loginIpBrake.check(ip);
  const { username, password, testRole } = loginBody.parse(req.body);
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
  if (isStaging() && !user.isTester) throw new HttpError(403, "Test site: tester accounts only");
  if (user.role === "TEST" && !testRole) {
    // The password was right; the login screen now asks which role to test as.
    res.json({ chooseTestRole: true, roles: TEST_ROLES });
    return;
  }
  const app = detectApp(req.headers);
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date(), lastLoginApp: app } });
  notifyInBackground(() => notifyStaffLogin(user, app, req.ip ?? null));
  if (user.role === "TEST" && testRole) {
    // Checked here so a sandbox problem shows on the login screen, not on the first page.
    const sandbox = await sandboxFor(testRole);
    const actor = await sandbox.client.user.findUniqueOrThrow({ where: { id: sandbox.userId }, select: { id: true, name: true, username: true, role: true, canSendOtp: true } });
    setSession(res, "staff", user.id, user.tokenVersion, testRole);
    const shops = await runWithClient({ client: sandbox.client, testRole }, () => allowedLocationIds(actor));
    res.json({ user: { ...actor, name: `${actor.name} (${user.name})`, allowedLocationIds: shops, testMode: true } });
    return;
  }
  await sendStaffSession(res, user);
});

/** Issues the staff session and answers with the signed-in user. Shared by password and passkey sign-in. */
export async function sendStaffSession(
  res: Response,
  user: { id: number; name: string; username: string; role: StaffRole; canSendOtp: boolean; tokenVersion: number },
) {
  setSession(res, "staff", user.id, user.tokenVersion);
  const { id, name, username, role, canSendOtp } = user;
  // Same shape as /auth/me so the apps can cache it as the signed-in user.
  const tester = isStaging() ? { tester: { realRole: role, actingAs: null } } : {};
  res.json({ user: { id, name, username, role, canSendOtp, allowedLocationIds: await allowedLocationIds(user), ...tester } });
}

/**
 * Ends this browser's staff session without signing the account out elsewhere: the app calls it when it opens in a fresh
 * tab after every tab was closed. Only the cookie is cleared (no tokenVersion bump), so other devices stay signed in.
 */
adminRouter.post("/auth/end-tab-session", (_req, res) => {
  clearSession(res, "staff");
  res.status(204).end();
});

adminRouter.use(requireStaff);

/** allowedLocationIds: the shops a STAFF member may use; null means every location. */
adminRouter.get("/auth/me", async (req, res) => {
  res.json({ user: await meBody(req) });
});

async function meBody(req: Express.Request) {
  const { shops: _shops, ...staff } = req.staff!;
  return { ...staff, allowedLocationIds: await allowedLocationIds(req.staff!), ...(req.testRole && { testMode: true }), ...(req.tester && { tester: req.tester }) };
}

const actAsBody = z.object({
  role: z.enum(ACTING_ROLES),
  /** STAFF and STORE_STAFF only: the shops to act with. Must be active STORE locations. */
  shops: z.array(z.number().int().positive()).max(50).optional(),
});

/**
 * Staging only: a tester picks the role (and shops) to act as. Stored in the signed session; every role and shop check
 * then uses it. Not found on the live site, so it cannot be used to gain a role there.
 */
adminRouter.post("/auth/act-as", async (req, res) => {
  if (!isStaging()) throw new HttpError(404, "Not found");
  if (!req.tester) throw new HttpError(403, "Test site: tester accounts only");
  const { role, shops } = actAsBody.parse(req.body);
  const limited = role === "STAFF" || role === "STORE_STAFF";
  let shopIds: number[] | undefined = limited ? [] : undefined;
  if (limited && shops) {
    const found = await prisma.location.findMany({ where: { id: { in: shops }, type: "STORE", active: true }, select: { id: true } });
    if (found.length !== new Set(shops).size) throw new HttpError(400, "Pick active shops only");
    shopIds = found.map((l) => l.id).sort((a, b) => a - b);
  }
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.staff!.id }, select: { tokenVersion: true } });
  setSession(res, "staff", req.staff!.id, user.tokenVersion, undefined, { role, ...(shopIds && { shops: shopIds }) });
  req.staff = { ...req.staff!, role, shops: shopIds };
  req.tester = { ...req.tester, actingAs: role };
  res.json({ user: await meBody(req) });
});

/** Staging only: the shops a tester may pick when acting as STAFF or STORE_STAFF. */
adminRouter.get("/auth/act-as/shops", async (req, res) => {
  if (!isStaging()) throw new HttpError(404, "Not found");
  if (!req.tester) throw new HttpError(403, "Test site: tester accounts only");
  const shops = await prisma.location.findMany({ where: { type: "STORE", active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  res.json({ shops });
});

export const passwordChangeLimiter = new RateLimiter(5, 15 * 60_000);

const passwordChangeBody = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(6, "New password must be at least 6 characters").max(200),
});

/** Changes the signed-in staff member's password, signs out their other sessions and keeps this one. */
adminRouter.post("/auth/password", async (req, res) => {
  if (isTestMode()) throw new HttpError(403, "Test mode: change the test login's password in ops → Roles.");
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
  // Bumping tokenVersion revokes this token even if a copy of it outlives the cookie. A TEST login's real account is on
  // the live database (req.staff is then its sandbox stand-in), so the session's own subject is bumped there.
  const subject = readStaffSubject(req.cookies);
  if (req.testRole && subject) await mainPrisma.user.update({ where: { id: subject }, data: { tokenVersion: { increment: 1 } } });
  else await prisma.user.update({ where: { id: req.staff!.id }, data: { tokenVersion: { increment: 1 } } });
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
