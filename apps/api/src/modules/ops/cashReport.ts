import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { CASH_CATEGORIES, CATEGORY_LABELS, cashTotals, dbDate, toEntry, ymdOf } from "../pos/cash.js";
import { ensurePastDaysFinal } from "../pos/service.js";

const ENTRY_LIMIT = 2000;
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const ALL_CATEGORIES = [...new Set(Object.values(CASH_CATEGORIES).flat())] as [string, ...string[]];

export const cashReportQuery = z
  .object({
    from: ymd,
    to: ymd,
    locationId: z.coerce.number().int().positive().optional(),
    type: z.enum(["EXPENSE", "WITHDRAWAL", "PAY_IN"]).optional(),
    category: z.enum(ALL_CATEGORIES).optional(),
  })
  .refine((r) => r.from <= r.to, { message: "From date must be on or before the to date", path: ["from"] })
  .refine((r) => Date.parse(r.to) - Date.parse(r.from) <= 731 * 24 * 3600_000, {
    message: "Pick a range of at most two years",
    path: ["to"],
  });
export type CashReportQuery = z.infer<typeof cashReportQuery>;

type Sums = { expenses: number; withdrawals: number; payIns: number };
const toSums = (t: ReturnType<typeof cashTotals>): Sums => ({ expenses: t.expensesTotal, withdrawals: t.withdrawalsTotal, payIns: t.payInsTotal });

/**
 * POS cash drawer entries over an IST date range. Type/category filters apply to the entries and their totals; the daily
 * table always shows the whole drawer per shop and day (stored close or tally figures, or live entry totals while a day
 * is open). `closed` is a day finalized after midnight; `tallySaved` is today's day with a tally saved so far.
 */
export async function cashReport(q: CashReportQuery) {
  await ensurePastDaysFinal(new Date(), q.locationId);
  const where: Prisma.PosCashEntryWhereInput = {
    day: { gte: dbDate(q.from), lte: dbDate(q.to) },
    ...(q.locationId && { locationId: q.locationId }),
    ...(q.type && { type: q.type }),
    ...(q.category && { category: q.category }),
  };
  const dayWhere = { day: { gte: q.from, lte: q.to }, ...(q.locationId && { locationId: q.locationId }) };
  const [rows, groups, voidedCount, shops, closes, opens, allDayEntries] = await Promise.all([
    prisma.posCashEntry.findMany({ where, orderBy: [{ createdAt: "desc" }], take: ENTRY_LIMIT }),
    prisma.posCashEntry.groupBy({
      by: ["type", "category", "locationId"],
      where: { ...where, voidedAt: null },
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.posCashEntry.count({ where: { ...where, voidedAt: { not: null } } }),
    prisma.location.findMany({ where: { type: "STORE" }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.posDayClose.findMany({ where: dayWhere }),
    prisma.posDayOpen.findMany({ where: dayWhere }),
    prisma.posCashEntry.findMany({
      where: { day: where.day, ...(q.locationId && { locationId: q.locationId }), voidedAt: null },
      select: { locationId: true, day: true, type: true, amount: true, voidedAt: true },
    }),
  ]);
  const shopName = new Map(shops.map((s) => [s.id, s.name]));
  // Totals come from the database so they stay exact when the entry list is cut at ENTRY_LIMIT.
  const live = groups.map((g) => ({ ...g, amount: g._sum.amount ?? 0, count: g._count._all, voidedAt: null }));

  const byCategory = new Map<string, { type: string; category: string; label: string; amount: number; count: number }>();
  for (const g of live) {
    const key = `${g.type}:${g.category}`;
    const row = byCategory.get(key) ?? { type: g.type, category: g.category, label: CATEGORY_LABELS[g.category] ?? g.category, amount: 0, count: 0 };
    row.amount += g.amount;
    row.count += g.count;
    byCategory.set(key, row);
  }
  const byShop = [...new Set(live.map((g) => g.locationId))].map((id) => ({
    locationId: id,
    name: shopName.get(id) ?? `Shop ${id}`,
    ...toSums(cashTotals(live.filter((g) => g.locationId === id))),
  }));

  const keyOf = (locationId: number, day: string) => `${day}:${locationId}`;
  const entriesByDay = new Map<string, typeof allDayEntries>();
  for (const e of allDayEntries) {
    const k = keyOf(e.locationId, ymdOf(e.day));
    entriesByDay.set(k, [...(entriesByDay.get(k) ?? []), e]);
  }
  const floatOf = new Map(opens.map((o) => [keyOf(o.locationId, o.day), o]));
  const closedKeys = new Set(closes.map((c) => keyOf(c.locationId, c.day)));
  const daily = [
    ...closes.map((c) => ({
      day: c.day,
      locationId: c.locationId,
      shop: shopName.get(c.locationId) ?? `Shop ${c.locationId}`,
      closed: c.finalizedAt !== null,
      tallySaved: c.finalizedAt === null && c.saveCount > 0,
      noTally: c.noTally,
      openingFloat: c.openingFloat,
      floatSource: floatOf.get(keyOf(c.locationId, c.day))?.floatSource ?? null,
      cashSales: c.cashSales as number | null,
      cashRefunds: c.cashRefunds as number | null,
      expenses: c.expensesTotal,
      withdrawals: c.withdrawalsTotal,
      payIns: c.payInsTotal,
      expectedCash: c.expectedCash as number | null,
      countedCash: c.countedCash,
      variance: c.variance,
    })),
    ...[...new Set([...opens.map((o) => keyOf(o.locationId, o.day)), ...entriesByDay.keys()])]
      .filter((k) => !closedKeys.has(k))
      .map((k) => {
        const [day, id] = k.split(":");
        const locationId = Number(id);
        const open = floatOf.get(k);
        const sums = toSums(cashTotals(entriesByDay.get(k) ?? []));
        return {
          day,
          locationId,
          shop: shopName.get(locationId) ?? `Shop ${locationId}`,
          closed: false,
          tallySaved: false,
          noTally: false,
          openingFloat: open?.openingFloat ?? 0,
          floatSource: open?.floatSource ?? null,
          cashSales: null,
          cashRefunds: null,
          ...sums,
          expectedCash: null,
          countedCash: null,
          variance: null,
        };
      }),
  ].sort((a, b) => (a.day === b.day ? a.shop.localeCompare(b.shop) : b.day.localeCompare(a.day)));

  return {
    totals: { ...toSums(cashTotals(live)), count: live.reduce((n, g) => n + g.count, 0), voidedCount },
    byCategory: [...byCategory.values()].sort((a, b) => b.amount - a.amount),
    byShop: byShop.sort((a, b) => a.name.localeCompare(b.name)),
    daily,
    entries: rows.map((r) => ({ ...toEntry(r), shop: shopName.get(r.locationId) ?? `Shop ${r.locationId}` })),
    truncated: rows.length === ENTRY_LIMIT,
    shops,
  };
}
