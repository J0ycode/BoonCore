import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { creditExpiry, creditsEarnedFor, planRedeem } from "./calc.js";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

const spendable = (customerId: number, now: Date) =>
  ({ customerId, remaining: { gt: 0 }, expiresAt: { gt: now } }) satisfies Prisma.CreditLotWhereInput;
const fifo = [{ expiresAt: "asc" }, { id: "asc" }] satisfies Prisma.CreditLotOrderByWithRelationInput[];

/**
 * Credits a customer owes: earned credits a return or refund took back after they were spent, which no other lot
 * could cover. They are REVERSE entries with no lot (- owed, + paid off), never shown as a negative balance.
 */
export async function creditsOwed(db: Db, customerId: number) {
  const debt = await db.creditEntry.aggregate({ where: { customerId, type: "REVERSE", lotId: null }, _sum: { credits: true } });
  return Math.max(0, -(debt._sum.credits ?? 0));
}

/** Pays what the customer owes out of `lotId` first (new earnings, credits given back). Call with the lots locked. */
async function payOwed(tx: Tx, customerId: number, lotId: number, now: Date) {
  const owed = await creditsOwed(tx, customerId);
  if (owed === 0) return;
  const lot = await tx.creditLot.findUniqueOrThrow({ where: { id: lotId } });
  const pay = lot.expiresAt > now ? Math.min(owed, lot.remaining) : 0;
  if (pay === 0) return;
  await tx.creditLot.update({ where: { id: lotId }, data: { remaining: { decrement: pay } } });
  await tx.creditEntry.createMany({
    data: [
      { customerId, type: "REVERSE" as const, credits: -pay, orderId: null, lotId },
      { customerId, type: "REVERSE" as const, credits: pay, orderId: null, lotId: null },
    ],
  });
}

/** Balance (unexpired credits left) and the soonest expiring lot. Expired lots simply stop counting. */
export async function creditSummary(customerId: number, db: Db = prisma, now = new Date()) {
  const lots = await db.creditLot.findMany({
    where: spendable(customerId, now),
    orderBy: fifo,
    select: { remaining: true, expiresAt: true },
  });
  const balance = lots.reduce((sum, l) => sum + l.remaining, 0);
  return { balance, nextExpiry: lots[0] ? { credits: lots[0].remaining, at: lots[0].expiresAt } : null };
}

/**
 * Locks the customer's lots for the rest of `tx` and returns the spendable balance. Two bills redeeming at once
 * queue here, so the second sees what the first left.
 */
export async function lockedBalance(tx: Tx, customerId: number, now = new Date()) {
  await tx.$queryRaw`SELECT "id" FROM "CreditLot" WHERE "customerId" = ${customerId} ORDER BY "id" FOR UPDATE`;
  return (await creditSummary(customerId, tx, now)).balance;
}

/** Spends `credits` soonest-expiring first for `orderId`. Throws 409 when the balance no longer covers them. */
export async function redeemCredits(tx: Tx, input: { customerId: number; orderId: number; credits: number }, now = new Date()) {
  if (input.credits <= 0) return;
  await lockedBalance(tx, input.customerId, now);
  const lots = await tx.creditLot.findMany({ where: spendable(input.customerId, now), orderBy: fifo });
  const plan = planRedeem(lots, input.credits);
  if (!plan) throw new HttpError(409, "Not enough Boon Credits. Check the balance and try again.");
  for (const { lotId, take } of plan) {
    await tx.creditLot.update({ where: { id: lotId }, data: { remaining: { decrement: take } } });
  }
  await tx.creditEntry.createMany({
    data: plan.map(({ lotId, take }) => ({ customerId: input.customerId, type: "REDEEM" as const, credits: -take, orderId: input.orderId, lotId })),
  });
}

/** Records the credits a paid order earns on its total (once; a second call does nothing). Returns the credits. */
export async function earnCredits(tx: Tx, orderId: number, now = new Date()) {
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { customerId: true, total: true, creditLot: { select: { id: true } } },
  });
  if (order.creditLot) return 0;
  const credits = creditsEarnedFor(order.total);
  if (credits === 0) return 0;
  await lockedBalance(tx, order.customerId, now);
  const lot = await tx.creditLot.create({
    data: { customerId: order.customerId, orderId, earned: credits, remaining: credits, earnedAt: now, expiresAt: creditExpiry(now) },
  });
  await tx.creditEntry.create({ data: { customerId: order.customerId, type: "EARN", credits, orderId, lotId: lot.id } });
  await payOwed(tx, order.customerId, lot.id, now);
  await tx.order.update({ where: { id: orderId }, data: { creditsEarned: credits } });
  return credits;
}

