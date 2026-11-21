import type { Prisma, RefundMethod, RefundTaskStatus } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { creditsEarnedFor } from "../credits/calc.js";
import { reduceEarned, reverseOrderCredits } from "../credits/service.js";
import { createNotification, notifyInBackground } from "../security/notify.js";

type Db = Prisma.TransactionClient | typeof prisma;

export type RefundSource = "ORDER_CANCELLED" | "LATE_PAYMENT" | "RETURN";

export type NewRefundTask = {
  orderId: number;
  amount: number;
  reason: string;
  source: RefundSource;
  /** Same key twice creates one task, so a retried cancel or webhook is harmless. */
  dedupeKey?: string;
  createdById?: number | null;
};

type CreatedTask = { id: number; amount: number; reason: string; order: { orderNo: string } };

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/**
 * Records a refund the owner must pay by hand. Never calls a payment gateway. Returns null when the dedupe key already
 * exists. Call inside the transaction that caused it, then notifyRefundTask after it commits.
 */
export async function createRefundTask(db: Db, task: NewRefundTask): Promise<CreatedTask | null> {
  if (task.amount <= 0) return null;
  const { count } = await db.refundTask.createMany({
    data: [
      {
        orderId: task.orderId,
        amount: task.amount,
        reason: task.reason.slice(0, 500),
        source: task.source,
        dedupeKey: task.dedupeKey ?? null,
        createdById: task.createdById ?? null,
      },
    ],
    skipDuplicates: true,
  });
  if (count === 0) return null;
  return db.refundTask.findFirstOrThrow({
    where: task.dedupeKey ? { dedupeKey: task.dedupeKey } : { orderId: task.orderId },
    orderBy: { id: "desc" },
    select: { id: true, amount: true, reason: true, order: { select: { orderNo: true } } },
  });
}

/** OWNER/DEVELOPER notification (APPROVAL: something waiting on the owner). Never fails the caller. */
export function notifyRefundTask(task: CreatedTask | null, actorUserId?: number) {
  if (!task) return;
  notifyInBackground(() =>
    createNotification({
      category: "APPROVAL",
      kind: "refund-task",
      key: `refund-${task.id}`,
      summary: `Refund to do: ${rupees(task.amount)} for order ${task.order.orderNo}. ${task.reason}`,
      app: "admin",
      actorUserId: actorUserId ?? null,
      dedupeKey: `refund-task-${task.id}`,
      path: "/dashboard?category=orders",
    }),
  );
}

/** Paid amount of an online order that is not on a refund task yet. */
export async function refundableAmount(db: Db, orderId: number) {
  const [paid, tasks] = await Promise.all([
    db.payment.aggregate({ where: { orderId, status: "SUCCESS", provider: "CASHFREE" }, _sum: { amount: true } }),
    db.refundTask.aggregate({ where: { orderId }, _sum: { amount: true } }),
  ]);
  return Math.max(0, (paid._sum.amount ?? 0) - (tasks._sum.amount ?? 0));
}

/** Staff accepted a return or refund on an online order: a task for up to what is still refundable. */
export async function createManualRefund(input: { orderNo: string; amount: number; reason: string }, userId: number) {
  const task = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { orderNo: input.orderNo }, select: { id: true, channel: true } });
    if (!order || order.channel !== "ONLINE") throw new HttpError(404, "Online order not found");
    // Lock the order so two staff cannot both refund the same remaining amount.
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${order.id} FOR UPDATE`;
    const left = await refundableAmount(tx, order.id);
    if (left === 0) throw new HttpError(409, "Nothing left to refund on this order");
    if (input.amount > left) throw new HttpError(400, `At most ${rupees(left)} can still be refunded on this order`);
    const created = await createRefundTask(tx, { orderId: order.id, amount: input.amount, reason: input.reason, source: "RETURN", createdById: userId });
    // Earned credits fall to what is still paid; a full refund also gives back the credits the order used.
    if (left - input.amount === 0) await reverseOrderCredits(tx, order.id);
    else await reduceEarned(tx, order.id, creditsEarnedFor(left - input.amount));
    return created!;
  });
  notifyRefundTask(task, userId);
  return task;
}

const listSelect = {
  id: true,
  amount: true,
  reason: true,
  source: true,
  status: true,
  method: true,
  reference: true,
  note: true,
  doneAt: true,
  createdAt: true,
  order: {
    select: {
      orderNo: true,
      shipName: true,
      shipPhone: true,
      total: true,
      payments: { where: { status: "SUCCESS" }, select: { providerPaymentId: true } },
    },
  },
  createdBy: { select: { name: true } },
  doneBy: { select: { name: true } },
} satisfies Prisma.RefundTaskSelect;

export async function listRefundTasks({ status, page, pageSize }: { status: RefundTaskStatus; page: number; pageSize: number }) {
  const where = { status };
  const [rows, total] = await prisma.$transaction([
    prisma.refundTask.findMany({
      where,
      // To do: oldest first (work the queue). Done: newest first.
      orderBy: status === "TODO" ? [{ createdAt: "asc" }, { id: "asc" }] : [{ doneAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: listSelect,
    }),
    prisma.refundTask.count({ where }),
  ]);
  const items = rows.map(({ order, createdBy, doneBy, ...t }) => ({
    ...t,
    orderNo: order.orderNo,
    customerName: order.shipName,
    customerPhone: order.shipPhone,
    orderTotal: order.total,
    cashfreePaymentIds: order.payments.flatMap((p) => (p.providerPaymentId ? [p.providerPaymentId] : [])),
    createdByName: createdBy?.name ?? null,
    doneByName: doneBy?.name ?? null,
  }));
  return { items, total, page, pageSize };
}

export async function markRefundDone(id: number, input: { method: RefundMethod; reference?: string; note?: string }, userId: number) {
  const { count } = await prisma.refundTask.updateMany({
    where: { id, status: "TODO" },
    data: { status: "DONE", method: input.method, reference: input.reference ?? null, note: input.note ?? null, doneById: userId, doneAt: new Date() },
  });
  if (count === 0) {
    const exists = await prisma.refundTask.findUnique({ where: { id }, select: { id: true } });
    throw exists ? new HttpError(409, "This refund is already marked done") : new HttpError(404, "Refund not found");
  }
  return prisma.refundTask.findUniqueOrThrow({
    where: { id },
    select: { id: true, status: true, method: true, reference: true, note: true, doneAt: true, order: { select: { orderNo: true } } },
  });
}

export const countOpenRefunds = () => prisma.refundTask.count({ where: { status: "TODO" } });

export type CustomerRefundState = { status: "PROCESSING" | "REFUNDED"; amount: number; refundedAt: Date | null };

/** What the customer sees on their order: nothing, "Refund being processed" or "Refunded". */
export async function refundStateFor(orderId: number): Promise<CustomerRefundState | null> {
  const tasks = await prisma.refundTask.findMany({ where: { orderId }, select: { amount: true, status: true, doneAt: true } });
  if (tasks.length === 0) return null;
  const amount = tasks.reduce((sum, t) => sum + t.amount, 0);
  if (tasks.some((t) => t.status === "TODO")) return { status: "PROCESSING", amount, refundedAt: null };
  const refundedAt = tasks.reduce<Date | null>((latest, t) => (t.doneAt && (!latest || t.doneAt > latest) ? t.doneAt : latest), null);
  return { status: "REFUNDED", amount, refundedAt };
}
