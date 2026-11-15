import { z } from "zod";
import type { PosCashType, Prisma, StaffRole } from "../../generated/prisma/client.js";
import { hasFullAccess } from "../../lib/access.js";
import { istDayStart } from "../../lib/istTime.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { approval } from "./schema.js";

/**
 * The cash drawer outside sales: EXPENSE and WITHDRAWAL take cash out, PAY_IN puts it in. Entries are only added for
 * today (IST) while the day is open, and are voided rather than deleted. Withdrawals are counted inside the day, so the
 * counted cash at close already reflects them and is what the next day's float carries over.
 */

type Db = Prisma.TransactionClient | typeof prisma;
interface Staff {
  id: number;
  name: string;
  role: StaffRole;
}
type Approver = { id: number; name: string };

export const CASH_CATEGORIES = {
  EXPENSE: ["TEA_SNACKS", "CLEANING", "TRANSPORT", "SUPPLIES", "REPAIRS", "SALARY_ADVANCE", "OTHER"],
  WITHDRAWAL: ["OWNER_WITHDRAWAL", "BANK_DEPOSIT", "OTHER"],
  PAY_IN: ["CHANGE_TOP_UP", "OTHER"],
} as const satisfies Record<PosCashType, readonly string[]>;

export const CATEGORY_LABELS: Record<string, string> = {
  TEA_SNACKS: "Tea & snacks",
  CLEANING: "Cleaning",
  TRANSPORT: "Transport",
  SUPPLIES: "Supplies",
  REPAIRS: "Repairs",
  SALARY_ADVANCE: "Salary advance",
  OWNER_WITHDRAWAL: "Owner withdrawal",
  BANK_DEPOSIT: "Bank deposit",
  CHANGE_TOP_UP: "Change top-up",
  OTHER: "Other",
};

export const TYPE_LABELS: Record<PosCashType, string> = { EXPENSE: "expense", WITHDRAWAL: "withdrawal", PAY_IN: "cash in" };

/** STAFF may void their own entry for this long; OWNER/DEVELOPER any time before the day is closed. */
export const STAFF_VOID_WINDOW_MS = 15 * 60_000;

const cashType = z.enum(["EXPENSE", "WITHDRAWAL", "PAY_IN"]);
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const queryId = z.coerce.number().int().positive();

export const cashEntryBody = z
  .object({
    locationId: z.number().int().positive(),
    type: cashType,
    category: z.string().trim().toUpperCase().max(40),
    amount: z.number().int().min(1, "Amount must be positive").max(100_000_000),
    note: z
      .string()
      .trim()
      .max(300)
      .transform((s) => s || null)
      .nullish(),
    approval: approval.optional(),
  })
  .superRefine((b, ctx) => {
    if (!(CASH_CATEGORIES[b.type] as readonly string[]).includes(b.category)) {
      ctx.addIssue({ code: "custom", path: ["category"], message: "Pick a category for this kind of entry" });
    }
    if (b.category === "OTHER" && !b.note) ctx.addIssue({ code: "custom", path: ["note"], message: "Add a note for Other" });
  });

export const voidBody = z.object({ reason: z.string().trim().min(3, "Give a reason").max(300) });
export const cashIdParam = z.object({ id: queryId });
export const cashDayQuery = z.object({ locationId: queryId, day: ymd.optional() });
export type CashEntryBody = z.infer<typeof cashEntryBody>;

