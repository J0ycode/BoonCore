import type { z } from "zod";
import { Prisma, type OrderStatus } from "../../generated/prisma/client.js";
import { istDateStart } from "../../lib/istTime.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { customerInScope, customerSearch, notWalkIn, websiteCustomer } from "../customers/scope.js";
import type { customerListQuery } from "./schema.js";

type CustomerEdit = { name?: string; phone?: string; email?: string | null };

/** Orders that count as a sale for lifetime value, order count and reports. */
export const SOLD_STATUSES: OrderStatus[] = ["PAID", "PACKED", "SHIPPED", "DELIVERED"];

type ListQuery = z.infer<typeof customerListQuery>;
const DAY_MS = 24 * 3600_000;
const everyShop = { kind: "shop", locationIds: null } as const;
export const EXPORT_LIMIT = 5000;

function customerWhere(q: ListQuery): Prisma.CustomerWhereInput {
  // Ops sees website and shop customers alike, but never the shared walk-in record.
  const and: Prisma.CustomerWhereInput[] = [notWalkIn];
  const sold = { status: { in: SOLD_STATUSES } };
  if (q.q) and.push(customerSearch(q.q));
  if (q.audience === "website" || q.audience === "both") and.push(websiteCustomer);
  if (q.audience === "shop" || q.audience === "both") and.push(customerInScope(everyShop));
  if (q.hasOrders === "yes") and.push({ orders: { some: sold } });
  if (q.hasOrders === "no") and.push({ orders: { none: sold } });
  if (q.channel) and.push({ orders: { some: { ...sold, channel: q.channel } } });
  if (q.lastOrderFrom) and.push({ orders: { some: { ...sold, createdAt: { gte: istDateStart(q.lastOrderFrom) } } } });
  if (q.lastOrderTo) {
    const end = new Date(istDateStart(q.lastOrderTo).getTime() + DAY_MS);
    and.push({ orders: { some: { ...sold, createdAt: { lt: end } } } }, { orders: { none: { ...sold, createdAt: { gte: end } } } });
  }
  if (q.tag) and.push({ tags: { some: { tag: q.tag } } });
  return { AND: and };
}

const listSelect = {
  id: true,
  name: true,
  phone: true,
  email: true,
  createdAt: true,
  tags: { select: { tag: true }, orderBy: { tag: "asc" } },
} satisfies Prisma.CustomerSelect;

async function withStats<T extends { id: number; tags: { tag: string }[] }>(rows: T[]) {
  const stats = await prisma.order.groupBy({
    by: ["customerId"],
    where: { customerId: { in: rows.map((r) => r.id) }, status: { in: SOLD_STATUSES } },
    _count: { _all: true },
    _sum: { total: true },
    _max: { createdAt: true },
  });
  const byId = new Map(stats.map((s) => [s.customerId, s]));
  // Channel badges: which panels (website admin, POS) also list this customer.
  const ids = rows.map((r) => r.id);
  const [web, shop] = await Promise.all(
    [websiteCustomer, customerInScope(everyShop)].map((w) =>
      prisma.customer.findMany({ where: { AND: [{ id: { in: ids } }, w] }, select: { id: true } }),
    ),
  );
  const webIds = new Set(web.map((c) => c.id));
  const shopIds = new Set(shop.map((c) => c.id));
  return rows.map(({ tags, ...r }) => {
    const s = byId.get(r.id);
    return {
      ...r,
      tags: tags.map((t) => t.tag),
      orderCount: s?._count._all ?? 0,
      lifetimeValue: s?._sum.total ?? 0,
      lastOrderAt: s?._max.createdAt ?? null,
      website: webIds.has(r.id),
      shop: shopIds.has(r.id),
    };
  });
}

