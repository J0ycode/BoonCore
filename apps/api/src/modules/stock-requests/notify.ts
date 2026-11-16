import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";

/**
 * Shop stock notifications, stored in the same SecurityAlert/NotificationRead tables as the ops notifications but in
 * their own categories, so the ops bell (SALE/LOGIN/SECURITY, security/notify.ts) never lists them:
 * - SHOP_STOCK: for the POS of one shop (locationId). Shown to staff allowed at that shop (checked by the route).
 * - STORE_STOCK: for the store app (STORE_STAFF, OWNER, DEVELOPER); locationId is the shop the event is about.
 * In-app only (no Web Push). Each event is recorded once through dedupeKey.
 */
export const SHOP_STOCK = "SHOP_STOCK";
export const STORE_STOCK = "STORE_STOCK";
export type StockCategory = typeof SHOP_STOCK | typeof STORE_STOCK;

type NewStockNotification = {
  category: StockCategory;
  kind: string;
  locationId: number;
  summary: string;
  link: string;
  dedupeKey: string;
  actorUserId?: number | null;
};

export async function createStockNotification(n: NewStockNotification): Promise<boolean> {
  try {
    await prisma.securityAlert.create({
      data: {
        category: n.category,
        kind: n.kind,
        key: n.dedupeKey,
        dedupeKey: n.dedupeKey,
        summary: n.summary.slice(0, 300),
        app: n.category === SHOP_STOCK ? "pos" : "store",
        locationId: n.locationId,
        link: n.link,
        actorUserId: n.actorUserId ?? null,
      },
    });
    return true;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return false;
    throw err;
  }
}

const pcs = (n: number) => `${n} ${n === 1 ? "pc" : "pcs"}`;

export type Scope = { category: typeof SHOP_STOCK; locationId: number } | { category: typeof STORE_STOCK };

function visible(viewerId: number, scope: Scope): Prisma.SecurityAlertWhereInput {
  return {
    category: scope.category,
    ...(scope.category === SHOP_STOCK && { locationId: scope.locationId }),
    OR: [{ actorUserId: null }, { actorUserId: { not: viewerId } }],
  };
}

/** Unread stock notifications for one viewer and scope; a single indexed count for the nav badges. */
export function countUnreadStockNotifications(viewerId: number, scope: Scope) {
  return prisma.securityAlert.count({ where: { ...visible(viewerId, scope), reads: { none: { userId: viewerId } } } });
}

export async function listStockNotifications(viewerId: number, scope: Scope) {
  const where = visible(viewerId, scope);
  const [unread, rows] = await Promise.all([
    prisma.securityAlert.count({ where: { ...where, reads: { none: { userId: viewerId } } } }),
    prisma.securityAlert.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
      select: {
        id: true,
        createdAt: true,
        kind: true,
        summary: true,
        link: true,
        locationId: true,
        reads: { where: { userId: viewerId }, select: { readAt: true } },
      },
    }),
  ]);
  return { unread, items: rows.map(({ reads, ...r }) => ({ ...r, readAt: reads[0]?.readAt ?? null })) };
}

export async function markStockNotificationRead(viewerId: number, scope: Scope, id: number) {
  const found = await prisma.securityAlert.findFirst({ where: { id, ...visible(viewerId, scope) }, select: { id: true } });
  if (!found) return false;
  await prisma.notificationRead.upsert({
    where: { alertId_userId: { alertId: id, userId: viewerId } },
    update: {},
    create: { alertId: id, userId: viewerId },
  });
  return true;
}

export async function markAllStockNotificationsRead(viewerId: number, scope: Scope) {
  const unread = await prisma.securityAlert.findMany({
    where: { ...visible(viewerId, scope), reads: { none: { userId: viewerId } } },
    select: { id: true },
  });
  if (unread.length) {
    await prisma.notificationRead.createMany({ data: unread.map((a) => ({ alertId: a.id, userId: viewerId })), skipDuplicates: true });
  }
}

