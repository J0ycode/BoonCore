import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { soldInRange } from "./reports.js";

export type StaffPerformanceQuery = { from: string; to: string; locationId?: number };

type Row = {
  kind: "billed" | "assisted";
  staffId: number;
  staffName: string;
  role: string | null;
  shop: string | null;
  day: string;
  bills: bigint;
  value: bigint;
  returns: bigint;
};

const num = (v: bigint | number | null) => Number(v ?? 0);

/**
 * POS sales per staff member over an IST date range: bills they rang up as cashier and bills they were picked as the
 * helper on. A bill where the helper is also the cashier counts once, as billed. Returns are the refunds on those bills
 * (whenever made), the same way the till nets customer spend. TEST and sandbox accounts are left out entirely.
 */
export async function staffPerformance(q: StaffPerformanceQuery) {
  const sold = soldInRange({ from: q.from, to: q.to, groupBy: "day" });
  const shop = q.locationId ? Prisma.sql`AND ps."locationId" = ${q.locationId}` : Prisma.empty;
  const rows = await prisma.$queryRaw<Row[]>`
    WITH sales AS (
      SELECT ps."cashierId", ps."cashierName", ps."assistedById", ps."assistedByName", ps."locationId", o."total",
             to_char(COALESCE(o."paidAt", o."createdAt") AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS "day",
             COALESCE((SELECT SUM(r."refundAmount") FROM "PosReturn" r WHERE r."orderId" = o."id"), 0) AS "returned"
      FROM "Order" o JOIN "PosSale" ps ON ps."orderId" = o."id"
      WHERE ${sold} AND o."channel" = 'POS'::"OrderChannel" ${shop}
    ), credited AS (
      SELECT 'billed' AS "kind", "cashierId" AS "staffId", "cashierName" AS "staffName", "locationId", "day", "total", "returned" FROM sales
      UNION ALL
      SELECT 'assisted', "assistedById", COALESCE("assistedByName", ''), "locationId", "day", "total", "returned" FROM sales
      WHERE "assistedById" IS NOT NULL AND "assistedById" <> "cashierId"
    )
    SELECT c."kind", c."staffId", COALESCE(MAX(u."name"), MAX(c."staffName")) AS "staffName", MAX(u."role"::text) AS "role",
           MAX(l."name") AS "shop", c."day",
           COUNT(*) AS "bills", SUM(c."total")::bigint AS "value", SUM(c."returned")::bigint AS "returns"
    FROM credited c
    LEFT JOIN "User" u ON u."id" = c."staffId"
    LEFT JOIN "Location" l ON l."id" = c."locationId"
    WHERE u."id" IS NULL OR (u."role" <> 'TEST'::"StaffRole" AND u."username" NOT LIKE 'test-sandbox-%')
    GROUP BY c."kind", c."staffId", c."locationId", c."day"`;

  type Acc = {
    staffId: number;
    name: string;
    role: string | null;
    billedBills: number;
    billedValue: number;
    assistedBills: number;
    assistedValue: number;
    returns: number;
    shops: Map<string, number>;
  };
  const staff = new Map<number, Acc>();
  const days = new Map<string, { day: string; bills: number; value: number }>();
  let returns = 0;
  for (const r of rows) {
    const s: Acc = staff.get(r.staffId) ?? {
      staffId: r.staffId,
      name: r.staffName,
      role: r.role,
      billedBills: 0,
      billedValue: 0,
      assistedBills: 0,
      assistedValue: 0,
      returns: 0,
      shops: new Map(),
    };
    const bills = num(r.bills);
    const value = num(r.value);
    if (r.kind === "billed") {
      s.billedBills += bills;
      s.billedValue += value;
      // Each bill has exactly one cashier, so billed rows alone give distinct-bill totals (no double count with helpers).
      const d = days.get(r.day) ?? { day: r.day, bills: 0, value: 0 };
      d.bills += bills;
      d.value += value;
      days.set(r.day, d);
      returns += num(r.returns);
    } else {
      s.assistedBills += bills;
      s.assistedValue += value;
    }
    s.returns += num(r.returns);
    const shopName = r.shop ?? "Unknown shop";
    s.shops.set(shopName, (s.shops.get(shopName) ?? 0) + value);
    staff.set(r.staffId, s);
  }

  const ranked = [...staff.values()]
    .map(({ shops, ...s }) => {
      const bills = s.billedBills + s.assistedBills;
      const value = s.billedValue + s.assistedValue;
      const topShop = [...shops].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      return { ...s, bills, value, avgBill: bills ? Math.round(value / bills) : 0, topShop };
    })
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  const series = [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
  const totals = {
    bills: series.reduce((t, d) => t + d.bills, 0),
    value: series.reduce((t, d) => t + d.value, 0),
    assistedBills: ranked.reduce((t, s) => t + s.assistedBills, 0),
    returns,
  };
  return { range: { from: q.from, to: q.to }, locationId: q.locationId ?? null, staff: ranked, totals, series };
}
