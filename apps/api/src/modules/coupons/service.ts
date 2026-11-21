import { Prisma, type Coupon } from "../../generated/prisma/client.js";
import type { OrderStatus } from "../../generated/prisma/enums.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { countedOrderStatuses } from "../orders/pricing.js";
import type { CouponBody, CouponStatus } from "./schema.js";

type Actor = { id: number; ip: string | null };

const PAGE_SIZE = 25;
/** Orders whose discount was actually given: paid and on. Pending ones may still expire. */
const paidStatuses: OrderStatus[] = ["PAID", "PACKED", "SHIPPED", "DELIVERED"];

/** Disabled wins over dates; then not started yet; then past its end. */
export function couponStatus(c: Pick<Coupon, "active" | "startsAt" | "endsAt">, now = new Date()): CouponStatus {
  if (!c.active) return "disabled";
  if (c.startsAt && c.startsAt > now) return "scheduled";
  if (c.endsAt && c.endsAt <= now) return "expired";
  return "active";
}

function statusWhere(status: CouponStatus, now: Date): Prisma.CouponWhereInput {
  switch (status) {
    case "disabled":
      return { active: false };
    case "scheduled":
      return { active: true, startsAt: { gt: now } };
    case "expired":
      return { active: true, endsAt: { lte: now }, OR: [{ startsAt: null }, { startsAt: { lte: now } }] };
    case "active":
      return {
        active: true,
        AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }],
      };
  }
}

const toDto = (c: Coupon, now = new Date()) => ({
  id: c.id,
  code: c.code,
  type: c.type,
  value: c.value,
  minRequirement: c.minQuantity > 0 ? ("QUANTITY" as const) : c.minSubtotal > 0 ? ("SUBTOTAL" as const) : ("NONE" as const),
  minSubtotal: c.minSubtotal,
  minQuantity: c.minQuantity,
  maxDiscount: c.maxDiscount,
  firstOrderOnly: c.firstOrderOnly,
  usageLimit: c.usageLimit,
  perCustomerLimit: c.perCustomerLimit,
  usedCount: c.usedCount,
  startsAt: c.startsAt,
  endsAt: c.endsAt,
  active: c.active,
  note: c.note,
  createdAt: c.createdAt,
  status: couponStatus(c, now),
});

/** Cross-field rules with staff-readable messages; returns the row data with unused fields cleared. */
function toData(b: CouponBody) {
  if (b.type === "PERCENT" && (b.value < 1 || b.value > 100)) throw new HttpError(400, "A percentage must be between 1 and 100");
  if (b.type === "FLAT" && b.value < 100) throw new HttpError(400, "A fixed amount must be at least ₹1");
  if (b.minRequirement === "SUBTOTAL" && b.minSubtotal < 100) throw new HttpError(400, "Enter a minimum purchase amount of at least ₹1");
  if (b.minRequirement === "QUANTITY" && b.minQuantity < 1) throw new HttpError(400, "Enter a minimum quantity of at least 1 item");
  if (b.startsAt && b.endsAt && b.endsAt <= b.startsAt) throw new HttpError(400, "The end date must be after the start date");
  return {
    code: b.code,
    type: b.type,
    value: b.type === "FREE_SHIPPING" ? 0 : b.value,
    minSubtotal: b.minRequirement === "SUBTOTAL" ? b.minSubtotal : 0,
    minQuantity: b.minRequirement === "QUANTITY" ? b.minQuantity : 0,
    maxDiscount: b.type === "PERCENT" ? b.maxDiscount : null,
    firstOrderOnly: b.firstOrderOnly,
    usageLimit: b.usageLimit,
    perCustomerLimit: b.perCustomerLimit,
    startsAt: b.startsAt,
    endsAt: b.endsAt,
    active: b.active,
    note: b.note,
  };
}
type CouponData = ReturnType<typeof toData>;

const duplicate = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
const codeTaken = () => new HttpError(409, "A coupon with this code already exists");