// ---------------------------------------------------------------- Events (run after the change committed)

/** A transfer to a shop was sent: the shop sees it as incoming stock. */
export async function notifyTransferSent(transferId: number, actorUserId?: number) {
  const t = await prisma.stockTransfer.findUnique({
    where: { id: transferId },
    select: {
      number: true,
      status: true,
      toLocationId: true,
      toLocation: { select: { type: true } },
      fromLocation: { select: { name: true } },
      request: { select: { number: true } },
      items: { select: { qty: true } },
    },
  });
  if (!t || t.toLocation.type !== "STORE" || t.status === "DRAFT") return false;
  const total = t.items.reduce((s, i) => s + i.qty, 0);
  return createStockNotification({
    category: SHOP_STOCK,
    kind: "transfer-incoming",
    locationId: t.toLocationId,
    summary: `Incoming ${t.number} from ${t.fromLocation.name}: ${pcs(total)} in ${t.items.length} line${t.items.length === 1 ? "" : "s"}${t.request ? ` (for ${t.request.number})` : ""}. Confirm on arrival.`,
    link: "/stock?tab=incoming",
    dedupeKey: `transfer-sent-${transferId}`,
    actorUserId,
  });
}

/** A shop confirmed a transfer: the store sees what arrived and any shortage. */
export async function notifyTransferReceived(transferId: number, actorUserId?: number) {
  const t = await prisma.stockTransfer.findUnique({
    where: { id: transferId },
    select: {
      number: true,
      toLocationId: true,
      receiveNote: true,
      toLocation: { select: { name: true, type: true } },
      items: { select: { qty: true, receivedQty: true } },
    },
  });
  if (!t || t.toLocation.type !== "STORE") return false;
  const sent = t.items.reduce((s, i) => s + i.qty, 0);
  const got = t.items.reduce((s, i) => s + (i.receivedQty ?? i.qty), 0);
  const short = sent - got;
  return createStockNotification({
    category: STORE_STOCK,
    kind: short > 0 ? "transfer-short" : "transfer-received",
    locationId: t.toLocationId,
    summary:
      short > 0
        ? `${t.toLocation.name} received ${t.number}: ${got} of ${pcs(sent)}, ${short} short${t.receiveNote ? `. Note: ${t.receiveNote}` : ""}`
        : `${t.toLocation.name} received ${t.number}: all ${pcs(sent)}`,
    link: `/transfers/${transferId}`,
    dedupeKey: `transfer-received-${transferId}`,
    actorUserId,
  });
}

type PickEntry = { locationId: number; qty: number };
export const parsePickFrom = (value: unknown): PickEntry[] =>
  Array.isArray(value)
    ? value.flatMap((p) =>
        p && typeof p === "object" && Number.isInteger((p as PickEntry).locationId) && Number.isInteger((p as PickEntry).qty)
          ? [{ locationId: (p as PickEntry).locationId, qty: (p as PickEntry).qty }]
          : [],
      )
    : [];

/** A paid website order takes stock from shops: each shop gets one notification with what to pick. */
export async function notifyOrderPicks(orderNo: string) {
  const order = await prisma.order.findUnique({
    where: { orderNo },
    select: { id: true, status: true, channel: true, items: { select: { pickFrom: true } } },
  });
  if (!order || order.channel !== "ONLINE" || order.status === "PENDING_PAYMENT" || order.status === "CANCELLED" || order.status === "EXPIRED") return 0;
  const byShop = new Map<number, { qty: number; lines: number }>();
  for (const item of order.items) {
    for (const p of parsePickFrom(item.pickFrom)) {
      const cur = byShop.get(p.locationId) ?? { qty: 0, lines: 0 };
      byShop.set(p.locationId, { qty: cur.qty + p.qty, lines: cur.lines + 1 });
    }
  }
  if (byShop.size === 0) return 0;
  const shops = await prisma.location.findMany({ where: { id: { in: [...byShop.keys()] }, type: "STORE" }, select: { id: true } });
  let created = 0;
  for (const shop of shops) {
    const { qty, lines } = byShop.get(shop.id)!;
    const ok = await createStockNotification({
      category: SHOP_STOCK,
      kind: "web-pick",
      locationId: shop.id,
      summary: `Website order ${orderNo}: pick ${pcs(qty)} (${lines} line${lines === 1 ? "" : "s"}) from this shop`,
      link: "/stock?tab=picks",
      dedupeKey: `web-pick-${order.id}-${shop.id}`,
    });
    if (ok) created += 1;
  }
  return created;
}

