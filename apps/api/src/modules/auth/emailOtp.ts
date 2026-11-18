import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { customerJwtSecret } from "../../lib/config.js";
import { getMailer, mailConfigured } from "../../lib/mailer.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { customerSelect } from "./service.js";

export const EMAIL_OTP_TTL_MS = 10 * 60_000;
export const EMAIL_OTP_COOLDOWN_SECONDS = 60;
export const EMAIL_OTP_MAX_ATTEMPTS = 5;

/** Keyed hash: a leaked table does not reveal codes, and 6 digits cannot be brute-forced offline without the server key. */
const hashCode = (email: string, code: string) => createHmac("sha256", customerJwtSecret()).update(`email-otp|${email}|${code}`).digest("hex");

const sameHash = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** "Email me a code" shows in the shop only when real email can be sent. */
export const emailLoginAvailable = () => mailConfigured();

/** Sends a new 6-digit code (replacing any pending one). The caller has already applied the per-email and per-IP limits. */
export async function requestEmailOtp(email: string, ip: string, now = new Date()) {
  if (!emailLoginAvailable()) throw new HttpError(404, "Email sign-in is not available");
  await prisma.emailOtp.deleteMany({ where: { expiresAt: { lte: now } } });
  const latest = await prisma.emailOtp.findFirst({ where: { email }, orderBy: { createdAt: "desc" } });
  if (latest) {
    const waited = (now.getTime() - latest.createdAt.getTime()) / 1000;
    if (waited < EMAIL_OTP_COOLDOWN_SECONDS) {
      throw new HttpError(429, "Please wait before requesting another code", { retryAfterSeconds: Math.ceil(EMAIL_OTP_COOLDOWN_SECONDS - waited) });
    }
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const [, created] = await prisma.$transaction([
    prisma.emailOtp.deleteMany({ where: { email } }),
    prisma.emailOtp.create({ data: { email, codeHash: hashCode(email, code), createdAt: now, expiresAt: new Date(now.getTime() + EMAIL_OTP_TTL_MS), ip } }),
  ]);
  try {
    await getMailer().send({
      to: email,
      subject: `Your Boon Baby login code: ${code}`,
      text: `Your Boon Baby login code is ${code}. It expires in 10 minutes.\n\nIf you did not ask for it, ignore this email. Never share the code with anyone.`,
    });
  } catch (err) {
    await prisma.emailOtp.deleteMany({ where: { id: created.id } });
    throw err;
  }
}

/** Checks the code (single use, 10 minutes, 5 tries) and returns the customer it signs in, linking or creating as needed. */
export async function verifyEmailOtp(email: string, code: string, signedInCustomerId: number | null, name?: string) {
  const req = await prisma.emailOtp.findFirst({ where: { email }, orderBy: { createdAt: "desc" } });
  if (!req || req.expiresAt <= new Date()) {
    if (req) await prisma.emailOtp.deleteMany({ where: { id: req.id } });
    throw new HttpError(400, "Code expired or not requested. Please request a new one");
  }
  // Every try spends an attempt atomically BEFORE the code is compared, so parallel guesses cannot exceed the limit.
  const spent = await prisma.emailOtp.updateMany({ where: { id: req.id, attempts: { lt: EMAIL_OTP_MAX_ATTEMPTS } }, data: { attempts: { increment: 1 } } });
  if (spent.count === 0) {
    await prisma.emailOtp.deleteMany({ where: { id: req.id } });
    throw new HttpError(400, "Too many wrong attempts. Please request a new code");
  }
  if (!sameHash(req.codeHash, hashCode(email, code))) {
    const row = await prisma.emailOtp.findUnique({ where: { id: req.id }, select: { attempts: true } });
    const attempts = row?.attempts ?? EMAIL_OTP_MAX_ATTEMPTS;
    if (attempts >= EMAIL_OTP_MAX_ATTEMPTS) {
      await prisma.emailOtp.deleteMany({ where: { id: req.id } });
      throw new HttpError(400, "Too many wrong attempts. Please request a new code");
    }
    throw new HttpError(400, "Incorrect code", { attemptsLeft: EMAIL_OTP_MAX_ATTEMPTS - attempts });
  }
  // Single use: only the request that deletes the row signs in.
  const used = await prisma.emailOtp.deleteMany({ where: { id: req.id } });
  if (used.count === 0) throw new HttpError(400, "Code expired or not requested. Please request a new one");
  return customerForVerifiedEmail(email, signedInCustomerId, name);
}

/**
 * A proven email signs in the account that verified it before; signed in, it is added to the current account. An account
 * where the address was only typed in is never taken over (someone may have entered another person's email).
 */
async function customerForVerifiedEmail(email: string, signedInCustomerId: number | null, name?: string) {
  const select = { ...customerSelect, tokenVersion: true } as const;
  const owner = await prisma.customer.findFirst({ where: { email, emailVerifiedAt: { not: null } }, orderBy: { id: "asc" }, select });
  if (signedInCustomerId) {
    if (owner && owner.id !== signedInCustomerId) throw new HttpError(409, "This email is already verified on another Boon Baby account");
    const customer = await prisma.customer.update({
      where: { id: signedInCustomerId },
      data: { email, emailVerifiedAt: new Date() },
      select,
    });
    return { customer, created: false };
  }
  if (owner) return { customer: owner, created: false };
  const customer = await prisma.customer.create({
    data: { name: name || email.split("@")[0].slice(0, 100) || "Boon Baby customer", email, emailVerifiedAt: new Date() },
    select,
  });
  return { customer, created: true };
}
