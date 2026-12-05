import { randomBytes } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import argon2 from "argon2";
import { Router, type CookieOptions, type Request, type Response } from "express";
import { z } from "zod";
import type { StaffRole } from "../../generated/prisma/enums.js";
import { requireRole, requireStaff } from "../../lib/auth.js";
import { access } from "../../lib/access.js";
import { isProduction, isStaging, passkeyConfig } from "../../lib/config.js";
import { isTestMode, prisma } from "../../lib/prisma.js";
import { RateLimiter } from "../../lib/rateLimit.js";
import { idParam } from "../../lib/validators.js";
import { HttpError } from "../../middleware/error.js";
import { sendStaffSession } from "../admin/routes.js";
import { detectApp } from "../dev/apps.js";
import { loginIpBrake } from "../security/alerts.js";
import { notifyInBackground, notifyStaffLogin } from "../security/notify.js";
import { uaFamily } from "../security/routes.js";

/**
 * Fingerprint / Face ID sign-in (WebAuthn passkeys), for OWNER and DEVELOPER accounts only. A passkey sign-in issues the
 * same staff session as the password (same tokenVersion). "Sign out everywhere", a password change or reset and
 * deactivation also delete the passkeys (forgetAllDevices); an ordinary logout keeps them. Removing a passkey, or the account losing its role, ends its use.
 */
export const PASSKEY_ROLES: readonly StaffRole[] = access.full;
const canUsePasskey = (role: StaffRole) => PASSKEY_ROLES.includes(role);

const CHALLENGE_TTL_MS = 5 * 60_000;
const CHALLENGE_COOKIE = "bb_wa";
const challengeCookie = (): CookieOptions => ({
  httpOnly: true,
  sameSite: "strict",
  secure: isProduction,
  path: "/api/admin/auth/passkey",
});

/** Per IP: how often the login screen may ask for a challenge. Failed verifications also feed the login IP brake. */
export const passkeyOptionsLimiter = new RateLimiter(30, 15 * 60_000);
/** Per user: password re-checks when enrolling a phone. */
export const passkeyEnrolLimiter = new RateLimiter(5, 15 * 60_000);

type Purpose = "REGISTER" | "LOGIN";

/** Stores a single-use challenge and points this browser at it with a random id cookie. */
async function saveChallenge(res: Response, challenge: string, purpose: Purpose, userId?: number) {
  const id = randomBytes(32).toString("base64url");
  const now = Date.now();
  await prisma.webAuthnChallenge.deleteMany({ where: { expiresAt: { lt: new Date(now) } } });
  await prisma.webAuthnChallenge.create({
    data: { id, challenge, purpose, userId: userId ?? null, expiresAt: new Date(now + CHALLENGE_TTL_MS) },
  });
  res.cookie(CHALLENGE_COOKIE, id, { ...challengeCookie(), maxAge: CHALLENGE_TTL_MS });
}

/** Takes this browser's challenge out of the store (so it can never be used twice). Throws when missing or expired. */
async function takeChallenge(req: Request, res: Response, purpose: Purpose, userId?: number): Promise<string> {
  const id = req.cookies?.[CHALLENGE_COOKIE];
  res.clearCookie(CHALLENGE_COOKIE, challengeCookie());
  const row = typeof id === "string" && id.length <= 64 ? await prisma.webAuthnChallenge.findUnique({ where: { id } }) : null;
  // deleteMany's count makes two parallel requests with the same challenge race safely: only one gets it.
  const taken = row ? (await prisma.webAuthnChallenge.deleteMany({ where: { id: row.id } })).count === 1 : false;
  if (!row || !taken || row.purpose !== purpose || row.expiresAt.getTime() < Date.now() || (userId !== undefined && row.userId !== userId)) {
    throw new HttpError(400, "This request has expired. Please try again.");
  }
  return row.challenge;
}

// The browser's credential JSON: checked in depth by @simplewebauthn/server; here only its outline and size.
const credentialJson = z
  .object({ id: z.string().min(1).max(1024), rawId: z.string().min(1).max(1024), type: z.literal("public-key"), response: z.record(z.string(), z.unknown()) })
  .passthrough()
  .refine((v) => JSON.stringify(v).length <= 20_000, "Response too large");

const passkeySelect = { id: true, deviceName: true, createdAt: true, lastUsedAt: true } as const;

export const passkeyRouter = Router();

passkeyRouter.post("/login/options", async (req, res) => {
  passkeyOptionsLimiter.consume(req.ip ?? "unknown");
  const { rpID } = passkeyConfig();
  // No allowCredentials: the phone offers its own discoverable passkey for this site (usernameless).
  const options = await generateAuthenticationOptions({ rpID, userVerification: "required", timeout: CHALLENGE_TTL_MS });
  await saveChallenge(res, options.challenge, "LOGIN");
  res.json({ options });
});