/**
 * Lowers what an order earned to `target` (returns, refunds, cancellation). Never raises it again. What is left on the
 * order's own lot goes first; credits already spent from it are taken from the customer's other unexpired lots,
 * soonest-expiring first, and anything still short is owed and paid off first from later credits.
 */
export async function reduceEarned(tx: Tx, orderId: number, target: number, now = new Date()) {
  const found = await tx.creditLot.findUnique({ where: { orderId }, select: { id: true, customerId: true } });
  if (!found) return;
  await lockedBalance(tx, found.customerId, now);
  const lot = await tx.creditLot.findUniqueOrThrow({ where: { id: found.id } });
  const net = lot.earned - lot.reversed;
  const delta = net - Math.max(0, target);
  if (delta <= 0) return;
  // An expired lot no longer counts, so nothing real is taken from it; only credits spent from it are clawed back.
  const take = lot.expiresAt > now ? Math.min(delta, lot.remaining) : 0;
  let short = Math.max(0, delta - lot.remaining);
  await tx.creditLot.update({ where: { id: lot.id }, data: { reversed: { increment: delta }, remaining: { decrement: take } } });
  if (take > 0) await tx.creditEntry.create({ data: { customerId: lot.customerId, type: "REVERSE", credits: -take, orderId, lotId: lot.id } });
  if (short > 0) {
    const others = await tx.creditLot.findMany({ where: { ...spendable(lot.customerId, now), id: { not: lot.id } }, orderBy: fifo });
    for (const other of others) {
      if (short === 0) break;
      const claw = Math.min(short, other.remaining);
      await tx.creditLot.update({ where: { id: other.id }, data: { remaining: { decrement: claw } } });
      await tx.creditEntry.create({ data: { customerId: lot.customerId, type: "REVERSE", credits: -claw, orderId, lotId: other.id } });
      short -= claw;
    }
    if (short > 0) await tx.creditEntry.create({ data: { customerId: lot.customerId, type: "REVERSE", credits: -short, orderId, lotId: null } });
  }
  await tx.order.update({ where: { id: orderId }, data: { creditsEarned: net - delta } });
}

/**
 * Sets what an edited POS bill earns to `target`, up or down, on its own lot. A bill moved to another customer first
 * loses what it earned for the old one; the lot then moves to the new customer. Returns the credits now earned.
 */
export async function resetEarned(tx: Tx, orderId: number, target: number, now = new Date()) {
  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { customerId: true, creditLot: { select: { id: true, customerId: true } } } });
  const lot = order.creditLot;
  if (!lot) return target > 0 ? earnCredits(tx, orderId, now) : 0;
  if (lot.customerId !== order.customerId) {
    await reduceEarned(tx, orderId, 0, now);
    if (target === 0) return 0;
    await lockedBalance(tx, order.customerId, now);
    await tx.creditLot.update({ where: { id: lot.id }, data: { customerId: order.customerId } });
  }
  await lockedBalance(tx, order.customerId, now);
  const fresh = await tx.creditLot.findUniqueOrThrow({ where: { id: lot.id } });
  const net = fresh.earned - fresh.reversed;
  if (target < net) {
    await reduceEarned(tx, orderId, target, now);
  } else if (target > net) {
    const add = target - net;
    await tx.creditLot.update({
      where: { id: lot.id },
      data: { earned: { increment: add }, remaining: { increment: fresh.expiresAt > now ? add : 0 } },
    });
    await tx.creditEntry.create({ data: { customerId: order.customerId, type: "EARN", credits: add, orderId, lotId: lot.id } });
    await payOwed(tx, order.customerId, lot.id, now);
  }
  await tx.order.update({ where: { id: orderId }, data: { creditsEarned: target } });
  return target;
}

