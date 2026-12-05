import { Prisma } from "../../generated/prisma/client.js";
import type { StaffRole } from "../../generated/prisma/enums.js";
import { prisma } from "../../lib/prisma.js";
import { CATEGORY_LABELS } from "../pos/cash.js";
import { categoriesFor, opsOrigin, opsUrlFor, sendPush, type NotificationCategory } from "./push.js";

const istFormat = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
export const istTime = (d: Date) => `${istFormat.format(d)} IST`;

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

const TITLES: Record<NotificationCategory, string> = {
  SECURITY: "Boon Baby security alert",
  SALE: "Boon Baby new sale",
  LOGIN: "Boon Baby staff sign-in",
  APPROVAL: "Boon Baby approval needed",
  DAY_CLOSE: "Boon Baby day close",
};

type NewNotification = {
  category: NotificationCategory;
  kind: string;
  /** Push tag: notifications with the same key replace each other on a device. */
  key: string;
  summary: string;
  app: string;
  ip?: string | null;
  loginId?: string | null;
  failures?: number;
  actorUserId?: number | null;
  /** Records the event at most once (a unique column), e.g. "order-paid-123". */
  dedupeKey?: string;
  /** Ops path the notification opens; defaults to the category's dashboard view. */
  path?: string;
  /** Push title; defaults to the category title. */
  title?: string;
  createdAt?: Date;
};

/**
 * Stores a notification and pushes it to the devices allowed to receive it (never to `actorUserId`). Returns false
 * when `dedupeKey` was already recorded, so a retried webhook neither stores nor pushes twice.
 */
