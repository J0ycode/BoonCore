import type { Prisma } from "../../generated/prisma/client.js";
import { WALK_IN_PHONE } from "../pos/service.js";

/**
 * Who belongs to which panel. The website admin sees website customers, the POS sees shop customers, ops sees both.
 * A customer can be both and then shows in both lists.
 *
 * "shop": the customer orders a POS bill (optionally only at some shops, and only since a date, for limited staff).
 */
export type CustomerScope = { kind: "website" } | { kind: "shop"; locationIds: number[] | null; since?: Date };

/** The orders a scope may see: ONLINE orders for the website, POS bills (at the allowed shops) for the shop. */
export function scopedOrders(scope: CustomerScope): Prisma.OrderWhereInput {
  if (scope.kind === "website") return { channel: "ONLINE" };
  return {
    channel: "POS",
    ...(scope.locationIds && { posSale: { locationId: { in: scope.locationIds } } }),
    ...(scope.since && { createdAt: { gte: scope.since } }),
  };
}

/**
 * Website customer: at least one ONLINE order, or a website account. The Customer model has no "last login" or
 * "signed up on" field, so a website account is anything only the website creates: a Google login (googleSub), an
 * email proven by Google or an email code (emailVerifiedAt), a cart, wishlist, saved address or review. The till
 * creates customers with a phone and name only, so a POS-only customer has none of these.
 */
export const websiteCustomer: Prisma.CustomerWhereInput = {
  OR: [
    { orders: { some: { channel: "ONLINE" } } },
    { googleSub: { not: null } },
    { emailVerifiedAt: { not: null } },
    { cart: { isNot: null } },
    { wishlist: { some: {} } },
    { addresses: { some: {} } },
    { reviews: { some: {} } },
  ],
};

/** The shared walk-in customer holds every anonymous till bill; it is not a person, so it is never listed. */
// `phone: { not }` alone is SQL `<>`, which also drops the null phones of Google and email accounts.
export const notWalkIn: Prisma.CustomerWhereInput = { OR: [{ phone: null }, { phone: { not: WALK_IN_PHONE } }] };

export function customerInScope(scope: CustomerScope): Prisma.CustomerWhereInput {
  const member = scope.kind === "website" ? websiteCustomer : { orders: { some: scopedOrders(scope) } };
  return { AND: [notWalkIn, member] };
}

/** Name or email contains the text; phone contains its digits (3 or more, so "9" does not match everyone). */
export function customerSearch(q: string): Prisma.CustomerWhereInput {
  const digits = q.replace(/\D/g, "");
  return {
    OR: [
      { name: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
      ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : []),
    ],
  };
}
