import type { CookieOptions, Request, RequestHandler, Response } from "express";
import jwt from "jsonwebtoken";
import type { StaffRole } from "../generated/prisma/enums.js";
import { HttpError } from "../middleware/error.js";
import { ACTING_ROLES, type ActingRole, customerJwtSecret, isProduction, isStaging, staffJwtSecret } from "./config.js";
import { isTestMode, mainPrisma, prisma, runWithClient } from "./prisma.js";
import { isTestRole, sandboxFor, type TestRole } from "./testSandbox.js";

declare global {
  namespace Express {
    interface Request {
      customerId?: number;
      /** Set when the customer signed in with phone + name only (no code): the id of that unverified session. */
      phoneLoginSession?: PhoneLogin;
      staff?: { id: number; name: string; username: string; role: StaffRole; canSendOtp: boolean; shops?: number[] };
      /** Staging only: the signed-in user is a tester (req.staff.role is then the role it acts as, if one was chosen). */
      tester?: { realRole: StaffRole; actingAs: ActingRole | null };
      /** Set for a TEST login: the role it chose at sign-in. Its requests run on the test sandbox database. */
      testRole?: TestRole;
    }
  }
}

const ISSUER = "boon-baby-api";
const sessions = {
  customer: { cookie: "bb_session", audience: "customer", path: "/api", maxAgeMs: 30 * 24 * 3600_000, secret: customerJwtSecret },
  staff: { cookie: "bb_staff", audience: "staff", path: "/api/admin", maxAgeMs: 12 * 3600_000, secret: staffJwtSecret },
} as const;
type Kind = keyof typeof sessions;
export const STAFF_SESSION_MAX_AGE_MS = sessions.staff.maxAgeMs;

const cookieOptions = (kind: Kind): CookieOptions => ({
  httpOnly: true,
  sameSite: "lax",
  secure: isProduction,
  path: sessions[kind].path,
});

/**
 * `version` is the user's tokenVersion; bumping it in the DB invalidates every session issued before. `testRole` is the
 * role a TEST login chose at sign-in, carried in the signed token.
 */
/** `act`: staging testers only, the role (and shops) chosen with the role switch. */
export type ActingClaim = { role: ActingRole; shops?: number[] };

/** An unverified phone + name sign-in: random session id and the name typed at sign-in. */
export type PhoneLogin = { sid: string; name: string };

/** `pl`: customer sessions from the unverified phone + name sign-in carry a random session id (limited access). */
export function setSession(res: Response, kind: Kind, subjectId: number, version = 0, testRole?: TestRole, act?: ActingClaim, pl?: PhoneLogin) {
  // Inside a test-mode request ids are sandbox ids, which can belong to someone else on the live database: no session
  // may ever be issued from one.
  if (isTestMode()) throw new HttpError(403, "Test mode: sign-in sessions cannot be changed. Sign out and back in.");
  // The staging site lets only staff testers sign in; customer sign-in would send real OTPs.
  if (isStaging() && kind === "customer") throw new HttpError(403, "Test site: tester accounts only");
  const s = sessions[kind];
  const token = jwt.sign({ ver: version, ...(testRole && { as: testRole }), ...(act && { act }), ...(pl && { pl: pl.sid, pn: pl.name }) }, s.secret(), {
    algorithm: "HS256",
    subject: String(subjectId),
    audience: s.audience,
    issuer: ISSUER,
    expiresIn: Math.floor(s.maxAgeMs / 1000),
  });
  // Staff get a browser-session cookie (gone when the browser closes; the token itself still expires after 12 h). The
  // staff apps also end it when the last tab closes. Customers stay signed in for 30 days.
  res.cookie(s.cookie, token, kind === "staff" ? cookieOptions(kind) : { ...cookieOptions(kind), maxAge: s.maxAgeMs });
  // Lets the activity log name who just signed in (req.staff / req.customerId are not set on a login request).
  res.locals.sessionSubject = { kind, id: subjectId };
}

export function clearSession(res: Response, kind: Kind) {
  res.clearCookie(sessions[kind].cookie, cookieOptions(kind));
}

/** Returns the subject id and token version of a valid session cookie, or null. */
function readSession(
  cookies: Record<string, string> | undefined,
  kind: Kind,
): { id: number; ver: number; exp?: number; as?: TestRole; act?: ActingClaim; pl?: PhoneLogin } | null {
  const s = sessions[kind];
  const token = cookies?.[s.cookie];
  if (!token) return null;
  try {
    const payload = jwt.verify(token, s.secret(), { algorithms: ["HS256"], audience: s.audience, issuer: ISSUER });
    if (typeof payload !== "object") return null;
    const id = Number(payload.sub);
    const ver = typeof payload.ver === "number" ? payload.ver : 0;
    const exp = typeof payload.exp === "number" ? payload.exp : undefined;
    const as = isTestRole(payload.as) ? payload.as : undefined;
    const pl =
      typeof payload.pl === "string" && /^[\w-]{16,64}$/.test(payload.pl) ? { sid: payload.pl, name: typeof payload.pn === "string" ? payload.pn : "" } : undefined;
    return Number.isInteger(id) && id > 0 ? { id, ver, exp, as, act: parseAct(payload.act), pl } : null;
  } catch {
    return null;
  }
}