/** Gives back what an order redeemed, to the lots it came from. Idempotent: a second call finds nothing still owed. */
export async function restoreRedeemed(tx: Tx, orderId: number) {
  const moves = await tx.creditEntry.findMany({
    // Spends and earlier give-backs only: credits this order clawed back from other lots are not given back here.
    where: { orderId, lot: { orderId: { not: orderId } }, OR: [{ type: "REDEEM" }, { type: "REVERSE", credits: { gt: 0 } }] },
    select: { customerId: true, lotId: true, credits: true },
  });
  const owed = new Map<number, { customerId: number; credits: number }>();
  for (const m of moves) {
    if (m.lotId === null) continue;
    const row = owed.get(m.lotId) ?? { customerId: m.customerId, credits: 0 };
    row.credits -= m.credits;
    owed.set(m.lotId, row);
  }
  for (const [lotId, { customerId, credits }] of owed) {
    if (credits <= 0) continue;
    await tx.$queryRaw`SELECT "id" FROM "CreditLot" WHERE "id" = ${lotId} FOR UPDATE`;
    const lot = await tx.creditLot.findUniqueOrThrow({ where: { id: lotId } });
    // Spends of this lot by other bills still outstanding once these come back. A lot may hold no more than it
    // earned, less what its own order took back from it and those spends. Credits its order took back while they
    // were spent were clawed from other lots or owed instead, so they do come back here.
    const [others, own] = await Promise.all([
      tx.creditEntry.aggregate({ where: { lotId, OR: [{ orderId: null }, { orderId: { not: lot.orderId } }] }, _sum: { credits: true } }),
      tx.creditEntry.aggregate({ where: { lotId, orderId: lot.orderId, type: "REVERSE" }, _sum: { credits: true } }),
    ]);
    const spentAfter = -(others._sum.credits ?? 0) - credits;
    const ownTaken = -(own._sum.credits ?? 0);
    const remaining = Math.max(lot.remaining, Math.min(lot.remaining + credits, lot.earned - ownTaken - spentAfter));
    await tx.creditLot.update({ where: { id: lotId }, data: { remaining } });
    await tx.creditEntry.create({ data: { customerId, type: "REVERSE", credits, orderId, lotId } });
    const kept = credits - (remaining - lot.remaining);
    // The part that cannot come back is booked against the lot's own order, as the take-back it could not make before.
    if (kept > 0) await tx.creditEntry.create({ data: { customerId, type: "REVERSE", credits: -kept, orderId: lot.orderId, lotId } });
    await payOwed(tx, customerId, lotId, new Date());
  }
}

/** A cancelled or fully refunded order: redeemed credits come back and the credits it earned go. */
export async function reverseOrderCredits(tx: Tx, orderId: number, now = new Date()) {
  await restoreRedeemed(tx, orderId);
  await reduceEarned(tx, orderId, 0, now);
}

/**
 * Admin: balance, lots and the latest ledger entries. `visibleOrders` is the viewer's order scope (scopedOrders): an
 * entry shows its order number and lot only for an order inside it, and lots of other orders are left out. Every
 * credit still counts, so the balance is the customer's whole balance. Null shows everything.
 */
export async function creditLedger(customerId: number, visibleOrders: Prisma.OrderWhereInput | null = null, now = new Date()) {
  const [summary, lots, entries] = await Promise.all([
    creditSummary(customerId, prisma, now),
    prisma.creditLot.findMany({
      where: { customerId },
      orderBy: [{ earnedAt: "desc" }, { id: "desc" }],
      take: 50,
      select: {
        id: true,
        orderId: true,
        earned: true,
        reversed: true,
        remaining: true,
        earnedAt: true,
        expiresAt: true,
        order: { select: { orderNo: true, channel: true } },
      },
    }),
    prisma.creditEntry.findMany({
      where: { customerId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
      select: { id: true, type: true, credits: true, createdAt: true, lotId: true, orderId: true, order: { select: { orderNo: true, channel: true } } },
    }),
  ]);
  const orderIds = [...new Set([...lots.map((l) => l.orderId), ...entries.flatMap((e) => (e.orderId === null ? [] : [e.orderId]))])];
  const visible = visibleOrders
    ? new Set((await prisma.order.findMany({ where: { AND: [visibleOrders, { id: { in: orderIds } }] }, select: { id: true } })).map((o) => o.id))
    : new Set(orderIds);
  return {
    ...summary,
    lots: lots
      .filter((l) => visible.has(l.orderId))
      .map(({ order, orderId: _orderId, ...l }) => ({ ...l, orderNo: order.orderNo, channel: order.channel, expired: l.expiresAt <= now })),
    entries: entries.map(({ order, orderId, lotId, ...e }) => {
      const shown = orderId !== null && visible.has(orderId);
      return { ...e, lotId: shown ? lotId : null, orderNo: shown ? (order?.orderNo ?? null) : null, channel: order?.channel ?? null };
    }),
  };
}
