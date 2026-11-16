import { Prisma } from "../../generated/prisma/client.js";
import type { StaffRole } from "../../generated/prisma/enums.js";
import { activeGrantLocationIds } from "../../lib/access.js";
import { istDayStart } from "../../lib/istTime.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { createNotification } from "../security/notify.js";
import type { ApproveBody, RequestBody } from "./schema.js";

type Staff = { id: number; name: string; role: StaffRole };

const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;

/** Roles that must ask before using the POS at a shop they are not assigned to. */
export const REQUESTING_ROLES: readonly StaffRole[] = ["STAFF", "STORE_STAFF"];

/** The last millisecond of the IST day `at` falls in (23:59:59.999 IST). */
export const istDayEnd = (at = new Date()) => new Date(istDayStart(at).getTime() + DAY_MS - 1);

/** A grant's end: `hours` from `from`, or the end of that IST day when hours is null. */
export const grantEnd = (from: Date, hours: number | null) => (hours ? new Date(from.getTime() + hours * HOUR_MS) : istDayEnd(from));

const pendingKey = (userId: number, locationId: number) => `${userId}:${locationId}`;

/** Requests still pending from an earlier IST day lapse; the requester can ask again. */
export async function expireStalePending(now = new Date()) {
  await prisma.shopAccessRequest.updateMany({
    where: { status: "PENDING", createdAt: { lt: istDayStart(now) } },
    data: { status: "EXPIRED", pendingKey: null },
  });
}

const requestSelect = {
  id: true,
  note: true,
  requestedHours: true,
  status: true,
  createdAt: true,
  decidedAt: true,
  decisionNote: true,
  validFrom: true,
  validUntil: true,
  revokedAt: true,
  location: { select: { id: true, name: true, code: true } },
  user: { select: { id: true, name: true, username: true, role: true, locations: { select: { location: { select: { id: true, name: true } } } } } },
  decidedBy: { select: { name: true } },
  revokedBy: { select: { name: true } },
} satisfies Prisma.ShopAccessRequestSelect;

type Row = Prisma.ShopAccessRequestGetPayload<{ select: typeof requestSelect }>;

const toItem = ({ user, decidedBy, revokedBy, ...r }: Row) => ({
  ...r,
  user: { id: user.id, name: user.name, username: user.username, role: user.role },
  assignedShops: user.locations.map((l) => l.location),
  decidedBy: decidedBy?.name ?? null,
  revokedBy: revokedBy?.name ?? null,
});

/**
 * The POS shop picker's view for a limited role: every active shop with whether the caller is assigned, holds a
 * valid grant (and until when), has a request waiting, and the latest decision from today.
 */
export async function myShops(staff: Staff, now = new Date()) {
  await expireStalePending(now);
  const [shops, assigned, granted, requests] = await Promise.all([
    prisma.location.findMany({ where: { type: "STORE", active: true }, select: { id: true, name: true, code: true }, orderBy: { id: "asc" } }),
    prisma.staffLocation.findMany({ where: { userId: staff.id }, select: { locationId: true } }),
    activeGrantLocationIds(staff.id, now),
    prisma.shopAccessRequest.findMany({
      where: { userId: staff.id, OR: [{ status: "PENDING" }, { status: "APPROVED" }, { decidedAt: { gte: istDayStart(now) } }, { revokedAt: { gte: istDayStart(now) } }] },
      select: { id: true, locationId: true, status: true, note: true, requestedHours: true, createdAt: true, decisionNote: true, validUntil: true, revokedAt: true },
      orderBy: { id: "desc" },
    }),
  ]);
  const assignedIds = new Set(assigned.map((a) => a.locationId));
  return {
    items: shops.map((shop) => {
      const mine = requests.filter((r) => r.locationId === shop.id);
      const grant = granted.includes(shop.id) ? mine.find((r) => r.status === "APPROVED") : undefined;
      const pending = mine.find((r) => r.status === "PENDING");
      const decided = mine.find((r) => r.status === "DENIED" || (r.status === "CANCELLED" && r.revokedAt) || r.status === "EXPIRED");
      return {
        ...shop,
        assigned: assignedIds.has(shop.id),
        grant: grant ? { id: grant.id, validUntil: grant.validUntil } : null,
        pending: pending ? { id: pending.id, note: pending.note, requestedHours: pending.requestedHours, createdAt: pending.createdAt } : null,
        lastDecision:
          decided && !pending && !grant
            ? { status: decided.revokedAt ? ("REVOKED" as const) : decided.status, decisionNote: decided.decisionNote }
            : null,
      };
    }),
  };
}

/** A limited role asks to use the POS at a shop. 409 when they already can, or already asked. */
export async function createRequest(staff: Staff, body: RequestBody) {
  if (!REQUESTING_ROLES.includes(staff.role)) throw new HttpError(400, "You can already use every shop");
  const shop = await prisma.location.findFirst({ where: { id: body.locationId, type: "STORE", active: true }, select: { id: true, name: true } });
  if (!shop) throw new HttpError(404, "Shop not found");
  const assigned = await prisma.staffLocation.findUnique({ where: { userId_locationId: { userId: staff.id, locationId: shop.id } } });
  if (assigned || (await activeGrantLocationIds(staff.id)).includes(shop.id)) throw new HttpError(409, "You already have access to this shop");
  await expireStalePending();
  try {
    const row = await prisma.shopAccessRequest.create({
      data: { userId: staff.id, locationId: shop.id, note: body.note, requestedHours: body.hours, pendingKey: pendingKey(staff.id, shop.id) },
      select: { id: true, status: true, createdAt: true },
    });
    return { request: row, shop };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new HttpError(409, "You have already asked for access to this shop");
    }
    throw err;
  }
}