const IST_OFFSET_MS = 330 * 60_000;
export const todayYmd = (at = new Date()) => new Date(istDayStart(at).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
/** PosCashEntry.day is a DATE column; Prisma maps it to UTC midnight. */
export const dbDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
export const ymdOf = (d: Date) => d.toISOString().slice(0, 10);

export type CashTotals = { expensesTotal: number; withdrawalsTotal: number; payInsTotal: number };

/** Sums non-voided entries by type. */
export function cashTotals(entries: { type: PosCashType; amount: number; voidedAt: Date | null }[]): CashTotals {
  const t: CashTotals = { expensesTotal: 0, withdrawalsTotal: 0, payInsTotal: 0 };
  for (const e of entries) {
    if (e.voidedAt) continue;
    if (e.type === "EXPENSE") t.expensesTotal += e.amount;
    else if (e.type === "WITHDRAWAL") t.withdrawalsTotal += e.amount;
    else t.payInsTotal += e.amount;
  }
  return t;
}

/** Expected cash = opening float + cash sales − cash refunds + cash in − expenses − withdrawals. `cashInDrawer` is sales minus refunds. */
export const expectedCashFor = (openingFloat: number, cashInDrawer: number, t: CashTotals) =>
  openingFloat + cashInDrawer + t.payInsTotal - t.expensesTotal - t.withdrawalsTotal;

type EntryRow = Prisma.PosCashEntryGetPayload<object>;
export const toEntry = (e: EntryRow) => ({
  id: e.id,
  locationId: e.locationId,
  day: ymdOf(e.day),
  type: e.type,
  category: e.category,
  categoryLabel: CATEGORY_LABELS[e.category] ?? e.category,
  amount: e.amount,
  note: e.note,
  createdById: e.createdById,
  createdByName: e.createdByName,
  approverName: e.approverName,
  createdAt: e.createdAt,
  voidedAt: e.voidedAt,
  voidedByName: e.voidedByName,
  voidReason: e.voidReason,
});

/** A day's entries (oldest first) and their non-voided totals. */
export async function dayCash(db: Db, locationId: number, day: string) {
  const rows = await db.posCashEntry.findMany({ where: { locationId, day: dbDate(day) }, orderBy: { createdAt: "asc" } });
  return { entries: rows.map(toEntry), totals: cashTotals(rows) };
}

/** Phrase for the activity feed, e.g. "₹120 expense (Tea & snacks) at Store 1". */
export const entryPhrase = (e: { type: PosCashType; category: string; amount: number }, shopName: string) =>
  `₹${(e.amount / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })} ${TYPE_LABELS[e.type]} (${CATEGORY_LABELS[e.category] ?? e.category}) at ${shopName}`;

async function openShop(db: Db, locationId: number) {
  const shop = await db.location.findUnique({ where: { id: locationId }, select: { name: true, type: true, active: true } });
  if (!shop || shop.type !== "STORE") throw new HttpError(404, "Shop not found");
  if (!shop.active) throw new HttpError(409, "This shop is not active");
  return shop;
}

const isClosed = async (db: Db, locationId: number, day: string) =>
  !!(await db.posDayClose.findUnique({ where: { locationId_day: { locationId, day } }, select: { id: true } }));

/** STAFF withdrawals need an approver (verified by the route with verifyApprover); OWNER/DEVELOPER never do. */
export const withdrawalNeedsApproval = (type: PosCashType, role: StaffRole) => type === "WITHDRAWAL" && !hasFullAccess(role);

export async function addCashEntry(body: CashEntryBody, staff: Staff, approver: Approver | null, ip: string | null) {
  const needsApproval = withdrawalNeedsApproval(body.type, staff.role);
  if (needsApproval && !approver) {
    throw new HttpError(403, "Cash withdrawals need owner approval", { needsApproval: true });
  }
  const day = todayYmd();
  return prisma.$transaction(async (tx) => {
    const shop = await openShop(tx, body.locationId);
    if (await isClosed(tx, body.locationId, day)) throw new HttpError(409, "Today is already closed for this shop");
    const approvedBy = needsApproval ? approver : null;
    const row = await tx.posCashEntry.create({
      data: {
        locationId: body.locationId,
        day: dbDate(day),
        type: body.type,
        category: body.category,
        amount: body.amount,
        note: body.note ?? null,
        createdById: staff.id,
        createdByName: staff.name,
        approverId: approvedBy?.id ?? null,
        approverName: approvedBy?.name ?? null,
      },
    });
    if (approvedBy) {
      await tx.auditLog.create({
        data: { actorId: approvedBy.id, action: "pos.withdrawal_approved", targetType: "PosCashEntry", targetId: String(row.id), fields: ["amount"], ip },
      });
    }
    return { entry: toEntry(row), phrase: entryPhrase(row, shop.name) };
  });
}

export async function cashEntryLocationId(id: number) {
  const row = await prisma.posCashEntry.findUnique({ where: { id }, select: { locationId: true } });
  if (!row) throw new HttpError(404, "Entry not found");
  return row.locationId;
}

export async function voidCashEntry(id: number, reason: string, staff: Staff, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const row = await tx.posCashEntry.findUnique({ where: { id } });
    if (!row) throw new HttpError(404, "Entry not found");
    if (row.voidedAt) throw new HttpError(409, "This entry is already voided");
    if (await isClosed(tx, row.locationId, ymdOf(row.day))) throw new HttpError(409, "The day is closed; its entries can no longer be voided");
    if (!hasFullAccess(staff.role)) {
      if (row.createdById !== staff.id) throw new HttpError(403, "You can only void entries you recorded");
      if (now.getTime() - row.createdAt.getTime() > STAFF_VOID_WINDOW_MS) {
        throw new HttpError(403, "Entries can only be voided within 15 minutes. Ask an owner.");
      }
    }
    const done = await tx.posCashEntry.updateMany({
      where: { id, voidedAt: null },
      data: { voidedAt: now, voidedById: staff.id, voidedByName: staff.name, voidReason: reason },
    });
    if (done.count !== 1) throw new HttpError(409, "This entry is already voided");
    const shop = await tx.location.findUniqueOrThrow({ where: { id: row.locationId }, select: { name: true } });
    const updated = await tx.posCashEntry.findUniqueOrThrow({ where: { id } });
    return { entry: toEntry(updated), phrase: `a ${entryPhrase(row, shop.name)}` };
  });
}

/**
 * The float to start `day` with: the counted cash of the shop's most recent closed day before it (days never closed are
 * skipped). A close without a count falls back to its expected cash. Null when the shop has never closed a day.
 */
export async function openingSuggestion(db: Db, locationId: number, day: string) {
  const last = await db.posDayClose.findFirst({
    where: { locationId, day: { lt: day } },
    orderBy: { day: "desc" },
    select: { day: true, countedCash: true, expectedCash: true },
  });
  if (!last) return null;
  return { amount: last.countedCash ?? last.expectedCash, fromDay: last.day, counted: last.countedCash !== null };
}
