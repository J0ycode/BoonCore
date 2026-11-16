import argon2 from "argon2";
import { Prisma, type AttendanceStatus, type StaffRole } from "../../generated/prisma/client.js";
import { allowedLocationIds } from "../../lib/access.js";
import { istDayStart } from "../../lib/istTime.js";
import { prisma } from "../../lib/prisma.js";
import { RateLimiter } from "../../lib/rateLimit.js";
import { HttpError } from "../../middleware/error.js";
import { posSettings } from "../pos/service.js";
import type { PendingQuery, ReportQuery, ReviewBody } from "./schema.js";

type Staff = { id: number; role: StaffRole };

const IST_OFFSET_MS = 330 * 60_000;
/** Roles that mark attendance. OWNER and DEVELOPER review instead. */
export const MARKING_ROLES = ["STAFF", "STORE_STAFF"] as const satisfies readonly StaffRole[];

/** IST calendar day of `at` as YYYY-MM-DD. */
export const istYmd = (at = new Date()) => new Date(istDayStart(at).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
/** A @db.Date value for an IST calendar day (Postgres DATE columns come back as UTC midnight). */
const dbDate = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const ymdOf = (d: Date) => d.toISOString().slice(0, 10);

/** Every YYYY-MM-DD of a YYYY-MM month. */
export function monthDays(month: string): string[] {
  const [y, m] = month.split("-").map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

/** Hours between check-in and check-out, to two decimals; 0 while not checked out. */
export const hoursWorked = (r: { checkInAt: Date; checkOutAt: Date | null }) =>
  r.checkOutAt ? Math.round(((r.checkOutAt.getTime() - r.checkInAt.getTime()) / 3600_000) * 100) / 100 : 0;

export type MonthSummary = { present: number; pending: number; rejected: number; absent: number; hours: number };

/**
 * Totals for one staff member's month. present = approved days; hours = approved days only. A day is absent when it
 * has no record, is before today (IST) and on or after the day the staff account was created. Weekly offs and
 * holidays are not modelled, so they count as absent too.
 */
export function summarise(
  month: string,
  records: { date: string; status: AttendanceStatus; hours: number }[],
  today: string,
  joinedOn: string,
): MonthSummary {
  const byDay = new Map(records.map((r) => [r.date, r]));
  const sum: MonthSummary = { present: 0, pending: 0, rejected: 0, absent: 0, hours: 0 };
  for (const day of monthDays(month)) {
    const r = byDay.get(day);
    if (!r) {
      if (day < today && day >= joinedOn) sum.absent += 1;
    } else if (r.status === "APPROVED") {
      sum.present += 1;
      sum.hours += r.hours;
    } else if (r.status === "PENDING") sum.pending += 1;
    else sum.rejected += 1;
  }
  sum.hours = Math.round(sum.hours * 100) / 100;
  return sum;
}

const monthRange = (month: string) => {
  const days = monthDays(month);
  return { gte: dbDate(days[0]), lte: dbDate(days[days.length - 1]) };
};

const recordSelect = {
  id: true,
  date: true,
  checkInAt: true,
  checkOutAt: true,
  status: true,
  note: true,
  reviewNote: true,
  reviewedAt: true,
  location: { select: { id: true, name: true, code: true } },
  reviewedBy: { select: { name: true } },
  markedVia: true,
  markedFromApp: true,
  markedBy: { select: { name: true } },
} as const;

type RecordRow = Prisma.AttendanceGetPayload<{ select: typeof recordSelect }>;

const toRecord = (r: RecordRow) => ({
  id: r.id,
  date: ymdOf(r.date),
  status: r.status,
  checkInAt: r.checkInAt.toISOString(),
  checkOutAt: r.checkOutAt?.toISOString() ?? null,
  hours: hoursWorked(r),
  note: r.note,
  reviewNote: r.reviewNote,
  reviewedAt: r.reviewedAt?.toISOString() ?? null,
  reviewerName: r.reviewedBy?.name ?? null,
  markedVia: r.markedVia,
  markedByName: r.markedBy?.name ?? null,
  markedFromApp: r.markedFromApp,
  location: r.location,
});

/**
 * Where a staff member may mark attendance. STAFF: their allowed shops (lib/access.ts). STORE_STAFF: any active
 * warehouse plus their allowed shops, the MAIN warehouse first.
 */
export async function markingLocations(staff: Staff) {
  if (staff.role === "STAFF") {
    const ids = (await allowedLocationIds(staff)) ?? [];
    return prisma.location.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, code: true }, orderBy: { id: "asc" } });
  }
  const rows = await prisma.location.findMany({
    where: { active: true, type: { in: ["STORE", "WAREHOUSE"] } },
    select: { id: true, name: true, code: true, type: true },
    orderBy: { id: "asc" },
  });
  const shopIds = await allowedLocationIds(staff);
  const allowed = shopIds ? rows.filter((l) => l.type === "WAREHOUSE" || shopIds.includes(l.id)) : rows;
  return [...allowed.filter((l) => l.code === "MAIN"), ...allowed.filter((l) => l.code !== "MAIN")].map(({ type: _type, ...l }) => l);
}

