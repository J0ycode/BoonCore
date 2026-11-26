import argon2 from "argon2";
import { randomBytes } from "node:crypto";
import type { z } from "zod";
import { Prisma } from "../../generated/prisma/client.js";
import type { StaffRole } from "../../generated/prisma/enums.js";
import { hasFullAccess } from "../../lib/access.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { forgetAllDevices } from "../security/push.js";
import type { staffCreateBody, staffUpdateBody } from "./schema.js";

type Tx = Prisma.TransactionClient;
type Actor = { id: number; role: StaffRole };

/** Only a DEVELOPER may create, edit or reset a DEVELOPER account, or grant the role. */
function assertMayManage(actor: Actor, ...roles: StaffRole[]) {
  if (actor.role !== "DEVELOPER" && roles.includes("DEVELOPER")) {
    throw new HttpError(403, "Only a developer can manage developer accounts");
  }
}

const staffSelect = {
  id: true,
  name: true,
  username: true,
  email: true,
  role: true,
  staffCode: true,
  active: true,
  deletedAt: true,
  createdAt: true,
  lastLoginAt: true,
  lastLoginApp: true,
  lastSeenAt: true,
  attendancePinHash: true,
  locations: { select: { location: { select: { id: true, name: true, code: true } } } },
} satisfies Prisma.UserSelect;

type StaffRow = Prisma.UserGetPayload<{ select: typeof staffSelect }>;
/** The PIN hash never leaves the API; callers only learn whether one is set. */
const toStaff = ({ locations, attendancePinHash, ...u }: StaffRow) => ({
  ...u,
  hasAttendancePin: attendancePinHash !== null,
  locations: locations.map((l) => l.location),
});

export async function listStaff() {
  const rows = await prisma.user.findMany({ select: staffSelect, orderBy: [{ active: "desc" }, { name: "asc" }] });
  return rows.map(toStaff);
}

export async function getStaff(id: number) {
  const row = await prisma.user.findUnique({ where: { id }, select: staffSelect });
  if (!row) throw new HttpError(404, "Staff member not found");
  return toStaff(row);
}

/**
 * Throws unless an active DEVELOPER or OWNER other than `userId` remains. Locks those rows so two concurrent
 * removals cannot both pass.
 */
export async function assertFullAccessRemains(tx: Tx, userId: number) {
  const owners = await tx.$queryRaw<{ id: number }[]>`
    SELECT "id" FROM "User" WHERE "role" IN ('DEVELOPER', 'OWNER') AND "active" = true FOR UPDATE`;
  if (!owners.some((a) => a.id !== userId)) throw new HttpError(400, "At least one active developer or owner must remain");
}

/** Throws unless an active DEVELOPER other than `userId` remains. Locks those rows like assertFullAccessRemains. */
export async function assertDeveloperRemains(tx: Tx, userId: number) {
  const developers = await tx.$queryRaw<{ id: number }[]>`
    SELECT "id" FROM "User" WHERE "role" = 'DEVELOPER' AND "active" = true FOR UPDATE`;
  if (!developers.some((d) => d.id !== userId)) throw new HttpError(400, "At least one active developer must remain");
}

async function assertLocations(tx: Tx, ids: number[]) {
  const found = await tx.location.count({ where: { id: { in: ids } } });
  if (found !== new Set(ids).size) throw new HttpError(400, "Unknown shop location");
}

function rethrowDuplicate(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    throw new HttpError(409, "That login ID or email is already used by another staff member");
  }
  throw err;
}

/**
 * Staff codes are unique across every account, deleted ones included, so a deleted account's code is never handed out
 * again. Locks the User table's code rows so two concurrent creations cannot pick the same code.
 */
async function takenCodes(tx: Tx) {
  const rows = await tx.$queryRaw<{ id: number; name: string; staffCode: string }[]>`
    SELECT "id", "name", "staffCode" FROM "User" WHERE "staffCode" IS NOT NULL FOR UPDATE`;
  return new Map(rows.map((r) => [r.staffCode, r]));
}

/** The lowest code from "01" to "99" no account holds. */
export async function nextStaffCode(tx: Tx) {
  const taken = await takenCodes(tx);
  for (let n = 1; n <= 99; n++) {
    const code = String(n).padStart(2, "0");
    if (!taken.has(code)) return code;
  }
  throw new HttpError(409, "All staff codes from 01 to 99 are in use");
}

/** Throws a clear 409 when `code` belongs to another account. */
async function assertCodeFree(tx: Tx, code: string, userId: number | null) {
  const holder = (await takenCodes(tx)).get(code);
  if (holder && holder.id !== userId) throw new HttpError(409, `Staff code ${code} is already used by ${holder.name}`);
}

export async function createStaff(actor: Actor, input: Omit<z.infer<typeof staffCreateBody>, "currentPassword">) {
  assertMayManage(actor, input.role);
  const { locationIds, password, staffCode, ...data } = input;
  const passwordHash = await argon2.hash(password);
  try {
    const user = await prisma.$transaction(async (tx) => {
      await assertLocations(tx, locationIds);
      if (staffCode) await assertCodeFree(tx, staffCode, null);
      return tx.user.create({
        data: { ...data, staffCode: staffCode ?? (await nextStaffCode(tx)), passwordHash, locations: { create: [...new Set(locationIds)].map((locationId) => ({ locationId })) } },
        select: { id: true },
      });
    });
    return getStaff(user.id);
  } catch (err) {
    rethrowDuplicate(err);
  }
}