/** The requester withdraws their own pending request. */
export async function cancelRequest(staff: Staff, id: number) {
  const done = await prisma.shopAccessRequest.updateMany({
    where: { id, userId: staff.id, status: "PENDING" },
    data: { status: "CANCELLED", pendingKey: null },
  });
  if (done.count === 0) throw new HttpError(404, "No pending request to cancel");
}

/** Ops lists: pending requests, grants valid now, or everything decided (latest first). */
export async function list(view: "pending" | "active" | "history", now = new Date()) {
  await expireStalePending(now);
  const where: Prisma.ShopAccessRequestWhereInput =
    view === "pending"
      ? { status: "PENDING" }
      : view === "active"
        ? { status: "APPROVED", validUntil: { gt: now } }
        : { OR: [{ status: { notIn: ["PENDING", "APPROVED"] } }, { status: "APPROVED", validUntil: { lte: now } }] };
  const rows = await prisma.shopAccessRequest.findMany({
    where,
    select: requestSelect,
    orderBy: view === "history" ? { createdAt: "desc" } : { createdAt: "asc" },
    take: view === "history" ? 200 : 500,
  });
  return { items: rows.map(toItem) };
}

/** Pending requests waiting for an owner decision (the ops nav badge). */
export const pendingCount = async (now = new Date()) => {
  await expireStalePending(now);
  return prisma.shopAccessRequest.count({ where: { status: "PENDING" } });
};

/** Who and where, for the activity feed and notifications. */
async function describe(id: number) {
  const row = await prisma.shopAccessRequest.findUnique({
    where: { id },
    select: { userId: true, user: { select: { name: true } }, location: { select: { name: true } }, validUntil: true },
  });
  if (!row) throw new HttpError(404, "Request not found");
  return { userId: row.userId, userName: row.user.name, shopName: row.location.name, validUntil: row.validUntil };
}

/** Grants access from now: `body.hours`, else the hours asked for; null means until 23:59 IST today. */
export async function approve(actor: Staff, id: number, body: ApproveBody, now = new Date()) {
  await expireStalePending(now);
  const row = await prisma.shopAccessRequest.findUnique({ where: { id }, select: { status: true, requestedHours: true } });
  if (!row) throw new HttpError(404, "Request not found");
  const hours = body.hours === undefined ? row.requestedHours : body.hours;
  const done = await prisma.shopAccessRequest.updateMany({
    where: { id, status: "PENDING" },
    data: {
      status: "APPROVED",
      pendingKey: null,
      decidedById: actor.id,
      decidedAt: now,
      decisionNote: body.note ?? null,
      validFrom: now,
      validUntil: grantEnd(now, hours),
    },
  });
  if (done.count === 0) throw new HttpError(409, row.status === "PENDING" ? "This request has lapsed" : "This request has already been decided");
  return describe(id);
}

export async function deny(actor: Staff, id: number, reason: string, now = new Date()) {
  const done = await prisma.shopAccessRequest.updateMany({
    where: { id, status: "PENDING" },
    data: { status: "DENIED", pendingKey: null, decidedById: actor.id, decidedAt: now, decisionNote: reason },
  });
  if (done.count === 0) {
    if (!(await prisma.shopAccessRequest.findUnique({ where: { id }, select: { id: true } }))) throw new HttpError(404, "Request not found");
    throw new HttpError(409, "This request has already been decided");
  }
  return describe(id);
}

/** Ends an active grant now. The access check only honours APPROVED rows, so it stops working on the next request. */
export async function revoke(actor: Staff, id: number, reason: string | null | undefined, now = new Date()) {
  const done = await prisma.shopAccessRequest.updateMany({
    where: { id, status: "APPROVED", validUntil: { gt: now } },
    data: { status: "CANCELLED", revokedById: actor.id, revokedAt: now, ...(reason ? { decisionNote: reason } : {}) },
  });
  if (done.count === 0) throw new HttpError(409, "There is no active access to revoke");
  return describe(id);
}

/** Owners and developers get the request in-app and by Web Push (category APPROVAL). */
export async function notifyRequested(id: number, staff: Staff, shopName: string, note: string, hours: number | null) {
  const asked = hours ? `${hours} ${hours === 1 ? "hour" : "hours"}` : "today";
  await createNotification({
    category: "APPROVAL",
    kind: "shop-access",
    key: `shop-access-${id}`,
    dedupeKey: `shop-access-${id}`,
    summary: `${staff.name} asks to use the till at ${shopName} (${asked}): ${note}`,
    app: "pos",
    actorUserId: staff.id,
    path: "/shop-access",
  });
}
