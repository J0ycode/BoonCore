import argon2 from "argon2";
import type { z } from "zod";
import { Prisma } from "../../generated/prisma/client.js";
import type { StaffRole } from "../../generated/prisma/enums.js";
import { hasFullAccess } from "../../lib/access.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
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
  active: true,
  createdAt: true,
  lastLoginAt: true,
  lastLoginApp: true,
  lastSeenAt: true,
  locations: { select: { location: { select: { id: true, name: true, code: true } } } },
} satisfies Prisma.UserSelect;

type StaffRow = Prisma.UserGetPayload<{ select: typeof staffSelect }>;
const toStaff = ({ locations, ...u }: StaffRow) => ({ ...u, locations: locations.map((l) => l.location) });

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

export async function createStaff(actor: Actor, input: z.infer<typeof staffCreateBody>) {
  assertMayManage(actor, input.role);
  const { locationIds, password, ...data } = input;
  const passwordHash = await argon2.hash(password);
  try {
    const user = await prisma.$transaction(async (tx) => {
      await assertLocations(tx, locationIds);
      return tx.user.create({
        data: { ...data, passwordHash, locations: { create: [...new Set(locationIds)].map((locationId) => ({ locationId })) } },
        select: { id: true },
      });
    });
    return getStaff(user.id);
  } catch (err) {
    rethrowDuplicate(err);
  }
}

export async function updateStaff(actor: Actor, id: number, input: z.infer<typeof staffUpdateBody>) {
  const { locationIds, ...data } = input;
  try {
    await prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({ where: { id }, select: { id: true, role: true, active: true } });
      if (!target) throw new HttpError(404, "Staff member not found");
      const role = data.role ?? target.role;
      const active = data.active ?? target.active;
      assertMayManage(actor, target.role, role);
      if (id === actor.id && (role !== target.role || !active)) {
        throw new HttpError(400, "You cannot deactivate or demote yourself");
      }
      if (hasFullAccess(target.role) && target.active && (!hasFullAccess(role) || !active)) {
        await assertFullAccessRemains(tx, id);
      }
      if (locationIds) {
        await assertLocations(tx, locationIds);
        await tx.staffLocation.deleteMany({ where: { userId: id } });
        await tx.staffLocation.createMany({ data: [...new Set(locationIds)].map((locationId) => ({ userId: id, locationId })) });
      }
      // Deactivating ends every session of that user.
      const endSessions = target.active && !active;
      await tx.user.update({ where: { id }, data: { ...data, ...(endSessions ? { tokenVersion: { increment: 1 } } : {}) } });
    });
  } catch (err) {
    rethrowDuplicate(err);
  }
  return getStaff(id);
}

/** Sets a new password and ends every session of that user. Returns the new token version. */
export async function resetPassword(actor: Actor, id: number, password: string) {
  const target = await prisma.user.findUnique({ where: { id }, select: { role: true } });
  if (!target) throw new HttpError(404, "Staff member not found");
  assertMayManage(actor, target.role);
  const passwordHash = await argon2.hash(password);
  const updated = await prisma.user.updateMany({ where: { id }, data: { passwordHash, tokenVersion: { increment: 1 } } });
  if (updated.count === 0) throw new HttpError(404, "Staff member not found");
  return (await prisma.user.findUniqueOrThrow({ where: { id }, select: { tokenVersion: true } })).tokenVersion;
}

/** Ends every session of that user by bumping tokenVersion. Returns the new token version. */
export async function signOutStaff(actor: Actor, id: number) {
  const target = await prisma.user.findUnique({ where: { id }, select: { role: true } });
  if (!target) throw new HttpError(404, "Staff member not found");
  assertMayManage(actor, target.role);
  const updated = await prisma.user.update({ where: { id }, data: { tokenVersion: { increment: 1 } }, select: { tokenVersion: true } });
  return updated.tokenVersion;
}
