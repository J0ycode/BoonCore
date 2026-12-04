import type { RequestHandler } from "express";
import type { StaffRole } from "../generated/prisma/enums.js";
import { HttpError } from "../middleware/error.js";
import { logSystemActivity } from "../modules/activity/log.js";
import { prisma } from "./prisma.js";

/** Which roles may use each area of the staff API. Server-side enforcement; the apps only hide what these reject. */
export const access = {
  /** Orders, settings, dashboard, CMS, ops (customers, reports). */
  full: ["DEVELOPER", "OWNER"],
  /** Ops "Roles" (every login ID, password and shop assignment) and ops settings & security (service keys, vault, audit log). */
  admin: ["DEVELOPER"],
  /** Website products and all inventory writes. */
  catalog: ["DEVELOPER", "OWNER", "STORE_STAFF"],
  /** Read-only stock levels and locations; STAFF limited to their allowed shops. */
  stockView: ["DEVELOPER", "OWNER", "STORE_STAFF", "STAFF"],
  /** The shop till; STAFF and STORE_STAFF limited to their allowed shops. */
  pos: ["DEVELOPER", "OWNER", "STAFF", "STORE_STAFF"],
  /** Developer dashboard: performance, health, errors. */
  dev: ["DEVELOPER"],
} as const satisfies Record<string, readonly StaffRole[]>;

export const hasFullAccess = (role: StaffRole) => (access.full as readonly StaffRole[]).includes(role);

/** `shops`: a staging tester acting as STAFF or STORE_STAFF; replaces the user's own shop assignments and grants. */
export type StaffRef = { id: number; role: StaffRole; shops?: number[] };

/**
 * "pos": the till, shop stock, cash and shop attendance, where STAFF and STORE_STAFF are limited to their shops.
 * "inventory": the store system's stock views, where only STAFF are limited (STORE_STAFF work across every location).
 */
export type AccessScope = "pos" | "inventory";

/**
 * Locations of the user's APPROVED shop access grants that are valid now. A grant past validUntil is marked EXPIRED
 * here, on first use after it ends (and audited), so it stops working without any scheduled job.
 */
export async function activeGrantLocationIds(userId: number, now = new Date()): Promise<number[]> {
  const grants = await prisma.shopAccessRequest.findMany({
    where: { userId, status: "APPROVED" },
    select: { id: true, locationId: true, validFrom: true, validUntil: true },
  });
  const ended = grants.filter((g) => !g.validUntil || g.validUntil <= now);
  if (ended.length > 0) {
    const ids = ended.map((g) => g.id);
    const done = await prisma.shopAccessRequest.updateMany({ where: { id: { in: ids }, status: "APPROVED" }, data: { status: "EXPIRED" } });
    if (done.count > 0) {
      await prisma.auditLog.createMany({
        data: ids.map((id) => ({ actorId: userId, action: "shop_access.expired", targetType: "ShopAccessRequest", targetId: String(id), fields: [] })),
      });
      for (const id of ids) {
        logSystemActivity({
          category: "staff",
          route: "shop-access/expired",
          targetType: "ShopAccessRequest",
          targetId: String(id),
          summary: `Shop access grant ${id} ended and was marked expired on its next use`,
        });
      }
    }
  }
  return grants.filter((g) => g.validUntil && g.validUntil > now && (!g.validFrom || g.validFrom <= now)).map((g) => g.locationId);
}

/**
 * Shop ids a staff member may work with, or null for every location. Limited roles get the active STORE locations
 * they are assigned to (StaffLocation) plus those with a valid access grant. No assignment and no grant: no shop.
 */
export async function allowedLocationIds(staff: StaffRef, scope: AccessScope = "pos"): Promise<number[] | null> {
  if (!(staff.role === "STAFF" || (staff.role === "STORE_STAFF" && scope === "pos"))) return null;
  const granted = staff.shops ? [] : await activeGrantLocationIds(staff.id);
  const shops = await prisma.location.findMany({
    where: {
      type: "STORE",
      active: true,
      ...(staff.shops ? { id: { in: staff.shops } } : { OR: [{ staff: { some: { userId: staff.id } } }, { id: { in: granted } }] }),
    },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  return shops.map((s) => s.id);
}

/** Throws 403 unless `locationId` is one of the staff member's allowed shops. */
export async function assertLocationAllowed(staff: StaffRef, locationId: number, scope: AccessScope = "pos") {
  const ids = await allowedLocationIds(staff, scope);
  if (ids && !ids.includes(locationId)) throw new HttpError(403, "You do not have access to this shop");
}

/** Use after requireStaff. DEVELOPER and OWNER always pass; others need the canSendOtp flag. */
export const requireOtpAccess: RequestHandler = (req, _res, next) => {
  if (!req.staff || !(hasFullAccess(req.staff.role) || req.staff.canSendOtp)) {
    throw new HttpError(403, "You do not have access to this");
  }
  next();
};
