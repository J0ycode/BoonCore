import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { PhoneLogin } from "../../lib/auth.js";
import { prisma } from "../../lib/prisma.js";
import { indianPhone, personName } from "../../lib/validators.js";
import { logActivity } from "../activity/log.js";
import { customerSelect } from "./service.js";

export const phoneLoginBody = z.object({ name: personName, phone: indianPhone }).strict();

const words = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z\s]/g, "")
    .split(/\s+/)
    .filter((w) => w.length > 1);

/** Loose match: any shared word ("Anu" vs "Anu Joseph"), or one first name starting with the other ("Anu" vs "Anupama"). */
export function namesRoughlyMatch(a: string, b: string) {
  const x = words(a);
  const y = words(b);
  if (!x.length || !y.length) return false;
  if (x.some((w) => y.includes(w))) return true;
  return x[0].startsWith(y[0]) || y[0].startsWith(x[0]);
}

type AddressLike = { name: string; phone: string; line1: string; line2: string | null; landmark: string | null };

/** Hides the house/street lines and all but the last 4 phone digits; city, state and pincode stay. */
export function maskAddress<T extends AddressLike>(a: T): T {
  return { ...a, name: a.name.slice(0, 1) + "•••", phone: `••••••${a.phone.slice(-4)}`, line1: "•••• (hidden)", line2: null, landmark: null };
}

/** What a phone + name session may see of the account: the name typed at sign-in, never the stored name or email. */
export function phoneSessionCustomer<T extends { id: number; phone: string | null }>(customer: T, session: PhoneLogin) {
  return { id: customer.id, name: session.name, phone: customer.phone, email: null, limited: true as const };
}

/**
 * Signs in (or signs up) by phone + name without proof of the number. An existing account is used even when the name
 * does not match, so the stored name is never confirmed or revealed; the mismatch is logged as a security event.
 */
export async function phoneLogin(name: string, phone: string) {
  const existing = await prisma.customer.findUnique({ where: { phone }, select: { ...customerSelect, tokenVersion: true } });
  const customer = existing ?? (await prisma.customer.create({ data: { name, phone }, select: { ...customerSelect, tokenVersion: true } }));
  const matched = !existing || namesRoughlyMatch(existing.name, name);
  const session: PhoneLogin = { sid: randomBytes(18).toString("base64url"), name };
  logActivity({
    actorType: "CUSTOMER",
    actorId: customer.id,
    actorName: name,
    customerId: customer.id,
    app: "shop",
    method: "POST",
    route: "/api/auth/phone-login",
    category: "auth",
    targetType: "Customer",
    targetId: String(customer.id),
    status: 200,
    severity: matched ? "WARNING" : "SECURITY",
    summary: existing
      ? `Phone + name sign-in (unverified) to ${phone}${matched ? "" : `: name typed "${name}" does not match the account`}`
      : `New account by phone + name sign-in (unverified) for ${phone}`,
  });
  return { customer, session, tokenVersion: customer.tokenVersion };
}