const userInfo = (id: number) =>
  prisma.user.findUnique({ where: { id }, select: { id: true, name: true, username: true, role: true, active: true, createdAt: true } });

/** One staff member's month: their records plus what the month view needs to count absent days. */
export async function staffMonth(userId: number, month = istYmd().slice(0, 7)) {
  const user = await userInfo(userId);
  if (!user) throw new HttpError(404, "Staff member not found");
  const rows = await prisma.attendance.findMany({
    where: { userId, date: monthRange(month) },
    select: recordSelect,
    orderBy: { date: "asc" },
  });
  const records = rows.map(toRecord);
  const today = istYmd();
  const joinedOn = istYmd(user.createdAt);
  return {
    user: { id: user.id, name: user.name, username: user.username, role: user.role, active: user.active },
    month,
    today,
    joinedOn,
    records,
    summary: summarise(month, records, today, joinedOn),
  };
}

/** Check in for today (IST) only, once a day, at one of the staff member's marking locations. */
export async function checkIn(staff: Staff, locationId: number, note: string | null | undefined, app: string | null = null) {
  if (!(MARKING_ROLES as readonly StaffRole[]).includes(staff.role)) throw new HttpError(403, "Owners do not mark attendance");
  const locations = await markingLocations(staff);
  if (!locations.some((l) => l.id === locationId)) throw new HttpError(403, "You cannot mark attendance at this location");
  try {
    const row = await prisma.attendance.create({
      data: {
        userId: staff.id,
        date: dbDate(istYmd()),
        locationId,
        checkInAt: new Date(),
        note: note ?? null,
        markedById: staff.id,
        markedVia: "self",
        markedFromApp: app,
      },
      select: recordSelect,
    });
    return toRecord(row);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new HttpError(409, "You have already checked in today");
    }
    throw err;
  }
}

const todayRecord = (userId: number) =>
  prisma.attendance.findUnique({ where: { userId_date: { userId, date: dbDate(istYmd()) } } });

/** Checks out a pending record once; the guard in the where clause makes a double tap check out only once. */
async function finishDay(id: number, note: string | null | undefined, alreadyDone: string) {
  const done = await prisma.attendance.updateMany({
    where: { id, checkOutAt: null, status: "PENDING" },
    data: { checkOutAt: new Date(), ...(note ? { note } : {}) },
  });
  if (done.count === 0) throw new HttpError(409, alreadyDone);
  return toRecord(await prisma.attendance.findUniqueOrThrow({ where: { id }, select: recordSelect }));
}

/** Check out of today's record: once, after check-in, and only while it is still pending review. */
export async function checkOut(staff: Staff, note: string | null | undefined) {
  const today = await todayRecord(staff.id);
  if (!today) throw new HttpError(409, "Check in first");
  if (today.status !== "PENDING") throw new HttpError(409, "This day has already been reviewed");
  return finishDay(today.id, note, "You have already checked out today");
}

// ---- Kiosk: one signed-in staff login marks attendance for colleagues on a shared device ----

/** Wrong-PIN guard: 5 tries per person per 15 minutes, whoever is at the kiosk. */
export const kioskPinLimiter = new RateLimiter(5, 15 * 60_000);

const initialsOf = (name: string) => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map((w) => w.charAt(0).toUpperCase()).join("") || "?";
};

/**
 * Throws 403 unless the signed-in caller may work at `locationId`. Shops: the caller's allowed shops (STAFF and
 * STORE_STAFF are limited). Warehouses: anyone but STAFF. Returns the location.
 */
export async function assertKioskLocation(caller: Staff, locationId: number) {
  const location = await prisma.location.findFirst({
    where: { id: locationId, active: true, type: { in: ["STORE", "WAREHOUSE"] } },
    select: { id: true, name: true, code: true, type: true },
  });
  const ids = location && (await allowedLocationIds(caller, location.type === "STORE" ? "pos" : "inventory"));
  if (!location || (ids && !ids.includes(locationId))) throw new HttpError(403, "You do not have access to this shop");
  return location;
}

