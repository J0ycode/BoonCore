import argon2 from "argon2";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { RateLimiter } from "../../lib/rateLimit.js";
import { HttpError } from "../../middleware/error.js";

export const reauthLimiter = new RateLimiter(10, 15 * 60_000);

export const currentPassword = z.string().min(1, "Enter your password to confirm").max(200);

/** Sensitive changes need the signed-in staff member's own password in the same request. */
export async function assertCurrentPassword(staffId: number, password: string) {
  reauthLimiter.consume(String(staffId));
  const user = await prisma.user.findUnique({ where: { id: staffId }, select: { passwordHash: true } });
  if (!user || !(await argon2.verify(user.passwordHash, password))) {
    throw new HttpError(400, "Your password is incorrect");
  }
}
