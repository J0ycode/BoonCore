import type { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { creditLedger } from "../credits/service.js";
import { SOLD_STATUSES } from "../ops/customers.js";
import type { scopedListQuery } from "./schema.js";
import { customerInScope, customerSearch, scopedOrders, type CustomerScope } from "./scope.js";

type ListQuery = z.infer<typeof scopedListQuery>;

const profileSelect = { id: true, name: true, phone: true, email: true, createdAt: true } satisfies Prisma.CustomerSelect;

/** Order count, value and last order from the scope's own orders only, so the admin never sees shop spend or back. */
async function scopedStats(scope: CustomerScope, ids: number[]) {
  const stats = await prisma.order.groupBy({
    by: ["customerId"],
    where: { ...scopedOrders(scope), customerId: { in: ids }, status: { in: SOLD_STATUSES } },
    _count: { _all: true },
    _sum: { total: true },
    _max: { createdAt: true },
  });
  return new Map(stats.map((s) => [s.customerId, { orderCount: s._count._all, totalSpent: s._sum.total ?? 0, lastOrderAt: s._max.createdAt }]));
}

const noStats = { orderCount: 0, totalSpent: 0, lastOrderAt: null };

export async function listScopedCustomers(scope: CustomerScope, q: ListQuery) {
  const where: Prisma.CustomerWhereInput = { AND: [customerInScope(scope), ...(q.q ? [customerSearch(q.q)] : [])] };
  const [total, rows] = await Promise.all([
    prisma.customer.count({ where }),
    prisma.customer.findMany({ where, select: profileSelect, orderBy: { createdAt: "desc" }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
  ]);
  const stats = await scopedStats(scope, rows.map((r) => r.id));
  return { customers: rows.map((r) => ({ ...r, ...(stats.get(r.id) ?? noStats) })), total, page: q.page, pageSize: q.pageSize };
}

/** One customer with the scope's orders only. Outside the scope it is the same 404 as a missing customer. */
export async function getScopedCustomer(scope: CustomerScope, id: number) {
  const customer = await prisma.customer.findFirst({ where: { AND: [{ id }, customerInScope(scope)] }, select: profileSelect });
  if (!customer) throw new HttpError(404, "Customer not found");
  const [orders, stats] = await Promise.all([
    prisma.order.findMany({
      where: { ...scopedOrders(scope), customerId: id },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: {
        id: true,
        orderNo: true,
        status: true,
        total: true,
        createdAt: true,
        posSale: { select: { location: { select: { name: true } } } },
        _count: { select: { items: true } },
      },
    }),
    scopedStats(scope, [id]),
  ]);
  return {
    customer: { ...customer, ...(stats.get(id) ?? noStats) },
    /**
     * Boon Credits are one balance across shop and website, so every entry shows in either scope; order numbers and
     * lots only for the scope's own orders.
     */
    credits: await creditLedger(id, scopedOrders(scope)),
    orders: orders.map(({ _count, posSale, ...o }) => ({ ...o, shop: posSale?.location.name ?? null, itemCount: _count.items })),
  };
}