/**
 * People who can be marked at a location. Shops: active STAFF and STORE_STAFF assigned to it or holding a valid access
 * grant for it. Warehouses: active STORE_STAFF.
 */
export async function kioskList(caller: Staff, locationId: number) {
  const location = await assertKioskLocation(caller, locationId);
  const now = new Date();
  const userWhere: Prisma.UserWhereInput =
    location.type === "STORE"
      ? {
          role: { in: [...MARKING_ROLES] },
          OR: [
            { locations: { some: { locationId } } },
            { shopAccessRequests: { some: { locationId, status: "APPROVED", validFrom: { lte: now }, validUntil: { gt: now } } } },
          ],
        }
      : { role: "STORE_STAFF" };
  const [users, settings] = await Promise.all([
    prisma.user.findMany({
      where: { active: true, ...userWhere },
      select: { id: true, name: true, role: true, attendancePinHash: true },
      orderBy: { name: "asc" },
    }),
    posSettings(),
  ]);
  const rows = await prisma.attendance.findMany({
    where: { userId: { in: users.map((u) => u.id) }, date: dbDate(istYmd()) },
    select: { userId: true, status: true, checkInAt: true, checkOutAt: true },
  });
  const byUser = new Map(rows.map((r) => [r.userId, r]));
  return {
    location: { id: location.id, name: location.name, code: location.code },
    requirePin: settings.attendanceRequirePin,
    people: users.map((u) => {
      const r = byUser.get(u.id);
      return {
        id: u.id,
        name: u.name,
        initials: initialsOf(u.name),
        role: u.role,
        hasPin: u.attendancePinHash !== null,
        today: r ? { status: r.status, checkInAt: r.checkInAt.toISOString(), checkOutAt: r.checkOutAt?.toISOString() ?? null } : null,
      };
    }),
  };
}

export type KioskTarget = {
  id: number;
  name: string;
  role: StaffRole;
  attendancePinHash: string | null;
  /** Where today's record (if any) was checked in. */
  todayLocationId: number | null;
};

/** The person being marked: an active STAFF or STORE_STAFF account. */
export async function kioskTarget(userId: number): Promise<KioskTarget> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      role: true,
      active: true,
      attendancePinHash: true,
      attendance: { where: { date: dbDate(istYmd()) }, select: { locationId: true } },
    },
  });
  if (!user || !user.active) throw new HttpError(404, "Staff member not found");
  if (!(MARKING_ROLES as readonly StaffRole[]).includes(user.role)) throw new HttpError(403, "Owners do not mark attendance");
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    attendancePinHash: user.attendancePinHash,
    todayLocationId: user.attendance[0]?.locationId ?? null,
  };
}

/** When the POS setting asks for it, checks the target's own PIN. Off: the PIN is ignored. */
async function assertPin(target: KioskTarget, pin: string | undefined) {
  if (!(await posSettings()).attendanceRequirePin) return;
  if (!target.attendancePinHash) {
    throw new HttpError(409, `${target.name} has no attendance PIN yet. Ask a developer to set one on the Roles page.`);
  }
  if (!pin) throw new HttpError(400, "Enter the attendance PIN");
  kioskPinLimiter.consume(`pin:${target.id}`);
  if (!(await argon2.verify(target.attendancePinHash, pin))) throw new HttpError(403, "Wrong PIN");
}

type KioskMark = { note?: string | null; pin?: string; app: string | null };

/** Kiosk check-in: the self check-in rules for the target, plus the caller must be allowed at the location. */
export async function kioskCheckIn(caller: Staff, target: KioskTarget, locationId: number, input: KioskMark) {
  await assertKioskLocation(caller, locationId);
  if (!(await markingLocations(target)).some((l) => l.id === locationId)) {
    throw new HttpError(403, `${target.name} cannot mark attendance at this location`);
  }
  await assertPin(target, input.pin);
  try {
    const row = await prisma.attendance.create({
      data: {
        userId: target.id,
        date: dbDate(istYmd()),
        locationId,
        checkInAt: new Date(),
        note: input.note ?? null,
        markedById: caller.id,
        markedVia: "kiosk",
        markedFromApp: input.app,
      },
      select: recordSelect,
    });
    return toRecord(row);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new HttpError(409, `${target.name} has already checked in today`);
    }
    throw err;
  }
}