/** New request: a shop request goes to the store, a return request to the shop that must send. */
export async function notifyRequestCreated(requestId: number, actorUserId?: number) {
  const r = await prisma.stockRequest.findUnique({
    where: { id: requestId },
    select: {
      number: true,
      type: true,
      fromLocationId: true,
      toLocationId: true,
      fromLocation: { select: { name: true } },
      toLocation: { select: { name: true } },
      lines: { select: { qty: true } },
    },
  });
  if (!r) return false;
  const total = r.lines.reduce((s, l) => s + l.qty, 0);
  const lines = `${pcs(total)} in ${r.lines.length} line${r.lines.length === 1 ? "" : "s"}`;
  return r.type === "SHOP_REQUEST"
    ? createStockNotification({
        category: STORE_STOCK,
        kind: "shop-request",
        locationId: r.toLocationId,
        summary: `${r.toLocation.name} requests ${lines} (${r.number})`,
        link: "/notifications",
        dedupeKey: `request-new-${requestId}`,
        actorUserId,
      })
    : createStockNotification({
        category: SHOP_STOCK,
        kind: "return-request",
        locationId: r.fromLocationId,
        summary: `Store asks this shop to send ${lines} to ${r.toLocation.name} (${r.number})`,
        link: "/stock?tab=send",
        dedupeKey: `request-new-${requestId}`,
        actorUserId,
      });
}

/** Outcome of a request: the shop hears about its request, the store about its return request. */
export async function notifyRequestDecided(requestId: number, actorUserId?: number) {
  const r = await prisma.stockRequest.findUnique({
    where: { id: requestId },
    select: {
      number: true,
      type: true,
      status: true,
      decisionNote: true,
      fromLocationId: true,
      toLocationId: true,
      fromLocation: { select: { name: true } },
      toLocation: { select: { name: true } },
      lines: { select: { qty: true, sentQty: true } },
    },
  });
  if (!r || r.status === "OPEN" || r.status === "FULFILLED") return false;
  const asked = r.lines.reduce((s, l) => s + l.qty, 0);
  const sent = r.lines.reduce((s, l) => s + l.sentQty, 0);
  const outcome =
    r.status === "DECLINED"
      ? `declined${r.decisionNote ? `: ${r.decisionNote}` : ""}`
      : r.status === "CANCELLED"
        ? "cancelled"
        : r.status === "PARTIAL"
          ? `partly sent, ${sent} of ${pcs(asked)}`
          : `sent, all ${pcs(asked)}`;
  return r.type === "SHOP_REQUEST"
    ? createStockNotification({
        category: SHOP_STOCK,
        kind: "request-outcome",
        locationId: r.toLocationId,
        summary: `Your request ${r.number} was ${outcome}`,
        link: "/stock?tab=requests",
        dedupeKey: `request-${requestId}-${r.status}`,
        actorUserId,
      })
    : createStockNotification({
        category: STORE_STOCK,
        kind: "return-outcome",
        locationId: r.fromLocationId,
        summary: `${r.fromLocation.name}: return request ${r.number} to ${r.toLocation.name} ${outcome}`,
        link: "/notifications",
        dedupeKey: `request-${requestId}-${r.status}`,
        actorUserId,
      });
}
