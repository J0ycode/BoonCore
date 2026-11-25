import type { Prisma } from "../../generated/prisma/client.js";
import { istDateStart } from "../../lib/istTime.js";
import { padSeq } from "../../lib/orderNumbers.js";
import { prisma } from "../../lib/prisma.js";
import { WALK_IN_PHONE } from "../pos/service.js";
import type { BillsQuery } from "./schema.js";

const DAY_MS = 24 * 3600_000;

/** Bill number, short number (12 finds POSB1-00012 and POSB2-00012), phone (4+ digits) or customer name. */
function searchWhere(q: string): Prisma.OrderWhereInput {
  const or: Prisma.OrderWhereInput[] = [{ orderNo: { contains: q, mode: "insensitive" } }];
  if (/^\d{1,5}$/.test(q)) or.push({ orderNo: { endsWith: `-${padSeq(Number(q))}` } });
  // Only digit-like searches match phone numbers, so "POSB1-0001" does not match phones containing 0001.
  if (/^[\d\s+-]{4,}$/.test(q)) or.push({ customer: { phone: { contains: q.replace(/\D/g, "").slice(-10) } } });
  if (/[a-z]/i.test(q)) or.push({ customer: { name: { contains: q, mode: "insensitive" } } });
  return { OR: or };
}

/** The bills a query covers, before paging: POS orders whose IST day is within from..to. */
export function billsWhere({ from, to, locationId, q, cashierId, method, returns }: BillsQuery): Prisma.OrderWhereInput {
  const posSale: Prisma.PosSaleWhereInput = { ...(locationId && { locationId }), ...(cashierId && { cashierId }) };
  return {
    channel: "POS",
    createdAt: { gte: istDateStart(from), lt: new Date(istDateStart(to).getTime() + DAY_MS) },
    posSale,
    ...(method && { payments: { some: { method } } }),
    ...(returns && { OR: [{ posReturns: { some: {} } }, { posSale: { exchangeCredit: { gt: 0 } } }] }),
    ...(q && { AND: [searchWhere(q)] }),
  };
}

/** Shops that bill (they have a bill prefix), for the shop filter. */
const billingShops = () =>
  prisma.location.findMany({
    where: { billPrefix: { not: null } },
    orderBy: { name: "asc" },
    select: { id: true, name: true, billPrefix: true },
  });

/** Everyone who billed in the range at the shop (removed accounts too), for the cashier filter. */
async function cashiersIn(query: BillsQuery) {
  const rows = await prisma.posSale.groupBy({
    by: ["cashierId", "cashierName"],
    where: { order: billsWhere({ ...query, q: undefined, cashierId: undefined, method: undefined, returns: undefined }) },
  });
  const byId = new Map(rows.map((r) => [r.cashierId, r.cashierName]));
  return [...byId].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Totals for every bill the filters cover (not only this page): bills, sales (bill totals), returns refunded or
 * credited on them, net sales, discounts staff gave (line discounts per unit x qty plus bill discounts) and the
 * Boon Credits used.
 */
export async function billTotals(where: Prisma.OrderWhereInput) {
  const [orders, returns, lines] = await Promise.all([
    prisma.order.aggregate({ where, _count: { _all: true }, _sum: { total: true, discount: true, creditDiscount: true } }),
    prisma.posReturn.aggregate({ where: { order: where }, _sum: { refundAmount: true } }),
    prisma.orderItem.findMany({ where: { order: where, lineDiscount: { gt: 0 } }, select: { lineDiscount: true, qty: true } }),
  ]);
  const sales = orders._sum.total ?? 0;
  const returned = returns._sum.refundAmount ?? 0;
  return {
    bills: orders._count._all,
    sales,
    returns: returned,
    netSales: sales - returned,
    discounts: (orders._sum.discount ?? 0) + lines.reduce((s, l) => s + l.lineDiscount * l.qty, 0),
    credits: orders._sum.creditDiscount ?? 0,
  };
}

export async function listBills(query: BillsQuery) {
  const where = billsWhere(query);
  const { page, pageSize } = query;
  const [orders, totals, shops, cashiers] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        customer: { select: { name: true, phone: true } },
        payments: { orderBy: { id: "asc" }, select: { method: true } },
        posReturns: { select: { refundAmount: true } },
        posSale: {
          select: { cashierName: true, assistedByName: true, exchangeCredit: true, location: { select: { id: true, name: true, billPrefix: true } } },
        },
        _count: { select: { items: true } },
      },
    }),
    billTotals(where),
    billingShops(),
    cashiersIn(query),
  ]);
  return {
    items: orders.map((o) => ({
      orderNo: o.orderNo,
      createdAt: o.createdAt,
      shop: o.posSale?.location ?? null,
      customer: o.customer.phone === WALK_IN_PHONE ? null : o.customer,
      itemCount: o._count.items,
      total: o.total,
      methods: [...new Set(o.payments.map((p) => p.method).filter((m) => m !== null))],
      cashierName: o.posSale?.cashierName ?? null,
      assistedByName: o.posSale?.assistedByName ?? null,
      returnCount: o.posReturns.length,
      refunded: o.posReturns.reduce((sum, r) => sum + r.refundAmount, 0),
      /** Paid for in part by a return on an earlier bill. */
      exchange: (o.posSale?.exchangeCredit ?? 0) > 0,
    })),
    page,
    pageSize,
    totals,
    shops,
    cashiers,
  };
}
