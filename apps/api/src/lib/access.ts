import type { RequestHandler } from "express";
import type { StaffRole } from "../generated/prisma/enums.js";
import { HttpError } from "../middleware/error.js";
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
  /** The shop till; STAFF limited to their allowed shops. */
  pos: ["DEVELOPER", "OWNER", "STAFF"],
  /** Developer dashboard: performance, health, errors. */
  dev: ["DEVELOPER"],
} as const satisfies Record<string, readonly StaffRole[]>;

export const hasFullAccess = (role: StaffRole) => (access.full as readonly StaffRole[]).includes(role);

type StaffRef = { id: number; role: StaffRole };

/**
 * Shop ids a staff member may work with, or null for every location. STAFF get their StaffLocation shops,
 * or every active STORE when they have no assignment. Only active STORE locations count.
 */
export async function allowedLocationIds(staff: StaffRef): Promise<number[] | null> {
  if (staff.role !== "STAFF") return null;
  const assigned = await prisma.staffLocation.count({ where: { userId: staff.id } });
  const shops = await prisma.location.findMany({
    where: { type: "STORE", active: true, ...(assigned > 0 && { staff: { some: { userId: staff.id } } }) },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  return shops.map((s) => s.id);
}

/** Throws 403 unless `locationId` is one of the staff member's allowed shops. */
export async function assertLocationAllowed(staff: StaffRef, locationId: number) {
  const ids = await allowedLocationIds(staff);
  if (ids && !ids.includes(locationId)) throw new HttpError(403, "You do not have access to this shop");
}

/** Use after requireStaff. DEVELOPER and OWNER always pass; others need the canSendOtp flag. */
export const requireOtpAccess: RequestHandler = (req, _res, next) => {
  if (!req.staff || !(hasFullAccess(req.staff.role) || req.staff.canSendOtp)) {
    throw new HttpError(403, "You do not have access to this");
  }
  next();
};