/** Kiosk check-out of the target's record for today; the caller must be allowed where they checked in. */
export async function kioskCheckOut(caller: Staff, target: KioskTarget, input: KioskMark) {
  const today = await todayRecord(target.id);
  if (!today) throw new HttpError(409, `${target.name} has not checked in today`);
  await assertKioskLocation(caller, today.locationId);
  if (today.status !== "PENDING") throw new HttpError(409, "This day has already been reviewed");
  if (today.checkOutAt) throw new HttpError(409, `${target.name} has already checked out today`);
  await assertPin(target, input.pin);
  return finishDay(today.id, input.note, `${target.name} has already checked out today`);
}

/** Pending records for the approvals queue, oldest first. */
export async function pending(query: PendingQuery) {
  const rows = await prisma.attendance.findMany({
    where: {
      status: "PENDING",
      ...(query.locationId && { locationId: query.locationId }),
      ...((query.from || query.to) && {
        date: { ...(query.from && { gte: dbDate(query.from) }), ...(query.to && { lte: dbDate(query.to) }) },
      }),
    },
    select: { ...recordSelect, user: { select: { id: true, name: true, username: true, role: true } } },
    orderBy: [{ date: "asc" }, { checkInAt: "asc" }],
    take: 500,
  });
  return { items: rows.map((r) => ({ ...toRecord(r), user: r.user })) };
}

/** Approves or rejects pending records. Returns the ids changed; any id that is not pending is a 409 and nothing changes. */
export async function review(reviewerId: number, body: ReviewBody) {
  return prisma.$transaction(async (tx) => {
    const found = await tx.attendance.findMany({ where: { id: { in: body.ids } }, select: { id: true, status: true } });
    if (found.length !== body.ids.length) throw new HttpError(404, "Attendance record not found");
    if (found.some((r) => r.status !== "PENDING")) throw new HttpError(409, "Only pending records can be reviewed");
    const done = await tx.attendance.updateMany({
      where: { id: { in: body.ids }, status: "PENDING" },
      data: { status: body.status, reviewedById: reviewerId, reviewedAt: new Date(), reviewNote: body.reviewNote ?? null },
    });
    if (done.count !== body.ids.length) throw new HttpError(409, "Only pending records can be reviewed");
    return body.ids;
  });
}

/** Staff × days grid for a month with per-staff totals. Covers STAFF and STORE_STAFF; a shop filter keeps staff assigned to or marking at it. */
export async function monthlyReport(query: ReportQuery) {
  const month = query.month ?? istYmd().slice(0, 7);
  const range = monthRange(month);
  const users = await prisma.user.findMany({
    where: {
      role: query.role ? query.role : { in: [...MARKING_ROLES] },
      OR: [{ active: true }, { attendance: { some: { date: range } } }],
      ...(query.locationId && {
        AND: [
          {
            OR: [
              { locations: { some: { locationId: query.locationId } } },
              { attendance: { some: { date: range, locationId: query.locationId } } },
            ],
          },
        ],
      }),
    },
    select: { id: true, name: true, username: true, role: true, active: true, createdAt: true },
    orderBy: { name: "asc" },
  });
  const rows = await prisma.attendance.findMany({
    where: { userId: { in: users.map((u) => u.id) }, date: range },
    select: {
      userId: true,
      date: true,
      status: true,
      checkInAt: true,
      checkOutAt: true,
      markedVia: true,
      markedBy: { select: { name: true } },
    },
  });
  const today = istYmd();
  return {
    month,
    today,
    days: monthDays(month),
    staff: users.map((u) => {
      const records = rows
        .filter((r) => r.userId === u.id)
        .map((r) => ({ date: ymdOf(r.date), status: r.status, hours: hoursWorked(r) }));
      return {
        id: u.id,
        name: u.name,
        username: u.username,
        role: u.role,
        active: u.active,
        joinedOn: istYmd(u.createdAt),
        cells: Object.fromEntries(records.map((r) => [r.date, r.status])) as Record<string, AttendanceStatus>,
        /** Days marked from a kiosk: date to the name of who marked it (null when that account was deleted). */
        kiosk: Object.fromEntries(
          rows.filter((r) => r.userId === u.id && r.markedVia === "kiosk").map((r) => [ymdOf(r.date), r.markedBy?.name ?? null]),
        ) as Record<string, string | null>,
        summary: summarise(month, records, today, istYmd(u.createdAt)),
      };
    }),
  };
}