export async function listCoupons(query: { q?: string; status?: CouponStatus; page: number }) {
  const now = new Date();
  const where: Prisma.CouponWhereInput = {
    AND: [
      query.q ? { OR: [{ code: { contains: query.q, mode: "insensitive" } }, { note: { contains: query.q, mode: "insensitive" } }] } : {},
      query.status ? statusWhere(query.status, now) : {},
    ],
  };
  const [total, rows] = await Promise.all([
    prisma.coupon.count({ where }),
    prisma.coupon.findMany({ where, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
  ]);
  return { coupons: rows.map((c) => toDto(c, now)), total, page: query.page, pageSize: PAGE_SIZE };
}

async function findOr404(id: number) {
  const coupon = await prisma.coupon.findUnique({ where: { id } });
  if (!coupon) throw new HttpError(404, "Coupon not found");
  return coupon;
}

export async function getCoupon(id: number) {
  const coupon = await findOr404(id);
  const [paid, held, recent] = await Promise.all([
    prisma.order.aggregate({ where: { couponId: id, status: { in: paidStatuses } }, _count: true, _sum: { discount: true, total: true } }),
    prisma.order.count({ where: { couponId: id, status: { in: countedOrderStatuses } } }),
    prisma.order.findMany({
      where: { couponId: id },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { orderNo: true, status: true, createdAt: true, shipName: true, discount: true, deliveryFee: true, total: true },
    }),
  ]);
  return {
    coupon: toDto(coupon),
    stats: {
      /** Orders holding a use now (paid or waiting for payment). */
      timesUsed: held,
      paidOrders: paid._count,
      totalDiscount: paid._sum.discount ?? 0,
      totalSales: paid._sum.total ?? 0,
    },
    recentOrders: recent,
  };
}

/** Names of the fields that differ, for the audit log (never values). */
const changedFields = (before: Coupon, after: CouponData) =>
  (Object.keys(after) as (keyof CouponData)[]).filter((k) => {
    const a = before[k];
    const b = after[k];
    return a instanceof Date || b instanceof Date ? a?.valueOf() !== b?.valueOf() : a !== b;
  });

export async function createCoupon(body: CouponBody, actor: Actor) {
  const data = toData(body);
  try {
    return toDto(
      await prisma.$transaction(async (tx) => {
        const coupon = await tx.coupon.create({ data });
        await tx.auditLog.create({
          data: { actorId: actor.id, action: "coupon.created", targetType: "Coupon", targetId: String(coupon.id), fields: [`code:${coupon.code}`], ip: actor.ip },
        });
        return coupon;
      }),
    );
  } catch (err) {
    if (duplicate(err)) throw codeTaken();
    throw err;
  }
}

export async function updateCoupon(id: number, body: CouponBody, actor: Actor) {
  const data = toData(body);
  try {
    return toDto(
      await prisma.$transaction(async (tx) => {
        const before = await tx.coupon.findUnique({ where: { id } });
        if (!before) throw new HttpError(404, "Coupon not found");
        const coupon = await tx.coupon.update({ where: { id }, data });
        const fields = changedFields(before, data);
        if (fields.length > 0) {
          await tx.auditLog.create({
            data: { actorId: actor.id, action: "coupon.updated", targetType: "Coupon", targetId: String(id), fields, ip: actor.ip },
          });
        }
        return coupon;
      }),
    );
  } catch (err) {
    if (duplicate(err)) throw codeTaken();
    throw err;
  }
}

/** Only a coupon no order ever used can go; a used one is disabled instead so its orders keep the link. */
export async function deleteCoupon(id: number, actor: Actor) {
  await prisma.$transaction(async (tx) => {
    const coupon = await tx.coupon.findUnique({ where: { id }, select: { id: true, code: true, usedCount: true, _count: { select: { orders: true } } } });
    if (!coupon) throw new HttpError(404, "Coupon not found");
    if (coupon.usedCount > 0 || coupon._count.orders > 0) {
      throw new HttpError(409, "This coupon has been used on orders, so it cannot be deleted. Disable it instead.");
    }
    await tx.coupon.delete({ where: { id } });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "coupon.deleted", targetType: "Coupon", targetId: String(id), fields: [`code:${coupon.code}`], ip: actor.ip },
    });
  });
}
