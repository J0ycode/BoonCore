import type { z } from "zod";
import type { MessageTemplateKey, OrderStatus, Prisma } from "../../generated/prisma/client.js";
import { istDateStart, istYear } from "../../lib/istTime.js";
import { prisma } from "../../lib/prisma.js";
import { nextNumber } from "../../lib/sequence.js";
import { returnOnlineStock } from "../../lib/stock.js";
import { HttpError } from "../../middleware/error.js";
import { getShopSettings, templateBody } from "../admin-settings/service.js";
import { reverseOrderCredits } from "../credits/service.js";
import { createRefundTask, notifyRefundTask, refundableAmount } from "../refunds/service.js";
import { fillTemplate } from "../admin-settings/templates.js";
import type { listQuery, StatusChange } from "./schema.js";

/** Staff-driven status flow. Anything not listed here is answered with 409. */
export const NEXT_STATUSES: Partial<Record<OrderStatus, OrderStatus[]>> = {
  PAID: ["PACKED", "CANCELLED"],
  PACKED: ["SHIPPED", "CANCELLED"],
  SHIPPED: ["DELIVERED"],
};

const INVOICEABLE: OrderStatus[] = ["PAID", "PACKED", "SHIPPED", "DELIVERED"];
const DAY_MS = 86_400_000;

export const rupees = (paise: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(paise / 100);

export async function listOrders(query: z.infer<typeof listQuery>) {
  const { q, status, from, to, page, pageSize } = query;
  // The website admin works with website orders only; shop (POS) bills and their customers belong to the POS and ops.
  const where: Prisma.OrderWhereInput = { status, channel: "ONLINE" };
  if (from || to) {
    where.createdAt = {
      ...(from && { gte: istDateStart(from) }),
      ...(to && { lt: new Date(istDateStart(to).getTime() + DAY_MS) }),
    };
  }
  if (q) {
    const digits = q.replace(/\D/g, "");
    where.OR = [
      { orderNo: { contains: q, mode: "insensitive" } },
      { shipName: { contains: q, mode: "insensitive" } },
      { customer: { name: { contains: q, mode: "insensitive" } } },
      ...(digits.length >= 4 ? [{ shipPhone: { contains: digits } }, { customer: { phone: { contains: digits } } }] : []),
    ];
  }
  const [rows, total] = await prisma.$transaction([
    prisma.order.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        orderNo: true,
        status: true,
        channel: true,
        shipName: true,
        shipPhone: true,
        shipCity: true,
        total: true,
        createdAt: true,
        paidAt: true,
        posSale: { select: { cashierName: true, assistedByName: true } },
        _count: { select: { items: true } },
      },
    }),
    prisma.order.count({ where }),
  ]);
  // Online orders have no POS sale, so both names are null and the list shows a dash.
  const items = rows.map(({ _count, posSale, ...o }) => ({
    ...o,
    itemCount: _count.items,
    cashierName: posSale?.cashierName ?? null,
    assistedByName: posSale?.assistedByName ?? null,
  }));
  return { items, total, page, pageSize };
}

const detailInclude = {
  customer: { select: { id: true, name: true, phone: true, email: true } },
  items: {
    orderBy: { id: "asc" },
    // Shop pick status (POS Stock page); stock was already taken at checkout.
    include: {
      picks: {
        select: { locationId: true, pickedAt: true, handedOverAt: true, pickedBy: { select: { name: true } }, handedOverBy: { select: { name: true } } },
      },
    },
  },
  payments: {
    orderBy: { createdAt: "desc" },
    select: { id: true, provider: true, providerOrderId: true, providerPaymentId: true, status: true, amount: true, createdAt: true },
  },
  events: { orderBy: { createdAt: "asc" } },
  shipment: true,
  invoice: true,
  refundTasks: {
    orderBy: { id: "asc" },
    select: { id: true, amount: true, reason: true, status: true, method: true, reference: true, doneAt: true, createdAt: true },
  },
  messageLogs: { orderBy: { sentAt: "desc" }, include: { user: { select: { name: true } } } },
  posSale: { select: { cashierName: true, assistedByName: true } },
} satisfies Prisma.OrderInclude;

export async function getOrder(orderNo: string) {
  const order = await prisma.order.findUnique({ where: { orderNo }, include: detailInclude });
  // POS bills are not shown in the website admin (see listOrders).
  if (!order || order.channel !== "ONLINE") throw new HttpError(404, "Order not found");
  const { messageLogs, posSale, ...rest } = order;
  return {
    ...rest,
    cashierName: posSale?.cashierName ?? null,
    assistedByName: posSale?.assistedByName ?? null,
    nextStatuses: NEXT_STATUSES[order.status] ?? [],
    messageLogs: messageLogs.map(({ user, ...log }) => ({ ...log, userName: user?.name ?? null })),
  };
}

