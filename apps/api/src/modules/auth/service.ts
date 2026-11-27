import { randomInt, timingSafeEqual } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { getOtpSender } from "./otpSender.js";

export const OTP_TTL_MS = 10 * 60_000;
export const OTP_COOLDOWN_SECONDS = 60;
export const OTP_MAX_ATTEMPTS = 5;

export const customerSelect = { id: true, name: true, phone: true, email: true } as const;

export async function requestOtp(name: string, phone: string, ip: string) {
  const now = new Date();
  await prisma.otpRequest.deleteMany({ where: { expiresAt: { lte: now } } });

  const latest = await prisma.otpRequest.findFirst({ where: { phone }, orderBy: { createdAt: "desc" } });
  if (latest) {
    const waited = (now.getTime() - latest.createdAt.getTime()) / 1000;
    if (waited < OTP_COOLDOWN_SECONDS) {
      throw new HttpError(429, "Please wait before requesting another OTP", {
        retryAfterSeconds: Math.ceil(OTP_COOLDOWN_SECONDS - waited),
      });
    }
  }

  // A pending code is never replaced: a resend re-delivers it, so a third party requesting this phone
  // cannot invalidate a code the customer may already have. Expired rows were deleted above.
  if (latest) {
    await getOtpSender().send({ phone, name: latest.name, otp: latest.otp, expiresAt: latest.expiresAt });
    return;
  }

  const otp = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);
  const [, created] = await prisma.$transaction([
    prisma.otpRequest.deleteMany({ where: { phone } }),
    prisma.otpRequest.create({ data: { name, phone, otp, expiresAt, ip } }),
  ]);

  try {
    await getOtpSender().send({ phone, name, otp, expiresAt });
  } catch (err) {
    await prisma.otpRequest.deleteMany({ where: { id: created.id } });
    throw err;
  }
}

const otpEquals = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export async function verifyOtp(phone: string, otp: string, signedInCustomerId: number | null = null) {
  const req = await prisma.otpRequest.findFirst({ where: { phone }, orderBy: { createdAt: "desc" } });
  if (!req || req.expiresAt <= new Date()) {
    if (req) await prisma.otpRequest.deleteMany({ where: { id: req.id } });
    throw new HttpError(400, "OTP expired or not requested. Please request a new one");
  }

  // Every try spends an attempt atomically BEFORE the comparison, so concurrent guesses cannot exceed the budget.
  const spent = await prisma.otpRequest.updateMany({
    where: { id: req.id, attempts: { lt: OTP_MAX_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  if (spent.count === 0) {
    await prisma.otpRequest.deleteMany({ where: { id: req.id } });
    throw new HttpError(400, "Too many wrong attempts. Please request a new OTP");
  }

  if (!otpEquals(req.otp, otp)) {
    const row = await prisma.otpRequest.findUnique({ where: { id: req.id }, select: { attempts: true } });
    const attempts = row?.attempts ?? OTP_MAX_ATTEMPTS;
    if (attempts >= OTP_MAX_ATTEMPTS) {
      await prisma.otpRequest.deleteMany({ where: { id: req.id } });
      throw new HttpError(400, "Too many wrong attempts. Please request a new OTP");
    }
    throw new HttpError(400, "Incorrect OTP", { attemptsLeft: OTP_MAX_ATTEMPTS - attempts });
  }

  // Deleting makes the OTP single-use even under concurrent verifies: only the request that deletes the row signs in.
  const used = await prisma.otpRequest.deleteMany({ where: { id: req.id } });
  if (used.count === 0) throw new HttpError(400, "OTP expired or not requested. Please request a new one");
  return customerForPhone(phone, req.name, signedInCustomerId);
}

/** The customer a proven phone signs in as (shared by the OTP and WhatsApp logins). */
export async function customerForPhone(phone: string, name: string, signedInCustomerId: number | null = null) {
  // A signed-in account without a phone (made by Google or an email code) takes the proven phone, unless another
  // account already has it: then that phone's own account signs in, as before.
  if (signedInCustomerId) {
    const [owner, current] = await Promise.all([
      prisma.customer.findUnique({ where: { phone }, select: { id: true } }),
      prisma.customer.findUnique({ where: { id: signedInCustomerId }, select: { phone: true } }),
    ]);
    if (!owner && current && current.phone === null) {
      return prisma.customer.update({ where: { id: signedInCustomerId }, data: { phone }, select: { ...customerSelect, tokenVersion: true } });
    }
  }

  return prisma.customer.upsert({
    where: { phone },
    create: { phone, name },
    update: {},
    select: { ...customerSelect, tokenVersion: true },
  });
}