export async function listCustomers(q: ListQuery) {
  const where = customerWhere(q);
  const [total, rows] = await Promise.all([
    prisma.customer.count({ where }),
    prisma.customer.findMany({
      where,
      select: listSelect,
      orderBy: { createdAt: "desc" },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);
  return { customers: await withStats(rows), total, page: q.page, pageSize: q.pageSize };
}

/** Every customer matching the filters (up to EXPORT_LIMIT), for CSV export. */
export async function exportCustomers(q: ListQuery) {
  const rows = await prisma.customer.findMany({
    where: customerWhere(q),
    select: listSelect,
    orderBy: { createdAt: "desc" },
    take: EXPORT_LIMIT,
  });
  return withStats(rows);
}

export async function getCustomer(id: number) {
  const customer = await prisma.customer.findUnique({
    where: { id },
    select: {
      ...listSelect,
      addresses: { orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }] },
      notes: {
        orderBy: { createdAt: "desc" },
        select: { id: true, text: true, createdAt: true, user: { select: { id: true, name: true } } },
      },
      orders: {
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          orderNo: true,
          channel: true,
          status: true,
          subtotal: true,
          discount: true,
          total: true,
          createdAt: true,
          posSale: { select: { cashierName: true, assistedByName: true } },
          _count: { select: { items: true } },
        },
      },
    },
  });
  if (!customer) throw new HttpError(404, "Customer not found");
  const { orders, notes, addresses, ...profile } = customer;
  const [withTotals] = await withStats([profile]);
  const sold = orders.filter((o) => SOLD_STATUSES.includes(o.status));
  const channelTotals = (["ONLINE", "POS"] as const).map((channel) => {
    const list = sold.filter((o) => o.channel === channel);
    return { channel, orders: list.length, revenue: list.reduce((sum, o) => sum + o.total, 0) };
  });
  return {
    customer: withTotals,
    addresses,
    notes,
    channelTotals,
    orders: orders.map(({ _count, posSale, ...o }) => ({
      ...o,
      itemCount: _count.items,
      cashierName: posSale?.cashierName ?? null,
      assistedByName: posSale?.assistedByName ?? null,
    })),
  };
}

export async function addNote(customerId: number, userId: number, text: string) {
  const exists = await prisma.customer.count({ where: { id: customerId } });
  if (!exists) throw new HttpError(404, "Customer not found");
  return prisma.customerNote.create({
    data: { customerId, userId, text },
    select: { id: true, text: true, createdAt: true, user: { select: { id: true, name: true } } },
  });
}

export async function setTags(customerId: number, tags: string[]) {
  const exists = await prisma.customer.count({ where: { id: customerId } });
  if (!exists) throw new HttpError(404, "Customer not found");
  const unique = [...new Set(tags)];
  await prisma.$transaction([
    prisma.customerTag.deleteMany({ where: { customerId } }),
    prisma.customerTag.createMany({ data: unique.map((tag) => ({ customerId, tag })) }),
  ]);
  return unique.sort();
}

export async function listTags() {
  const rows = await prisma.customerTag.groupBy({ by: ["tag"], _count: { _all: true }, orderBy: { tag: "asc" } });
  return rows.map((r) => ({ tag: r.tag, count: r._count._all }));
}

/** Updates the profile and returns the names of the fields that actually changed. 409 when the phone belongs to another customer. */
export async function updateCustomer(id: number, input: CustomerEdit, confirmPhoneChange: () => Promise<void>) {
  const current = await prisma.customer.findUnique({ where: { id }, select: { name: true, phone: true, email: true } });
  if (!current) throw new HttpError(404, "Customer not found");
  const data = Object.fromEntries(
    Object.entries(input).filter(([k, v]) => v !== undefined && v !== current[k as keyof CustomerEdit]),
  ) as CustomerEdit;
  if (data.phone) await confirmPhoneChange();
  if (Object.keys(data).length > 0) {
    try {
      await prisma.customer.update({ where: { id }, data });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new HttpError(409, "Another customer already uses that phone number");
      }
      throw err;
    }
  }
  return Object.keys(data);
}

/** Ends every customer session (shop login) by bumping tokenVersion. */
export async function signOutCustomer(id: number) {
  const updated = await prisma.customer.updateMany({ where: { id }, data: { tokenVersion: { increment: 1 } } });
  if (updated.count === 0) throw new HttpError(404, "Customer not found");
}