passkeyRouter.post("/login/verify", async (req, res) => {
  const ip = req.ip ?? "unknown";
  loginIpBrake.check(ip);
  const parsed = z.object({ response: credentialJson }).safeParse(req.body);
  const expectedChallenge = await takeChallenge(req, res, "LOGIN");
  if (!parsed.success) throw new HttpError(400, "Invalid sign-in response");
  const response = parsed.data.response as unknown as AuthenticationResponseJSON;
  const passkey = await prisma.staffPasskey.findUnique({ where: { credentialId: response.id }, include: { user: true } });
  if (!passkey) {
    loginIpBrake.fail(ip);
    throw new HttpError(401, "This fingerprint / Face ID is not set up for sign-in. Use your password.");
  }
  const { user } = passkey;
  if (!user.active || user.deletedAt || !canUsePasskey(user.role)) {
    // The account may no longer use passkeys: they are removed so they cannot come back with a role change.
    await prisma.staffPasskey.deleteMany({ where: { userId: user.id } });
    throw new HttpError(403, "Fingerprint / Face ID sign-in is not available for this account. Use your password.");
  }
  const { rpID, origins } = passkeyConfig();
  let verified = false;
  let newCounter = 0;
  try {
    const result = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: origins,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: passkey.credentialId,
        publicKey: new Uint8Array(passkey.publicKey),
        counter: Number(passkey.counter),
        transports: passkey.transports as AuthenticatorTransport[],
      },
    });
    verified = result.verified;
    newCounter = result.authenticationInfo.newCounter;
  } catch (err) {
    console.error("[passkey] sign-in verification failed", err instanceof Error ? err.message : err);
  }
  if (!verified) {
    loginIpBrake.fail(ip);
    throw new HttpError(401, "Fingerprint / Face ID sign-in failed. Please try again.");
  }
  if (isStaging() && !user.isTester) throw new HttpError(403, "Test site: tester accounts only");
  await prisma.staffPasskey.update({ where: { id: passkey.id }, data: { counter: newCounter, lastUsedAt: new Date() } });
  const app = detectApp(req.headers);
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date(), lastLoginApp: app } });
  notifyInBackground(() => notifyStaffLogin(user, app, req.ip ?? null));
  await sendStaffSession(res, user);
});

passkeyRouter.use(requireStaff);

/** The signed-in user's own passkeys, and whether this account may add one. */
passkeyRouter.get("/", async (req, res) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.staff!.id }, select: { role: true } });
  const passkeys = await prisma.staffPasskey.findMany({ where: { userId: req.staff!.id }, select: passkeySelect, orderBy: { createdAt: "desc" } });
  res.json({ allowed: !isTestMode() && canUsePasskey(user.role), passkeys });
});

passkeyRouter.post("/register/options", async (req, res) => {
  if (isTestMode()) throw new HttpError(403, "Not available in test mode");
  const { password } = z.object({ password: z.string().min(1).max(200) }).parse(req.body);
  passkeyEnrolLimiter.consume(String(req.staff!.id));
  // The account's real role (not a staging act-as role) decides.
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.staff!.id } });
  if (!canUsePasskey(user.role)) throw new HttpError(403, "Fingerprint / Face ID sign-in is for owner and developer accounts only");
  if (!(await argon2.verify(user.passwordHash, password))) throw new HttpError(400, "Password is incorrect");
  const existing = await prisma.staffPasskey.findMany({ where: { userId: user.id }, select: { credentialId: true, transports: true } });
  const { rpID } = passkeyConfig();
  const options = await generateRegistrationOptions({
    rpName: "Boon Baby",
    rpID,
    userName: user.username,
    userDisplayName: user.name,
    userID: new TextEncoder().encode(`staff-${user.id}`),
    attestationType: "none",
    timeout: CHALLENGE_TTL_MS,
    excludeCredentials: existing.map((p) => ({ id: p.credentialId, transports: p.transports as AuthenticatorTransport[] })),
    authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "required", userVerification: "required" },
  });
  await saveChallenge(res, options.challenge, "REGISTER", user.id);
  res.json({ options });
});

passkeyRouter.post("/register/verify", async (req, res) => {
  if (isTestMode()) throw new HttpError(403, "Not available in test mode");
  const expectedChallenge = await takeChallenge(req, res, "REGISTER", req.staff!.id);
  const { response } = z.object({ response: credentialJson }).parse(req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.staff!.id }, select: { id: true, role: true } });
  if (!canUsePasskey(user.role)) throw new HttpError(403, "Fingerprint / Face ID sign-in is for owner and developer accounts only");
  const { rpID, origins } = passkeyConfig();
  let info;
  try {
    const result = await verifyRegistrationResponse({
      response: response as unknown as RegistrationResponseJSON,
      expectedChallenge,
      expectedOrigin: origins,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
    info = result.verified ? result.registrationInfo : undefined;
  } catch (err) {
    console.error("[passkey] enrol verification failed", err instanceof Error ? err.message : err);
  }
  if (!info) throw new HttpError(400, "Could not set up fingerprint / Face ID. Please try again.");
  const { credential } = info;
  const taken = await prisma.staffPasskey.findUnique({ where: { credentialId: credential.id }, select: { id: true } });
  if (taken) throw new HttpError(409, "This phone is already set up");
  const passkey = await prisma.staffPasskey.create({
    data: {
      userId: user.id,
      credentialId: credential.id,
      publicKey: Buffer.from(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports ?? [],
      deviceName: uaFamily(req.headers["user-agent"]) ?? "Phone",
    },
    select: passkeySelect,
  });
  res.status(201).json({ passkey });
});

passkeyRouter.delete("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { count } = await prisma.staffPasskey.deleteMany({ where: { id, userId: req.staff!.id } });
  if (!count) throw new HttpError(404, "Not found");
  res.status(204).end();
});

/** Owners and developers: every staff passkey, to see and revoke. */
export const passkeyAdminRouter = Router();
passkeyAdminRouter.use(requireStaff, requireRole(...PASSKEY_ROLES));

passkeyAdminRouter.get("/", async (_req, res) => {
  const passkeys = await prisma.staffPasskey.findMany({
    select: { ...passkeySelect, user: { select: { id: true, name: true, username: true, role: true } } },
    orderBy: { createdAt: "desc" },
  });
  res.json({ passkeys });
});

passkeyAdminRouter.delete("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { count } = await prisma.staffPasskey.deleteMany({ where: { id } });
  if (!count) throw new HttpError(404, "Not found");
  res.status(204).end();
});