/** `onlineOnly`: the store pack screen may only move website orders. */
export async function changeStatus(orderNo: string, change: StatusChange, userId: number, opts: { onlineOnly?: boolean } = {}) {
  const refund = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { orderNo },
      select: { id: true, status: true, channel: true, items: { select: { variantId: true, qty: true } } },
    });
    if (!order || (opts.onlineOnly && order.channel !== "ONLINE")) throw new HttpError(404, "Order not found");
    if (!NEXT_STATUSES[order.status]?.includes(change.status)) {
      throw new HttpError(409, `An order that is ${order.status} cannot be marked ${change.status}`);
    }
    // Conditional on the status read above, so two staff clicking at once cannot both apply the change.
    const { count } = await tx.order.updateMany({
      where: { id: order.id, status: order.status },
      data: { status: change.status, ...(change.status === "CANCELLED" && { cancelledReason: change.reason }) },
    });
    if (count === 0) throw new HttpError(409, "This order was just updated by someone else. Reload and try again.");
    await tx.orderStatusEvent.create({ data: { orderId: order.id, status: change.status } });

    if (change.status === "SHIPPED") {
      await tx.orderShipment.create({
        data: { orderId: order.id, courier: change.courier, trackingNo: change.trackingNo, trackingUrl: change.trackingUrl },
      });
    }
    if (change.status === "CANCELLED") {
      for (const item of order.items) {
        // Lines whose variant was deleted have nothing left to restock.
        if (item.variantId === null) continue;
        // Back to the locations the order was picked from.
        await returnOnlineStock(tx, {
          variantId: item.variantId,
          qty: item.qty,
          orderId: order.id,
          reason: "ORDER_CANCEL",
          refType: "ORDER",
          userId,
        });
      }
      await reverseOrderCredits(tx, order.id);
      // A paid website order: the owner refunds by hand (Cashfree dashboard); this only records the task.
      const amount = await refundableAmount(tx, order.id);
      return createRefundTask(tx, {
        orderId: order.id,
        amount,
        reason: `Order cancelled: ${change.reason}`,
        source: "ORDER_CANCELLED",
        dedupeKey: `cancel-${order.id}`,
        createdById: userId,
      });
    }
    return null;
  });
  notifyRefundTask(refund, userId);
  return getOrder(orderNo);
}

export async function updateNote(orderNo: string, note: string) {
  const { count } = await prisma.order.updateMany({ where: { orderNo }, data: { internalNote: note || null } });
  if (count === 0) throw new HttpError(404, "Order not found");
}

export const waUrlFor = (phone: string, text: string) =>
  `https://wa.me/91${phone.replace(/\D/g, "").slice(-10)}?text=${encodeURIComponent(text)}`;

export async function messageFor(orderNo: string, key: MessageTemplateKey) {
  const order = await prisma.order.findUnique({
    where: { orderNo },
    select: {
      orderNo: true,
      shipName: true,
      shipPhone: true,
      total: true,
      items: { orderBy: { id: "asc" }, select: { productName: true, variantLabel: true, qty: true } },
      shipment: true,
    },
  });
  if (!order) throw new HttpError(404, "Order not found");
  const [body, shop] = await Promise.all([templateBody(key), getShopSettings()]);
  const text = fillTemplate(body, {
    name: order.shipName,
    orderNo: order.orderNo,
    items: order.items.map((i) => `- ${i.productName} (${i.variantLabel}) x ${i.qty}`).join("\n"),
    total: rupees(order.total),
    courier: order.shipment?.courier ?? "",
    trackingNo: order.shipment?.trackingNo ?? "",
    trackingUrl: order.shipment?.trackingUrl ?? "",
    shopName: shop.shopName,
  });
  return { text, waUrl: waUrlFor(order.shipPhone, text) };
}

export async function logMessage(orderNo: string, key: MessageTemplateKey, userId: number) {
  const order = await prisma.order.findUnique({ where: { orderNo }, select: { id: true } });
  if (!order) throw new HttpError(404, "Order not found");
  const { user, ...log } = await prisma.messageLog.create({
    data: { orderId: order.id, templateKey: key, userId },
    include: { user: { select: { name: true } } },
  });
  return { ...log, userName: user?.name ?? null };
}

/** Returns the existing invoice, or creates one. `created` tells the route whether to answer 201. */
export async function ensureInvoice(orderNo: string) {
  const order = await prisma.order.findUnique({ where: { orderNo }, select: { id: true, status: true, invoice: true } });
  if (!order) throw new HttpError(404, "Order not found");
  if (order.invoice) return { invoice: order.invoice, created: false };
  if (!INVOICEABLE.includes(order.status)) throw new HttpError(409, "Only paid orders can be invoiced");
  try {
    const invoice = await prisma.$transaction(async (tx) => {
      const issuedAt = new Date();
      const year = istYear(issuedAt);
      const seq = await nextNumber(tx, `INVOICE-${year}`);
      return tx.invoice.create({
        data: { orderId: order.id, number: `BB-INV-${year}-${String(seq).padStart(6, "0")}`, issuedAt },
      });
    });
    return { invoice, created: true };
  } catch (err) {
    // A concurrent request won the unique orderId; this transaction rolled back, sequence increment included.
    if ((err as { code?: string }).code !== "P2002") throw err;
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { orderId: order.id } });
    return { invoice, created: false };
  }
}
