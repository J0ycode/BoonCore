import { z } from "zod";
import type { PosCashType, Prisma, StaffRole } from "../../generated/prisma/client.js";
import { hasFullAccess } from "../../lib/access.js";
import { istDayStart } from "../../lib/istTime.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";

/**
 * The cash drawer outside sales: EXPENSE and WITHDRAWAL take cash out, PAY_IN puts it in. Entries are only added for
 * today (IST), also after a tally save, and are voided rather than deleted. A day closes automatically at IST midnight.
 * Withdrawals are counted inside the day, so the counted cash of the last tally already reflects them and is what the
 * next day's float carries over.
 */

type Db = Prisma.TransactionClient | typeof prisma;
interface Staff {
  id: number;
  name: string;
  role: StaffRole;
}

export const CASH_CATEGORIES = {
  EXPENSE: ["TEA_SNACKS", "CLEANING", "TRANSPORT", "SUPPLIES", "REPAIRS", "SALARY_ADVANCE", "CHITTY", "OTHER"],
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
  CHITTY: "Chitty",
  OWNER_WITHDRAWAL: "Owner withdrawal",
  BANK_DEPOSIT: "Bank deposit",
  CHANGE_TOP_UP: "Change top-up",
  OTHER: "Other",
};

export const TYPE_LABELS: Record<PosCashType, string> = { EXPENSE: "expense", WITHDRAWAL: "withdrawal", PAY_IN: "cash in" };

/** STAFF may void their own entry for this long; OWNER/DEVELOPER any time before the day closes at midnight. */
export const STAFF_VOID_WINDOW_MS = 15 * 60_000;

/** Any POS staff may edit a bill or cash entry for this long after it was made, by server time. */
export const EDIT_WINDOW_MS = 60 * 60_000;

/** Milliseconds of the edit window left at `now`; 0 once it has run out or the IST day has ended. */
export function editMsLeft(createdAt: Date, now = new Date()) {
  if (todayYmd(createdAt) !== todayYmd(now)) return 0;
  return Math.max(0, createdAt.getTime() + EDIT_WINDOW_MS - now.getTime());
}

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
  })
  .superRefine((b, ctx) => {
    if (!(CASH_CATEGORIES[b.type] as readonly string[]).includes(b.category)) {
      ctx.addIssue({ code: "custom", path: ["category"], message: "Pick a category for this kind of entry" });
    }
    if (b.category === "OTHER" && !b.note) ctx.addIssue({ code: "custom", path: ["note"], message: "Add a note for Other" });
  });

/** An edit within the 60-minute window: the type stays, so the category must suit it. */
export const cashEditBody = z.object({
  category: z.string().trim().toUpperCase().max(40),
  amount: z.number().int().min(1, "Amount must be positive").max(100_000_000),
  note: z
    .string()
    .trim()
    .max(300)
    .transform((s) => s || null)
    .nullish(),
});
export type CashEditBody = z.infer<typeof cashEditBody>;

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
  editedAt: e.editedAt,
  editedByName: e.editedByName,
  /** Ms of the edit window left now; 0 for a voided entry. */
  editMsLeft: e.voidedAt ? 0 : editMsLeft(e.createdAt),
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

/** Past days are closed (finalized automatically after midnight); today stays open after any number of tally saves. */
const isClosed = (day: string) => day < todayYmd();

/** No approver for any entry: withdrawals notify the owners instead (see the route). */
export async function addCashEntry(body: CashEntryBody, staff: Staff) {
  const day = todayYmd();
  return prisma.$transaction(async (tx) => {
    const shop = await openShop(tx, body.locationId);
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
      },
    });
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
    if (isClosed(ymdOf(row.day))) throw new HttpError(409, "The day is closed; its entries can no longer be voided");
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

const cashSnapshot = (e: EntryRow) => ({ type: e.type, category: e.category, amount: e.amount, note: e.note });

/** Changes amount, category and note within the edit window. The day's totals follow, as they sum the entries live. */
export async function editCashEntry(id: number, body: CashEditBody, staff: Staff, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "PosCashEntry" WHERE "id" = ${id} FOR UPDATE`;
    const row = await tx.posCashEntry.findUnique({ where: { id } });
    if (!row) throw new HttpError(404, "Entry not found");
    if (row.voidedAt) throw new HttpError(409, "A voided entry cannot be edited");
    // The void rule: STAFF and STORE_STAFF change only their own entries.
    if (!hasFullAccess(staff.role) && row.createdById !== staff.id) throw new HttpError(403, "You can only edit entries you recorded");
    if (editMsLeft(row.createdAt, now) === 0) throw new HttpError(409, "Entries can be edited only within 60 minutes of being recorded");
    if (!(CASH_CATEGORIES[row.type] as readonly string[]).includes(body.category)) {
      throw new HttpError(400, "Pick a category for this kind of entry");
    }
    if (body.category === "OTHER" && !body.note) throw new HttpError(400, "Add a note for Other");
    const updated = await tx.posCashEntry.update({
      where: { id },
      data: {
        category: body.category,
        amount: body.amount,
        note: body.note ?? null,
        editedAt: now,
        editedByName: staff.name,
        // An approval covered the old amount only.
        ...(body.amount > row.amount && { approverId: null, approverName: null }),
      },
    });
    const edit = await tx.posEdit.create({
      data: {
        kind: "CASH",
        locationId: row.locationId,
        cashEntryId: id,
        editedById: staff.id,
        editedByName: staff.name,
        before: cashSnapshot(row),
        after: cashSnapshot(updated),
      },
    });
    const shop = await tx.location.findUniqueOrThrow({ where: { id: row.locationId }, select: { name: true } });
    return {
      entry: toEntry(updated),
      phrase: `a ${entryPhrase(updated, shop.name)}`,
      editId: edit.id,
      /** The owners hear about every withdrawal, so a changed withdrawal amount is announced again. */
      notifyWithdrawal: updated.type === "WITHDRAWAL" && updated.amount !== row.amount,
    };
  });
}

/**
 * The float to start `day` with: the counted cash of the shop's most recent tallied or closed day before it (days without
 * a row are skipped). A row without a count falls back to its expected cash. Null when the shop has never closed a day.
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