/** Fields whose change signs the user out everywhere and needs the acting staff member's password. */
const SENSITIVE = ["username", "role", "password", "active"] as const;

/**
 * Applies only the fields that differ from the stored account. Changing the login ID, role or password, or
 * deactivating, ends every session of that user and first calls `confirm` (the actor's password check). Setting,
 * changing or clearing the attendance PIN is a credential change too: it calls `confirm` but keeps sessions.
 * Returns the changed field names and, when sessions ended, the new token version.
 */
export async function updateStaff(
  actor: Actor,
  id: number,
  input: Omit<z.infer<typeof staffUpdateBody>, "currentPassword">,
  confirm: () => Promise<void>,
) {
  const before = await prisma.user.findUnique({
    where: { id },
    select: {
      name: true,
      username: true,
      email: true,
      role: true,
      staffCode: true,
      active: true,
      attendancePinHash: true,
      deletedAt: true,
      locations: { select: { locationId: true } },
    },
  });
  if (!before || before.deletedAt) throw new HttpError(404, "Staff member not found");
  const { locationIds, password, attendancePin, ...rest } = input;
  const data = Object.fromEntries(
    Object.entries(rest).filter(([key, value]) => value !== undefined && value !== before[key as keyof typeof rest]),
  ) as typeof rest;
  const fields: string[] = Object.keys(data);
  const shops = locationIds && [...new Set(locationIds)];
  const current = new Set(before.locations.map((l) => l.locationId));
  const shopsChanged = !!shops && (shops.length !== current.size || shops.some((l) => !current.has(l)));
  if (shopsChanged) fields.push("locationIds");
  if (password) fields.push("password");
  // Clearing a PIN that is not set is not a change.
  const pinChanged = attendancePin !== undefined && (attendancePin !== null || before.attendancePinHash !== null);
  if (pinChanged) {
    if (!["STAFF", "STORE_STAFF"].includes(data.role ?? before.role)) {
      throw new HttpError(400, "Only staff and store staff have an attendance PIN");
    }
    fields.push("attendancePin");
  }
  const endSessions = fields.some((f) => f !== "active" && (SENSITIVE as readonly string[]).includes(f)) || data.active === false;
  if (fields.length === 0) return { staff: await getStaff(id), fields, tokenVersion: null };
  if (endSessions || pinChanged) await confirm();
  const passwordHash = password ? await argon2.hash(password) : undefined;
  const pinData = pinChanged ? { attendancePinHash: attendancePin ? await argon2.hash(attendancePin) : null } : {};

  let tokenVersion: number | null = null;
  try {
    await prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({ where: { id }, select: { id: true, role: true, active: true } });
      if (!target) throw new HttpError(404, "Staff member not found");
      const role = data.role ?? target.role;
      const active = data.active ?? target.active;
      assertMayManage(actor, target.role, role);
      if (id === actor.id && (role !== target.role || !active)) {
        throw new HttpError(400, "You cannot deactivate yourself or change your own role");
      }
      if (hasFullAccess(target.role) && target.active && (!hasFullAccess(role) || !active)) {
        await assertFullAccessRemains(tx, id);
      }
      if (target.role === "DEVELOPER" && target.active && (role !== "DEVELOPER" || !active)) {
        await assertDeveloperRemains(tx, id);
      }
      if (data.staffCode) await assertCodeFree(tx, data.staffCode, id);
      if (shops && shopsChanged) {
        await assertLocations(tx, shops);
        await tx.staffLocation.deleteMany({ where: { userId: id } });
        await tx.staffLocation.createMany({ data: shops.map((locationId) => ({ userId: id, locationId })) });
      }
      const updated = await tx.user.update({
        where: { id },
        data: {
          ...data,
          ...pinData,
          ...(passwordHash && { passwordHash }),
          ...(endSessions && { tokenVersion: { increment: 1 } }),
        },
        select: { tokenVersion: true },
      });
      if (endSessions) {
        tokenVersion = updated.tokenVersion;
        // Ended sessions or deactivation also end notifications on every device, phones included.
        await forgetAllDevices(id, tx);
      }
    });
  } catch (err) {
    rethrowDuplicate(err);
  }
  return { staff: await getStaff(id), fields, tokenVersion };
}

/** Sets a new password and ends every session of that user. Returns the new token version. */
export async function resetPassword(actor: Actor, id: number, password: string) {
  const target = await prisma.user.findUnique({ where: { id }, select: { role: true, deletedAt: true } });
  if (!target || target.deletedAt) throw new HttpError(404, "Staff member not found");
  assertMayManage(actor, target.role);
  const passwordHash = await argon2.hash(password);
  const updated = await prisma.user.updateMany({ where: { id }, data: { passwordHash, tokenVersion: { increment: 1 } } });
  if (updated.count === 0) throw new HttpError(404, "Staff member not found");
  await forgetAllDevices(id);
  return (await prisma.user.findUniqueOrThrow({ where: { id }, select: { tokenVersion: true } })).tokenVersion;
}

