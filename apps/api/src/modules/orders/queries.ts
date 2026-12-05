import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { maskAddress } from "../auth/phoneLogin.js";
import { refundStateFor } from "../refunds/service.js";

const timeline = (events: { status: string; createdAt: Date }[]) => events.map((e) => ({ status: e.status, at: e.createdAt }));
const eventsSelect = { select: { status: true, createdAt: true }, orderBy: { id: "asc" } } as const;
const shipmentSelect = { select: { courier: true, trackingNo: true, trackingUrl: true, shippedAt: true } } as const;

/** `session`: a phone + name sign-in sees only number, date, status and total, except for orders it placed itself. */
export async function listMyOrders(customerId: number, page: number, limit: number, session?: string) {
  const where = { customerId };
  const [total, rows] = await prisma.$transaction([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      select: {
        orderNo: true,
        status: true,
        total: true,
        createdAt: true,
        loginSessionId: true,
        items: { select: { productName: true, qty: true }, orderBy: { id: "asc" } },
      },
    }),
  ]);
  return {
    items: rows.map(({ items, loginSessionId, ...o }) =>
      session && loginSessionId !== session
        ? { ...o, itemCount: null, firstItemName: null, detailsHidden: true }
        : { ...o, itemCount: items.reduce((n, i) => n + i.qty, 0), firstItemName: items[0]?.productName ?? null },
    ),
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function getMyOrder(customerId: number, orderNo: string, session?: string) {
  const order = await prisma.order.findFirst({
    where: { orderNo, customerId },
    select: {
      id: true,
      orderNo: true,
      channel: true,
      status: true,
      subtotal: true,
      discount: true,
      deliveryFee: true,
      total: true,
      couponCode: true,
      giftWrap: true,
      giftWrapFee: true,
      giftNote: true,
      creditsRedeemed: true,
      creditDiscount: true,
      creditsEarned: true,
      reservedUntil: true,
      paidAt: true,
      createdAt: true,
      loginSessionId: true,
      shipName: true,
      shipPhone: true,
      shipLine1: true,
      shipLine2: true,
      shipLandmark: true,
      shipCity: true,
      shipState: true,
      shipPincode: true,
      items: {
        orderBy: { id: "asc" },
        select: {
          variantId: true,
          productName: true,
          variantLabel: true,
          sku: true,
          price: true,
          mrp: true,
          qty: true,
          variant: { select: { product: { select: { slug: true, images: { select: { url: true, variants: true }, orderBy: { sortOrder: "asc" }, take: 1 } } } } },
        },
      },
      events: eventsSelect,
      shipment: shipmentSelect,
    },
  });
  if (!order) throw new HttpError(404, "Order not found");
  if (session && order.loginSessionId !== session) {
    throw new HttpError(403, "Order details are hidden for this sign-in. Your order list shows its status and total.");
  }
  const { id, loginSessionId: _sid, shipName, shipPhone, shipLine1, shipLine2, shipLandmark, shipCity, shipState, shipPincode, items, events, ...rest } =
    order;
  return {
    ...rest,
    // Pay now: a pending order whose stock hold (and Cashfree order) has not run out yet.
    canPay: order.status === "PENDING_PAYMENT" && !!order.reservedUntil && order.reservedUntil.getTime() > Date.now(),
    refund: await refundStateFor(id),
    shippingAddress: (session ? maskAddress : <T>(a: T) => a)({
      name: shipName,
      phone: shipPhone,
      line1: shipLine1,
      line2: shipLine2,
      landmark: shipLandmark,
      city: shipCity,
      state: shipState,
      pincode: shipPincode,
    }),
    items: items.map(({ variant, ...i }) => ({
      ...i,
      lineTotal: i.price * i.qty,
      slug: variant?.product.slug ?? null,
      image: variant?.product.images[0]?.url ?? null,
      imageVariants: variant?.product.images[0]?.variants ?? null,
    })),
    timeline: timeline(events),
  };
}

export async function getMyOrderStatus(customerId: number, orderNo: string) {
  const order = await prisma.order.findFirst({ where: { orderNo, customerId }, select: { orderNo: true, status: true, total: true } });
  if (!order) throw new HttpError(404, "Order not found");
  return order;
}

/** Public tracking: the phone must match the account or the shipping phone. Only status and first name are revealed. */
export async function trackOrder(orderNo: string, phone: string) {
  const order = await prisma.order.findFirst({
    where: { orderNo, OR: [{ shipPhone: phone }, { customer: { phone } }] },
    select: { id: true, orderNo: true, status: true, createdAt: true, shipName: true, events: eventsSelect, shipment: shipmentSelect },
  });
  if (!order) throw new HttpError(404, "No order found with that number and phone");
  return {
    orderNo: order.orderNo,
    status: order.status,
    placedAt: order.createdAt,
    firstName: order.shipName.trim().split(/\s+/)[0],
    timeline: timeline(order.events),
    shipment: order.shipment,
    refund: await refundStateFor(order.id),
  };
}
