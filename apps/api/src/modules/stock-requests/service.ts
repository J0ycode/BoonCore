import type { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { nextNumber } from "../../lib/sequence.js";
import { mainLocationId } from "../../lib/stock.js";
import { HttpError } from "../../middleware/error.js";
import { applyTransferAction, receiveTransfer, type ReceiveLine } from "../admin-inventory/service.js";
import { parsePickFrom } from "./notify.js";
import type { approveBody, requestsQuery, returnRequestBody, shopLevelsQuery, shopRequestBody } from "./schema.js";

type Tx = Prisma.TransactionClient;
type SendLine = { lineId: number; qty: number };

const variantSelect = {
  id: true,
  sku: true,
  barcode: true,
  label: true,
  product: { select: { id: true, name: true } },
} satisfies Prisma.ProductVariantSelect;

const locationSelect = { id: true, name: true, code: true, type: true } satisfies Prisma.LocationSelect;

/** Website order lines still to be picked or handed over: paid or packed, not yet shipped. */
const OPEN_ORDER_STATUSES = ["PAID", "PACKED"] as const;

// ---------------------------------------------------------------- Shop stock (POS Stock page)

export async function shopLevels({ locationId, q, categoryId, lowOnly, page, pageSize }: z.infer<typeof shopLevelsQuery>) {
  const where: Prisma.InventoryLevelWhereInput = {
    locationId,
    ...(lowOnly && { quantity: { lte: prisma.inventoryLevel.fields.lowStockThreshold } }),
    variant: {
      ...(categoryId && { product: { categoryId } }),
      ...(q && {
        OR: [
          { barcode: q },
          { sku: { contains: q, mode: "insensitive" } },
          { label: { contains: q, mode: "insensitive" } },
          { product: { name: { contains: q, mode: "insensitive" } } },
        ],
      }),
    },
  };
  const [rows, total] = await prisma.$transaction([
    prisma.inventoryLevel.findMany({
      where,
      select: {
        id: true,
        quantity: true,
        lowStockThreshold: true,
        variant: { select: { ...variantSelect, product: { select: { id: true, name: true, category: { select: { id: true, name: true } } } } } },
      },
      orderBy: [{ variant: { product: { name: "asc" } } }, { variant: { sortOrder: "asc" } }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.inventoryLevel.count({ where }),
  ]);
  return { items: rows.map((r) => ({ ...r, low: r.quantity <= r.lowStockThreshold })), total, page, pageSize };
}

export function stockCategories() {
  return prisma.category.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } });
}

export async function shopOverview(locationId: number) {
  const [incoming, toSend, requests, picks] = await Promise.all([
    prisma.stockTransfer.count({ where: { toLocationId: locationId, status: "SENT" } }),
    prisma.stockRequest.count({ where: { type: "RETURN_REQUEST", fromLocationId: locationId, status: "OPEN" } }),
    prisma.stockRequest.count({ where: { type: "SHOP_REQUEST", toLocationId: locationId, status: "OPEN" } }),
    shopPicks(locationId),
  ]);
  const pendingPicks = picks.flatMap((o) => o.lines).filter((l) => !l.handedOverAt).length;
  return { incoming, toSend, requests, picks: pendingPicks };
}

// ---------------------------------------------------------------- Incoming transfers

export function shopIncoming(locationId: number) {
  const include = {
    fromLocation: { select: locationSelect },
    request: { select: { id: true, number: true } },
    receivedBy: { select: { id: true, name: true } },
    items: { select: { id: true, qty: true, receivedQty: true, variant: { select: variantSelect } }, orderBy: { id: "asc" } },
  } satisfies Prisma.StockTransferInclude;
  return Promise.all([
    prisma.stockTransfer.findMany({ where: { toLocationId: locationId, status: "SENT" }, include, orderBy: [{ sentAt: "asc" }, { id: "asc" }] }),
    prisma.stockTransfer.findMany({
      where: { toLocationId: locationId, status: "RECEIVED" },
      include,
      orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      take: 10,
    }),
  ]).then(([open, recent]) => ({ open, recent }));
}

/** Confirms a transfer addressed to this shop. Another shop's transfer is refused even for staff allowed at both. */
export async function receiveAtShop(id: number, locationId: number, input: { lines: ReceiveLine[]; note?: string | null }, userId: number) {
  return prisma.$transaction(async (tx) => {
    const transfer = await tx.stockTransfer.findUnique({ where: { id }, include: { items: true } });
    if (!transfer) throw new HttpError(404, "Transfer not found");
    if (transfer.toLocationId !== locationId) throw new HttpError(403, "This transfer is for another shop");
    const { short } = await receiveTransfer(tx, transfer, userId, input);
    return { id, number: transfer.number, short };
  });
}

// ---------------------------------------------------------------- Website order picks

export async function shopPicks(locationId: number) {
  const items = await prisma.orderItem.findMany({
    where: {
      pickFrom: { array_contains: [{ locationId }] },
      order: { channel: "ONLINE", status: { in: [...OPEN_ORDER_STATUSES] } },
    },
    select: {
      id: true,
      productName: true,
      variantLabel: true,
      sku: true,
      pickFrom: true,
      variant: { select: { barcode: true } },
      order: { select: { id: true, orderNo: true, status: true, createdAt: true } },
      picks: {
        where: { locationId },
        select: { pickedAt: true, handedOverAt: true, pickedBy: { select: { name: true } }, handedOverBy: { select: { name: true } } },
      },
    },
    orderBy: [{ orderId: "asc" }, { id: "asc" }],
    take: 500,
  });
  const orders = new Map<number, { orderNo: string; status: string; createdAt: Date; lines: PickLineView[] }>();
  for (const item of items) {
    const qty = parsePickFrom(item.pickFrom)
      .filter((p) => p.locationId === locationId)
      .reduce((s, p) => s + p.qty, 0);
    if (qty <= 0) continue;
    const pick = item.picks[0];
    const order = orders.get(item.order.id) ?? { orderNo: item.order.orderNo, status: item.order.status, createdAt: item.order.createdAt, lines: [] };
    order.lines.push({
      orderItemId: item.id,
      productName: item.productName,
      variantLabel: item.variantLabel,
      sku: item.sku,
      barcode: item.variant?.barcode ?? null,
      qty,
      pickedAt: pick?.pickedAt ?? null,
      pickedBy: pick?.pickedBy?.name ?? null,
      handedOverAt: pick?.handedOverAt ?? null,
      handedOverBy: pick?.handedOverBy?.name ?? null,
    });
    orders.set(item.order.id, order);
  }
  return [...orders.values()];
}

type PickLineView = {
  orderItemId: number;
  productName: string;
  variantLabel: string;
  sku: string;
  barcode: string | null;
  qty: number;
  pickedAt: Date | null;
  pickedBy: string | null;
  handedOverAt: Date | null;
  handedOverBy: string | null;
};

/** Status only: checkout already took the stock. Each step is conditional, so a repeat click gets 409. */
export async function markPick(orderItemId: number, locationId: number, step: "picked" | "handed-over", userId: number) {
  const item = await prisma.orderItem.findUnique({
    where: { id: orderItemId },
    select: { pickFrom: true, order: { select: { channel: true, status: true } } },
  });
  const qty = parsePickFrom(item?.pickFrom)
    .filter((p) => p.locationId === locationId)
    .reduce((s, p) => s + p.qty, 0);
  if (!item || item.order.channel !== "ONLINE" || qty <= 0) throw new HttpError(404, "This shop has nothing to pick for that order line");
  if (!(OPEN_ORDER_STATUSES as readonly string[]).includes(item.order.status)) {
    throw new HttpError(409, `The order is ${item.order.status.toLowerCase().replace("_", " ")}, so picking is closed`);
  }
  const now = new Date();
  if (step === "picked") {
    await prisma.orderPick.createMany({ data: [{ orderItemId, locationId, qty }], skipDuplicates: true });
    const { count } = await prisma.orderPick.updateMany({
      where: { orderItemId, locationId, pickedAt: null },
      data: { pickedAt: now, pickedById: userId, qty },
    });
    if (count === 0) throw new HttpError(409, "This line is already marked picked");
  } else {
    const { count } = await prisma.orderPick.updateMany({
      where: { orderItemId, locationId, pickedAt: { not: null }, handedOverAt: null },
      data: { handedOverAt: now, handedOverById: userId },
    });
    if (count === 0) {
      const pick = await prisma.orderPick.findUnique({ where: { orderItemId_locationId: { orderItemId, locationId } }, select: { pickedAt: true } });
      throw new HttpError(409, pick?.pickedAt ? "This line is already handed over" : "Mark the line picked first");
    }
  }
  return { orderItemId, locationId, step, at: now };
}

// ---------------------------------------------------------------- Requests

const requestInclude = {
  fromLocation: { select: locationSelect },
  toLocation: { select: locationSelect },
  createdBy: { select: { id: true, name: true } },
  decidedBy: { select: { id: true, name: true } },
  lines: { select: { id: true, qty: true, sentQty: true, variant: { select: variantSelect } }, orderBy: { id: "asc" } },
  transfers: { select: { id: true, number: true, status: true }, orderBy: { id: "asc" } },
} satisfies Prisma.StockRequestInclude;

async function assertVariants(tx: Tx, variantIds: number[]) {
  if ((await tx.productVariant.count({ where: { id: { in: variantIds } } })) !== variantIds.length) {
    throw new HttpError(400, "One or more sizes do not exist");
  }
}

async function createRequest(
  tx: Tx,
  data: { type: "SHOP_REQUEST" | "RETURN_REQUEST"; fromLocationId: number; toLocationId: number; note?: string | null; lines: { variantId: number; qty: number }[] },
  userId: number,
) {
  await assertVariants(tx, data.lines.map((l) => l.variantId));
  const number = `SR-${String(await nextNumber(tx, "stock-request")).padStart(6, "0")}`;
  return tx.stockRequest.create({
    data: {
      number,
      type: data.type,
      fromLocationId: data.fromLocationId,
      toLocationId: data.toLocationId,
      note: data.note ?? null,
      createdById: userId,
      lines: { create: data.lines },
    },
    include: requestInclude,
  });
}

async function activeLocation(tx: Tx, id: number, what: string, shopOnly = false) {
  const loc = await tx.location.findUnique({ where: { id }, select: { id: true, type: true, active: true } });
  if (!loc || !loc.active || loc.type === "ONLINE" || (shopOnly && loc.type !== "STORE")) throw new HttpError(400, `Pick an active ${what}`);
  return loc;
}

export async function createShopRequest(input: z.infer<typeof shopRequestBody>, userId: number) {
  return prisma.$transaction(async (tx) => {
    await activeLocation(tx, input.locationId, "shop", true);
    return createRequest(tx, { type: "SHOP_REQUEST", fromLocationId: await mainLocationId(tx), toLocationId: input.locationId, note: input.note, lines: input.lines }, userId);
  });
}

export async function createReturnRequest(input: z.infer<typeof returnRequestBody>, userId: number) {
  return prisma.$transaction(async (tx) => {
    await activeLocation(tx, input.fromLocationId, "shop to send from", true);
    await activeLocation(tx, input.toLocationId, "destination");
    return createRequest(tx, { type: "RETURN_REQUEST", ...input }, userId);
  });
}

/** A shop's own requests (to the store) or the store's return requests to it. */
export function shopRequests(locationId: number, type: "SHOP_REQUEST" | "RETURN_REQUEST") {
  const where: Prisma.StockRequestWhereInput =
    type === "SHOP_REQUEST" ? { type, toLocationId: locationId } : { type, fromLocationId: locationId };
  return Promise.all([
    prisma.stockRequest.findMany({ where: { ...where, status: "OPEN" }, include: requestInclude, orderBy: { id: "asc" } }),
    prisma.stockRequest.findMany({ where: { ...where, status: { not: "OPEN" } }, include: requestInclude, orderBy: { id: "desc" }, take: 20 }),
  ]).then(([open, recent]) => ({ open, recent }));
}

export async function listRequests({ type, status, locationId, page, pageSize }: z.infer<typeof requestsQuery>) {
  const where: Prisma.StockRequestWhereInput = {
    ...(type && { type }),
    ...(status && { status }),
    ...(locationId && { OR: [{ fromLocationId: locationId }, { toLocationId: locationId }] }),
  };
  const [items, total] = await prisma.$transaction([
    prisma.stockRequest.findMany({ where, include: requestInclude, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.stockRequest.count({ where }),
  ]);
  return { items, total, page, pageSize };
}

export async function getRequest(id: number) {
  const request = await prisma.stockRequest.findUnique({ where: { id }, include: requestInclude });
  if (!request) throw new HttpError(404, "Request not found");
  return request;
}

type Expect = { type: "SHOP_REQUEST" | "RETURN_REQUEST"; fromLocationId?: number; toLocationId?: number };

/** Loads a request for a decision and claims it (OPEN -> status) in one conditional update; a second decision gets 409. */
async function claim(tx: Tx, id: number, expect: Expect, data: Prisma.StockRequestUncheckedUpdateManyInput) {
  const request = await tx.stockRequest.findUnique({ where: { id }, include: { lines: true } });
  if (
    !request ||
    request.type !== expect.type ||
    (expect.fromLocationId !== undefined && request.fromLocationId !== expect.fromLocationId) ||
    (expect.toLocationId !== undefined && request.toLocationId !== expect.toLocationId)
  ) {
    throw new HttpError(404, "Request not found");
  }
  const { count } = await tx.stockRequest.updateMany({ where: { id, status: "OPEN" }, data });
  if (count === 0) throw new HttpError(409, `This request is already ${request.status.toLowerCase()}. Reload to see it`);
  return request;
}

/** Validates the quantities to send against the request lines. */
export function planSend(lines: { id: number; variantId: number; qty: number }[], send: SendLine[]) {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const qtyByLine = new Map<number, number>();
  for (const s of send) {
    const line = byId.get(s.lineId);
    if (!line) throw new HttpError(400, "A line does not belong to this request");
    if (s.qty > line.qty) throw new HttpError(400, "Cannot send more than was requested");
    qtyByLine.set(s.lineId, s.qty);
  }
  const items = lines.flatMap((l) => {
    const qty = qtyByLine.get(l.id) ?? 0;
    return qty > 0 ? [{ lineId: l.id, variantId: l.variantId, qty }] : [];
  });
  if (items.length === 0) throw new HttpError(400, "Enter at least one quantity to send, or decline the request");
  const full = lines.every((l) => (qtyByLine.get(l.id) ?? 0) === l.qty);
  return { items, status: full ? ("APPROVED" as const) : ("PARTIAL" as const) };
}

/** Creates a transfer for the request and sends it at once (stock leaves the source; 409 when it has too little). */
async function sendForRequest(
  tx: Tx,
  input: { requestId: number; fromLocationId: number; toLocationId: number; note: string; items: { lineId: number; variantId: number; qty: number }[] },
  userId: number,
) {
  const number = `TR-${String(await nextNumber(tx, "transfer")).padStart(6, "0")}`;
  const transfer = await tx.stockTransfer.create({
    data: {
      number,
      fromLocationId: input.fromLocationId,
      toLocationId: input.toLocationId,
      note: input.note.slice(0, 500),
      createdById: userId,
      requestId: input.requestId,
      items: { create: input.items.map((i) => ({ variantId: i.variantId, qty: i.qty })) },
    },
    select: { id: true, number: true },
  });
  await applyTransferAction(tx, transfer.id, "send", userId);
  for (const i of input.items) await tx.stockRequestLine.update({ where: { id: i.lineId }, data: { sentQty: i.qty } });
  return transfer;
}

/** Store approves a shop request, fully or partly, from MAIN or another source. */
export async function approveShopRequest(id: number, input: z.infer<typeof approveBody>, userId: number) {
  return prisma.$transaction(async (tx) => {
    const current = await tx.stockRequest.findUnique({ where: { id }, include: { lines: true } });
    if (!current || current.type !== "SHOP_REQUEST") throw new HttpError(404, "Request not found");
    const plan = planSend(current.lines, input.lines);
    const sourceId = input.sourceLocationId ?? current.fromLocationId;
    if (sourceId === current.toLocationId) throw new HttpError(400, "The source cannot be the shop that asked");
    await activeLocation(tx, sourceId, "source location");
    const request = await claim(tx, id, { type: "SHOP_REQUEST" }, {
      status: plan.status,
      fromLocationId: sourceId,
      decidedById: userId,
      decidedAt: new Date(),
      decisionNote: input.note ?? null,
    });
    const transfer = await sendForRequest(
      tx,
      { requestId: id, fromLocationId: sourceId, toLocationId: request.toLocationId, note: `For ${request.number}${input.note ? `: ${input.note}` : ""}`, items: plan.items },
      userId,
    );
    return { id, status: plan.status, transfer };
  });
}

/** A shop confirms a return request, adjusting quantities; the transfer goes out at once. */
export async function fulfilReturnRequest(id: number, locationId: number, lines: SendLine[], note: string | null | undefined, userId: number) {
  return prisma.$transaction(async (tx) => {
    const current = await tx.stockRequest.findUnique({ where: { id }, include: { lines: true } });
    if (!current || current.type !== "RETURN_REQUEST" || current.fromLocationId !== locationId) throw new HttpError(404, "Request not found");
    const plan = planSend(current.lines, lines);
    const request = await claim(tx, id, { type: "RETURN_REQUEST", fromLocationId: locationId }, {
      status: plan.status,
      decidedById: userId,
      decidedAt: new Date(),
      decisionNote: note ?? null,
    });
    const transfer = await sendForRequest(
      tx,
      { requestId: id, fromLocationId: locationId, toLocationId: request.toLocationId, note: `Return for ${request.number}${note ? `: ${note}` : ""}`, items: plan.items },
      userId,
    );
    return { id, status: plan.status, transfer };
  });
}

export async function declineRequest(id: number, expect: Expect, reason: string, userId: number) {
  await prisma.$transaction((tx) => claim(tx, id, expect, { status: "DECLINED", decidedById: userId, decidedAt: new Date(), decisionNote: reason }));
  return { id, status: "DECLINED" as const };
}

export async function cancelRequest(id: number, expect: Expect, userId: number) {
  await prisma.$transaction((tx) => claim(tx, id, expect, { status: "CANCELLED", decidedById: userId, decidedAt: new Date() }));
  return { id, status: "CANCELLED" as const };
}
