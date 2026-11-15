import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";

const timeline = (events: { status: string; createdAt: Date }[]) => events.map((e) => ({ status: e.status, at: e.createdAt }));
const eventsSelect = { select: { status: true, createdAt: true }, orderBy: { id: "asc" } } as const;

export async function listMyOrders(customerId: number, page: number, limit: number) {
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
        items: { select: { productName: true, qty: true }, orderBy: { id: "asc" } },
      },
    }),
  ]);
  return {
    items: rows.map(({ items, ...o }) => ({
      ...o,
      itemCount: items.reduce((n, i) => n + i.qty, 0),
      firstItemName: items[0]?.productName ?? null,
    })),
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function getMyOrder(customerId: number, orderNo: string) {
  const order = await prisma.order.findFirst({
    where: { orderNo, customerId },
    select: {
      orderNo: true,
      channel: true,
      status: true,
      subtotal: true,
      discount: true,
      deliveryFee: true,
      total: true,
      couponCode: true,
      reservedUntil: true,
      paidAt: true,
      createdAt: true,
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
    },
  });
  if (!order) throw new HttpError(404, "Order not found");
  const { shipName, shipPhone, shipLine1, shipLine2, shipLandmark, shipCity, shipState, shipPincode, items, events, ...rest } =
    order;
  return {
    ...rest,
    shippingAddress: {
      name: shipName,
      phone: shipPhone,
      line1: shipLine1,
      line2: shipLine2,
      landmark: shipLandmark,
      city: shipCity,
      state: shipState,
      pincode: shipPincode,
    },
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
    select: { orderNo: true, status: true, createdAt: true, shipName: true, events: eventsSelect },
  });
  if (!order) throw new HttpError(404, "No order found with that number and phone");
  return {
    orderNo: order.orderNo,
    status: order.status,
    placedAt: order.createdAt,
    firstName: order.shipName.trim().split(/\s+/)[0],
    timeline: timeline(order.events),
  };
}