/** Ends every session of that user by bumping tokenVersion. Returns the new token version. */
export async function signOutStaff(actor: Actor, id: number) {
  const target = await prisma.user.findUnique({ where: { id }, select: { role: true, deletedAt: true } });
  if (!target || target.deletedAt) throw new HttpError(404, "Staff member not found");
  assertMayManage(actor, target.role);
  const updated = await prisma.user.update({ where: { id }, data: { tokenVersion: { increment: 1 } }, select: { tokenVersion: true } });
  await forgetAllDevices(id);
  return updated.tokenVersion;
}

/** Relations that make an account part of the history. Shop access, push devices and read marks are not history. */
const historyCount = {
  otpsSent: true,
  stockMovements: true,
  transfersCreated: true,
  transfersReceived: true,
  websiteSubmitted: true,
  websiteDecided: true,
  messagesSent: true,
  otpAccessLogs: true,
  templatesUpdated: true,
  customerNotes: true,
  settingsUpdated: true,
  auditLogs: true,
  vaultUpdates: true,
  vaultEntries: true,
  attendance: true,
  attendanceReviews: true,
  attendanceMarked: true,
  purchaseBillsUploaded: true,
  purchaseBillsVerified: true,
  stockRequestsCreated: true,
  stockRequestsDecided: true,
  orderPicksPicked: true,
  orderPicksHanded: true,
  shopAccessRequests: true,
  shopAccessDecided: true,
  shopAccessRevoked: true,
  refundTasksCreated: true,
  refundTasksDone: true,
  stockImports: true,
  savedLabelBatches: true,
} satisfies Prisma.UserCountOutputTypeSelect;

/** POS records keep the staff id without a foreign key, so they are counted separately. */
async function posHistory(tx: Tx, id: number) {
  const counts = await Promise.all([
    tx.posSale.count({ where: { OR: [{ cashierId: id }, { assistedById: id }] } }),
    tx.posReturn.count({ where: { cashierId: id } }),
    tx.posDayOpen.count({ where: { openedById: id } }),
    tx.posDayClose.count({ where: { lastSavedById: id } }),
    tx.posTallySave.count({ where: { savedById: id } }),
    tx.posCashEntry.count({ where: { OR: [{ createdById: id }, { voidedById: id }] } }),
    tx.releaseRollback.count({ where: { requestedById: id } }),
  ]);
  return counts.some((n) => n > 0);
}

/**
 * Deletes a staff account. Only DEVELOPER and OWNER may (the route enforces it); only a DEVELOPER may delete a
 * DEVELOPER; nobody deletes themselves; the last active OWNER stays. An account that never signed in and has no
 * history is removed. Otherwise login closes for good: sessions end, shop access and PIN go, the login ID and email
 * become tombstones so they can be reused, and the name stays on old bills and reports.
 * Returns whether the row was removed ("removed") or kept as a deleted account ("closed").
 */
export async function deleteStaff(actor: Actor, id: number): Promise<"removed" | "closed"> {
  if (id === actor.id) throw new HttpError(400, "You cannot delete yourself");
  return prisma.$transaction(async (tx) => {
    const target = await tx.user.findUnique({
      where: { id },
      select: { role: true, active: true, deletedAt: true, lastLoginAt: true, _count: { select: historyCount } },
    });
    if (!target || target.deletedAt) throw new HttpError(404, "Staff member not found");
    assertMayManage(actor, target.role);
    if (target.role === "OWNER" && target.active) {
      const owners = await tx.$queryRaw<{ id: number }[]>`
        SELECT "id" FROM "User" WHERE "role" = 'OWNER' AND "active" = true FOR UPDATE`;
      if (!owners.some((o) => o.id !== id)) throw new HttpError(400, "The last active owner cannot be deleted");
    }
    if (hasFullAccess(target.role) && target.active) await assertFullAccessRemains(tx, id);
    if (target.role === "DEVELOPER" && target.active) await assertDeveloperRemains(tx, id);

    const hasHistory =
      target.lastLoginAt !== null || Object.values(target._count).some((n) => n > 0) || (await posHistory(tx, id));
    // Widget keys this user created stop working with them (the FK is SET NULL on hard delete, so revoke first).
    await tx.widgetToken.updateMany({ where: { createdById: id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!hasHistory) {
      await tx.user.delete({ where: { id } });
      return "removed";
    }
    await tx.staffLocation.deleteMany({ where: { userId: id } });
    await tx.user.update({
      where: { id },
      data: {
        active: false,
        deletedAt: new Date(),
        username: `deleted-${id}-${Date.now()}`,
        email: null,
        passwordHash: await argon2.hash(randomBytes(32).toString("hex")),
        attendancePinHash: null,
        canSendOtp: false,
        tokenVersion: { increment: 1 },
      },
    });
    await forgetAllDevices(id, tx);
    return "closed";
  });
}