export async function createNotification(n: NewNotification): Promise<boolean> {
  try {
    await prisma.securityAlert.create({
      data: {
        category: n.category,
        kind: n.kind,
        key: n.key,
        summary: n.summary.slice(0, 300),
        app: n.app,
        ip: n.ip ?? null,
        loginId: n.loginId ?? null,
        failures: n.failures ?? 0,
        actorUserId: n.actorUserId ?? null,
        dedupeKey: n.dedupeKey ?? null,
        ...(n.createdAt && { createdAt: n.createdAt }),
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return false;
    throw err;
  }
  const url = n.path ? `${opsOrigin()}${n.path}` : opsUrlFor(n.category);
  sendPush(n.category, { title: n.title ?? TITLES[n.category], body: n.summary, tag: n.key, url }, { excludeUserId: n.actorUserId }).catch((err) =>
    console.error("[notify] push failed", err instanceof Error ? err.message : err),
  );
  return true;
}

/** Runs a notifier without ever slowing or failing the request that triggered it. */
export function notifyInBackground(task: () => Promise<unknown>) {
  void Promise.resolve()
    .then(task)
    .catch((err) => console.error("[notify] notification not recorded", err instanceof Error ? err.message : err));
}

const ROLE_LABEL: Record<StaffRole, string> = { DEVELOPER: "Developer", OWNER: "Owner", STORE_STAFF: "Store staff", STAFF: "Staff", TEST: "Test login" };

export function notifyStaffLogin(user: { id: number; name: string; role: StaffRole }, app: string, ip: string | null, now = new Date()) {
  return createNotification({
    category: "LOGIN",
    kind: "login",
    key: `login-user-${user.id}`,
    summary: `${user.name} (${ROLE_LABEL[user.role]}) signed in to ${app}${ip ? ` from ${ip}` : ""} at ${istTime(now)}`,
    app,
    ip,
    actorUserId: user.id,
    createdAt: now,
  });
}

const METHOD_LABEL: Record<string, string> = { CASH: "cash", CARD: "card", UPI: "UPI" };

/** A completed POS bill. Reads the stored sale, so it reports exactly what was saved. No customer details. */
/** `editId`: the PosEdit row of a bill or cash entry edit; the edit is announced as its own notification. */
export async function notifyPosSale(orderNo: string, editId?: number) {
  const order = await prisma.order.findUnique({
    where: { orderNo },
    select: {
      id: true,
      total: true,
      posSale: { select: { cashierId: true, cashierName: true, location: { select: { name: true } } } },
      payments: { select: { method: true, status: true } },
    },
  });
  if (!order?.posSale) return false;
  const methods = [...new Set(order.payments.filter((p) => p.status === "SUCCESS" && p.method).map((p) => METHOD_LABEL[p.method!]))];
  const paidBy = methods.length ? `, ${methods.join(" + ")}` : "";
  return createNotification({
    category: "SALE",
    kind: "pos-sale",
    key: editId ? `sale-${orderNo}-edit-${editId}` : `sale-${orderNo}`,
    summary: `${editId ? "Edited: " : ""}${orderNo} at ${order.posSale.location.name}: ${rupees(order.total)}${paidBy}, by ${order.posSale.cashierName}`,
    app: "pos",
    actorUserId: order.posSale.cashierId,
    dedupeKey: editId ? `pos-sale-${order.id}-edit-${editId}` : `pos-sale-${order.id}`,
    path: "/dashboard?category=pos",
  });
}

/** Variance with its sign: "+₹50", "-₹20" or "₹0". */
const signedRupees = (paise: number) => (paise > 0 ? `+${rupees(paise)}` : paise < 0 ? `-${rupees(-paise)}` : rupees(0));

/**
 * A shop's day tally saved at the till (the day close). The first save says "Day closed"; later saves of the same day
 * say "Day close updated". Reads the stored row after the save has committed.
 */
export async function notifyPosDayClose(dayCloseId: number) {
  const c = await prisma.posDayClose.findUnique({
    where: { id: dayCloseId },
    select: {
      day: true, locationId: true, countedCash: true, expectedCash: true, variance: true, saleCount: true, netSales: true, saveCount: true,
      lastSavedById: true, lastSavedByName: true, location: { select: { name: true } },
    },
  });
  if (!c) return false;
  const staffCode = c.lastSavedById
    ? (await prisma.user.findUnique({ where: { id: c.lastSavedById }, select: { staffCode: true } }))?.staffCode
    : null;
  const by = `${c.lastSavedByName ?? "staff"}${staffCode ? ` (${staffCode})` : ""}`;
  const closed = c.countedCash === null ? "Not counted" : `Closed ${rupees(c.countedCash)}`;
  const variance = c.variance === null ? "Variance n/a" : `Variance ${signedRupees(c.variance)}`;
  const updated = c.saveCount > 1;
  return createNotification({
    category: "DAY_CLOSE",
    kind: "pos-day-close",
    key: `day-close-${dayCloseId}`,
    title: `${updated ? "Day close updated" : "Day closed"} · ${c.location.name}`,
    summary: `${c.day} · ${closed} · ${c.saleCount} bills ${rupees(c.netSales)} · ${variance} · by ${by}`,
    app: "pos",
    dedupeKey: `pos-day-close-${dayCloseId}-${c.saveCount}`,
    path: `/reports/day-close?shop=${c.locationId}&day=${c.day}`,
  });
}

/** A POS cash withdrawal (no approver is asked at the till, so the owners hear about each one). Reads the stored entry. */
export async function notifyPosWithdrawal(entryId: number, editId?: number) {
  const e = await prisma.posCashEntry.findUnique({
    where: { id: entryId },
    select: { type: true, category: true, amount: true, note: true, createdById: true, createdByName: true, createdAt: true, location: { select: { name: true } } },
  });
  if (!e || e.type !== "WITHDRAWAL") return false;
  const reason = `${CATEGORY_LABELS[e.category] ?? e.category}${e.note ? `: ${e.note}` : ""}`;
  return createNotification({
    category: "SALE",
    kind: "pos-withdrawal",
    key: editId ? `withdrawal-${entryId}-edit-${editId}` : `withdrawal-${entryId}`,
    summary: `${editId ? "Edited: " : ""}Cash withdrawal at ${e.location.name}: ${rupees(e.amount)} (${reason}), by ${e.createdByName} at ${istTime(e.createdAt)}`,
    app: "pos",
    actorUserId: e.createdById,
    dedupeKey: editId ? `pos-withdrawal-${entryId}-edit-${editId}` : `pos-withdrawal-${entryId}`,
    path: "/dashboard?category=pos",
  });
}

/**
 * Every POS return or exchange, with its amounts: items' price before discounts, the discount the cashier took back,
 * the return value, the new bill it went to and any cash paid back (items damaged when bought). Reads the stored return.
 */
export async function notifyPosReturn(returnNumber: string) {
  const r = await prisma.posReturn.findUnique({
    where: { number: returnNumber },
    select: {
      id: true,
      refundAmount: true,
      discountTakenBack: true,
      roundOff: true,
      exchangeAmount: true,
      reason: true,
      cashierId: true,
      cashierName: true,
      createdAt: true,
      order: { select: { orderNo: true } },
      exchangeOrderId: true,
      location: { select: { name: true } },
      items: { select: { qty: true, condition: true, orderItem: { select: { sku: true } } } },
    },
  });
  if (!r) return false;
  const exchangeOrder = r.exchangeOrderId
    ? await prisma.order.findUnique({ where: { id: r.exchangeOrderId }, select: { orderNo: true, total: true } })
    : null;
  const damaged = r.items.length > 0 && r.items.every((i) => i.condition === "DAMAGED");
  const items = r.items.map((i) => `${i.qty} x ${i.orderItem.sku}`).join(", ");
  const value = r.refundAmount + r.discountTakenBack - r.roundOff;
  const paidOut = r.refundAmount - r.exchangeAmount;
  const parts = [
    `${damaged ? "Damaged-item return" : "Return"} ${returnNumber} at ${r.location.name} on bill ${r.order.orderNo} (${items})`,
    `items ${rupees(value)}, discount taken back ${rupees(r.discountTakenBack)}, return value ${rupees(r.refundAmount)}`,
    exchangeOrder ? `exchanged for ${exchangeOrder.orderNo} (${rupees(exchangeOrder.total)})` : null,
    paidOut > 0 ? `cash refund ${rupees(paidOut)}` : null,
    r.reason ? `reason: ${r.reason}` : null,
    `by ${r.cashierName} at ${istTime(r.createdAt)}`,
  ].filter(Boolean);
  return createNotification({
    category: "SALE",
    kind: "pos-return",
    key: `return-${returnNumber}`,
    summary: parts.join("; "),
    app: "pos",
    actorUserId: r.cashierId,
    dedupeKey: `pos-return-${r.id}`,
    path: "/dashboard?category=pos",
  });
}

/** A website order that became PAID. Idempotent per order: Cashfree retries and the return-page sync both land here. */
export async function notifyOrderPaid(orderNo: string) {
  const order = await prisma.order.findUnique({ where: { orderNo }, select: { id: true, total: true, shipCity: true, status: true } });
  if (!order || order.status === "PENDING_PAYMENT") return false;
  return createNotification({
    category: "SALE",
    kind: "web-order",
    key: `sale-${orderNo}`,
    summary: `Website order ${orderNo} paid: ${rupees(order.total)}${order.shipCity ? `, ${order.shipCity}` : ""}`,
    app: "shop",
    dedupeKey: `order-paid-${order.id}`,
    path: "/dashboard?category=orders",
  });
}

type Viewer = { id: number; role: StaffRole };

/** What a viewer may see: their role's categories, minus their own sign-ins. */
function visibleTo(viewer: Viewer, category?: NotificationCategory): Prisma.SecurityAlertWhereInput {
  const allowed = categoriesFor(viewer.role);
  const categories = category ? allowed.filter((c) => c === category) : allowed;
  return { category: { in: categories }, OR: [{ actorUserId: null }, { actorUserId: { not: viewer.id } }] };
}

/** Unread notification counts for the nav badges, by category (only the viewer's role's categories). */
export async function countUnreadNotifications(viewer: Viewer) {
  const grouped = await prisma.securityAlert.groupBy({ by: ["category"], where: { ...visibleTo(viewer), reads: { none: { userId: viewer.id } } }, _count: { _all: true } });
  const byCategory: Partial<Record<string, number>> = {};
  for (const g of grouped) byCategory[g.category] = g._count._all;
  return { total: grouped.reduce((sum, g) => sum + g._count._all, 0), byCategory };
}

export async function listNotifications(viewer: Viewer, category?: NotificationCategory) {
  const where = visibleTo(viewer, category);
  const unreadWhere = { ...visibleTo(viewer), reads: { none: { userId: viewer.id } } };
  const [grouped, rows] = await Promise.all([
    prisma.securityAlert.groupBy({ by: ["category"], where: unreadWhere, _count: { _all: true } }),
    prisma.securityAlert.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        createdAt: true,
        category: true,
        kind: true,
        loginId: true,
        failures: true,
        ip: true,
        app: true,
        summary: true,
        reads: { where: { userId: viewer.id }, select: { readAt: true } },
      },
    }),
  ]);
  const unreadByCategory = Object.fromEntries(categoriesFor(viewer.role).map((c) => [c, 0])) as Record<string, number>;
  for (const g of grouped) unreadByCategory[g.category] = g._count._all;
  const unread = Object.values(unreadByCategory).reduce((a, b) => a + b, 0);
  const items = rows.map(({ reads, ...r }) => ({ ...r, readAt: reads[0]?.readAt ?? null }));
  return { unread, unreadByCategory, categories: categoriesFor(viewer.role), items, opsOrigin: opsOrigin() };
}

/** Marks one notification read for this viewer; false when it does not exist or is not theirs to see. */
export async function markNotificationRead(viewer: Viewer, alertId: number) {
  const found = await prisma.securityAlert.findFirst({ where: { id: alertId, ...visibleTo(viewer) }, select: { id: true } });
  if (!found) return false;
  await prisma.notificationRead.upsert({
    where: { alertId_userId: { alertId, userId: viewer.id } },
    update: {},
    create: { alertId, userId: viewer.id },
  });
  return true;
}

export async function markAllNotificationsRead(viewer: Viewer, category?: NotificationCategory) {
  const unread = await prisma.securityAlert.findMany({
    where: { ...visibleTo(viewer, category), reads: { none: { userId: viewer.id } } },
    select: { id: true },
  });
  if (unread.length) {
    await prisma.notificationRead.createMany({ data: unread.map((a) => ({ alertId: a.id, userId: viewer.id })), skipDuplicates: true });
  }
}