function parseAct(raw: unknown): ActingClaim | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { role, shops } = raw as { role?: unknown; shops?: unknown };
  if (!(ACTING_ROLES as readonly unknown[]).includes(role)) return undefined;
  const ids = Array.isArray(shops) && shops.every((n) => Number.isInteger(n) && n > 0) ? (shops as number[]) : undefined;
  return { role: role as ActingRole, ...(ids && { shops: ids }) };
}

/** The user id in a valid staff session cookie (for a TEST login: its real, live account), or null. */
export const readStaffSubject = (cookies: Record<string, string> | undefined) => readSession(cookies, "staff")?.id ?? null;

/**
 * The signed-in customer's id, or null for a guest (clears a stale or revoked cookie). Never throws for a missing session.
 * Deny by default: an unverified phone + name session counts as signed out (cookie kept) unless the caller passes
 * `allowPhoneLogin`, so it can never link a Google, email or verified phone to the account it claimed.
 */
export async function optionalCustomerId(req: Request, res: Response, allowPhoneLogin = false): Promise<number | null> {
  const session = readSession(req.cookies, "customer");
  const found =
    session && (await prisma.customer.findUnique({ where: { id: session.id }, select: { id: true, tokenVersion: true } }));
  // Logout bumps tokenVersion, which ends every older session.
  if (!found || found.tokenVersion !== session.ver) {
    if (session) clearSession(res, "customer");
    return null;
  }
  if (session.pl && !allowPhoneLogin) return null;
  res.locals.customerId = found.id;
  res.locals.phoneLoginSession = session.pl;
  return found.id;
}

/** True when the request carries a valid-looking phone + name session cookie (signature checked, not the DB). */
export const hasPhoneLoginCookie = (req: Request) => Boolean(readSession(req.cookies, "customer")?.pl);

const customerGuard =
  (allowPhoneLogin: boolean): RequestHandler =>
  async (req, res, next) => {
    const id = await optionalCustomerId(req, res, allowPhoneLogin);
    if (!id) {
      if (hasPhoneLoginCookie(req)) throw new HttpError(403, "Not available when signed in with phone and name");
      throw new HttpError(401, "Please log in");
    }
    req.customerId = id;
    req.phoneLoginSession = res.locals.phoneLoginSession;
    next();
  };

/** A fully signed-in customer. Phone + name sessions get 403; allowlisted routes use requirePhoneOrCustomer. */
export const requireCustomer = customerGuard(false);

/** Allowlist only: routes that limit what a phone + name session sees (cart, addresses, checkout, own orders). */
export const requirePhoneOrCustomer = customerGuard(true);

const LAST_SEEN_INTERVAL_MS = 5 * 60_000;

export const requireStaff: RequestHandler = async (req, res, next) => {
  const session = readSession(req.cookies, "staff");
  const found =
    session &&
    (await mainPrisma.user.findUnique({
      where: { id: session.id },
      select: { id: true, name: true, username: true, role: true, canSendOtp: true, tokenVersion: true, active: true, lastSeenAt: true, isTester: true },
    }));
  // A password change bumps tokenVersion, which ends every older session. Deactivated staff are signed out too.
  // A TEST login is valid only with the role it chose at sign-in; any other login must not carry one.
  const testOk = found ? (found.role === "TEST") === Boolean(session?.as) : false;
  const user = found && found.active && found.tokenVersion === session.ver && testOk ? found : null;
  if (!user) {
    if (session) clearSession(res, "staff");
    throw new HttpError(401, "Staff login required");
  }
  req.staff = { id: user.id, name: user.name, username: user.username, role: user.role, canSendOtp: user.canSendOtp };
  if (isStaging()) {
    // Login already refuses non-testers here; a session from before the flag was removed ends now.
    if (!user.isTester) {
      clearSession(res, "staff");
      throw new HttpError(403, "Test site: tester accounts only");
    }
    const act = session?.act;
    req.tester = { realRole: user.role, actingAs: act?.role ?? null };
    if (act) req.staff = { ...req.staff, role: act.role, ...(act.shops && { shops: act.shops }) };
  }
  // When this staff session ends; desktop push subscriptions stop at that time.
  res.locals.staffSessionExpiresAt = new Date(session?.exp ? session.exp * 1000 : Date.now() + STAFF_SESSION_MAX_AGE_MS);
  // "Last seen" for ops: at most one write per user per 5 minutes, and never blocking the request.
  const now = new Date();
  if (!user.lastSeenAt || now.getTime() - user.lastSeenAt.getTime() > LAST_SEEN_INTERVAL_MS) {
    mainPrisma.user.updateMany({ where: { id: user.id }, data: { lastSeenAt: now } }).catch(() => undefined);
  }
  const testRole = session?.as;
  if (user.role !== "TEST" || !testRole) return next();
  // Test mode: the rest of the request acts as the sandbox user for the chosen role, on the sandbox database.
  const sandbox = await sandboxFor(testRole);
  const actor = await sandbox.client.user.findUniqueOrThrow({ where: { id: sandbox.userId }, select: { id: true, name: true, username: true, role: true, canSendOtp: true } });
  req.staff = { ...actor, name: `${actor.name} (${user.name})` };
  req.testRole = testRole;
  res.locals.testMode = true;
  runWithClient({ client: sandbox.client, testRole }, next);
};

/** Use after requireStaff. Rejects signed-in staff whose role is not in `roles`. */
export function requireRole(...roles: readonly StaffRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.staff || !roles.includes(req.staff.role)) throw new HttpError(403, "You do not have access to this");
    next();
  };
}
