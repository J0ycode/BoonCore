import type { z } from "zod";
import { Prisma } from "../../generated/prisma/client.js";
import { billPrefixProblem } from "../../lib/orderNumbers.js";
import { prisma } from "../../lib/prisma.js";
import { nextNumber } from "../../lib/sequence.js";
import { applyStockChange, MAIN_LOCATION_CODE, syncLocationWebsiteStock } from "../../lib/stock.js";
import { HttpError } from "../../middleware/error.js";
import { resolveLocationSlug } from "../stores/service.js";
import { notifyInBackground } from "../security/notify.js";
import { notifyTransferReceived, notifyTransferSent } from "../stock-requests/notify.js";
import type {
  adjustBody,
  levelsQuery,
  locationBody,
  lowStockQuery,
  movementsQuery,
  transferBody,
  transfersQuery,
} from "./schema.js";

const variantSelect = {
  id: true,
  sku: true,
  label: true,
  product: { select: { id: true, name: true } },
} satisfies Prisma.ProductVariantSelect;

const locationSelect = { id: true, name: true, code: true } satisfies Prisma.LocationSelect;

const levelSelect = {
  id: true,
  quantity: true,
  lowStockThreshold: true,
  updatedAt: true,
  location: { select: locationSelect },
  variant: { select: variantSelect },
} satisfies Prisma.InventoryLevelSelect;

const transferInclude = {
  fromLocation: { select: locationSelect },
  toLocation: { select: locationSelect },
  createdBy: { select: { id: true, name: true } },
  receivedBy: { select: { id: true, name: true } },
  request: { select: { id: true, number: true, type: true } },
  items: { select: { id: true, qty: true, receivedQty: true, variant: { select: variantSelect } }, orderBy: { id: "asc" } },
} satisfies Prisma.StockTransferInclude;

const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

const variantSearch = (q: string): Prisma.ProductVariantWhereInput => ({
  OR: [
    { sku: { contains: q, mode: "insensitive" } },
    { label: { contains: q, mode: "insensitive" } },
    { product: { name: { contains: q, mode: "insensitive" } } },
  ],
});

// ---------------------------------------------------------------- Locations

/** `ids` limits the result to those locations; null returns all. */
export function listLocations(ids: number[] | null = null) {
  return prisma.location.findMany({ where: ids ? { id: { in: ids } } : {}, orderBy: [{ type: "asc" }, { name: "asc" }] });
}

/** Bill prefixes are unique and never a reserved one, so a shop's bill number never matches another number. */
async function assertBillPrefixFree(prefix: string | null | undefined, id?: number) {
  if (!prefix) return;
  const problem = billPrefixProblem(prefix);
  if (problem) throw new HttpError(400, problem);
  const taken = await prisma.location.findFirst({ where: { billPrefix: prefix, ...(id && { id: { not: id } }) }, select: { name: true } });
  if (taken) throw new HttpError(409, `${taken.name} already uses the bill prefix ${prefix}`);
}

export async function createLocation(data: z.infer<typeof locationBody>) {
  await assertBillPrefixFree(data.billPrefix);
  try {
    return await prisma.location.create({ data: { ...data, slug: await resolveLocationSlug(data) } });
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, "A location with this code already exists");
    throw err;
  }
}

export async function updateLocation(id: number, data: z.infer<typeof locationBody>) {
  const existing = await prisma.location.findUnique({ where: { id }, select: { code: true, type: true, active: true, slug: true } });
  if (!existing) throw new HttpError(404, "Location not found");
  if (existing.code === MAIN_LOCATION_CODE && (data.code !== MAIN_LOCATION_CODE || !data.active)) {
    throw new HttpError(409, "The main store room cannot be renamed or deactivated");
  }
  if (existing.type === "ONLINE") {
    throw new HttpError(409, "The website location is no longer used: the website sells pooled stock from the store and shops");
  }
  await assertBillPrefixFree(data.billPrefix, id);
  // No slug in the request (older forms) keeps the current one, so a rename never breaks a shared /stores link.
  const slug = data.slug === undefined && existing.slug ? existing.slug : await resolveLocationSlug(data, id);
  try {
    return await prisma.$transaction(async (tx) => {
      const updated = await tx.location.update({ where: { id }, data: { ...data, slug } });
      // Only active locations count towards website stock.
      if (existing.active !== data.active) await syncLocationWebsiteStock(tx, id);
      return updated;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, "A location with this code already exists");
    throw err;
  }
}

// ---------------------------------------------------------------- Levels

async function pageLevels(where: Prisma.InventoryLevelWhereInput, page: number, pageSize: number) {
  const [items, total] = await prisma.$transaction([
    prisma.inventoryLevel.findMany({
      where,
      select: levelSelect,
      orderBy: [{ variant: { product: { name: "asc" } } }, { variant: { sortOrder: "asc" } }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.inventoryLevel.count({ where }),
  ]);
  return { items, total, page, pageSize };
}

/** An explicit locationId wins (the route checks it is allowed); otherwise `ids` limits the shops, null means all. */
const locationScope = (locationId: number | undefined, ids: number[] | null): Prisma.InventoryLevelWhereInput =>
  locationId ? { locationId } : ids ? { locationId: { in: ids } } : {};

const lowStockWhere = (): Prisma.InventoryLevelWhereInput => ({
  quantity: { lte: prisma.inventoryLevel.fields.lowStockThreshold },
});

export function listLevels(
  { q, page, pageSize, locationId, lowStock }: z.infer<typeof levelsQuery>,
  ids: number[] | null = null,
) {
  return pageLevels(
    {
      ...locationScope(locationId, ids),
      ...(q && { variant: variantSearch(q) }),
      ...(lowStock && lowStockWhere()),
    },
    page,
    pageSize,
  );
}

export function listLowStock({ q, page, pageSize, locationId }: z.infer<typeof lowStockQuery>, ids: number[] | null = null) {
  return pageLevels(
    {
      ...lowStockWhere(),
      location: { active: true },
      variant: { isActive: true, ...(q && variantSearch(q)) },
      ...locationScope(locationId, ids),
    },
    page,
    pageSize,
  );
}

export async function setThreshold(id: number, lowStockThreshold: number) {
  const { count } = await prisma.inventoryLevel.updateMany({ where: { id }, data: { lowStockThreshold } });
  if (count === 0) throw new HttpError(404, "Inventory level not found");
  return prisma.inventoryLevel.findUniqueOrThrow({ where: { id }, select: levelSelect });
}

/** With a locationId, each variant also carries `available`: its stock there (0 when it has none or is below zero). */
export async function searchVariants(q: string, locationId?: number) {
  const variants = await prisma.productVariant.findMany({
    where: variantSearch(q),
    select: { ...variantSelect, ...(locationId && { inventory: { where: { locationId }, select: { quantity: true } } }) },
    orderBy: [{ product: { name: "asc" } }, { sortOrder: "asc" }],
    take: 20,
  });
  if (!locationId) return variants;
  return variants.map(({ inventory, ...v }) => ({ ...v, available: Math.max(0, inventory?.[0]?.quantity ?? 0) }));
}

export async function adjustStock(input: z.infer<typeof adjustBody>, userId: number) {
  const { locationId, variantId } = input;
  return prisma.$transaction(async (tx) => {
    const location = await tx.location.findUnique({ where: { id: locationId }, select: { id: true } });
    if (!location) throw new HttpError(404, "Location not found");
    const variant = await tx.productVariant.findUnique({ where: { id: variantId }, select: { id: true } });
    if (!variant) throw new HttpError(404, "Variant not found");

    let delta = input.delta ?? 0;
    if (input.setTo !== undefined) {
      // Lock the row so a concurrent change cannot land between reading the quantity and applying the difference.
      const rows = await tx.$queryRaw<{ quantity: number }[]>`
        SELECT quantity FROM "InventoryLevel"
        WHERE "variantId" = ${variantId} AND "locationId" = ${locationId} FOR UPDATE`;
      delta = input.setTo - (rows[0]?.quantity ?? 0);
    }
    await applyStockChange(tx, {
      variantId,
      locationId,
      delta,
      reason: input.reason,
      refType: "adjustment",
      note: input.note ?? undefined,
      userId,
    });
    return tx.inventoryLevel.findUnique({
      where: { variantId_locationId: { variantId, locationId } },
      select: levelSelect,
    });
  });
}

// ---------------------------------------------------------------- Movements

export async function listMovements({ page, pageSize, variantId, locationId, reason }: z.infer<typeof movementsQuery>) {
  const where: Prisma.StockMovementWhereInput = {
    ...(variantId && { variantId }),
    ...(locationId && { locationId }),
    ...(reason && { reason }),
  };
  const [items, total] = await prisma.$transaction([
    prisma.stockMovement.findMany({
      where,
      select: {
        id: true,
        delta: true,
        reason: true,
        refType: true,
        refId: true,
        note: true,
        createdAt: true,
        location: { select: locationSelect },
        variant: { select: variantSelect },
        user: { select: { id: true, name: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.stockMovement.count({ where }),
  ]);
  return { items, total, page, pageSize };
}

// ---------------------------------------------------------------- Transfers

export async function listTransfers({ q, page, pageSize, status }: z.infer<typeof transfersQuery>) {
  const where: Prisma.StockTransferWhereInput = {
    ...(status && { status }),
    ...(q && { number: { contains: q, mode: "insensitive" } }),
  };
  const [items, total] = await prisma.$transaction([
    prisma.stockTransfer.findMany({
      where,
      include: {
        fromLocation: { select: locationSelect },
        toLocation: { select: locationSelect },
        _count: { select: { items: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.stockTransfer.count({ where }),
  ]);
  return { items, total, page, pageSize };
}

export async function getTransfer(id: number) {
  const transfer = await prisma.stockTransfer.findUnique({ where: { id }, include: transferInclude });
  if (!transfer) throw new HttpError(404, "Transfer not found");
  return transfer;
}

type TransferInput = z.infer<typeof transferBody>;

/**
 * Creates DRAFT transfers from one source: one per destination, in one transaction. The destinations form is checked
 * against source stock (summed over destinations); stock itself only moves on send, which re-checks with a
 * conditional decrement, so a sale made after the draft cannot take the source below zero.
 */
async function createTransfers(input: TransferInput, userId: number, checkStock: boolean) {
  const destinations = "destinations" in input ? input.destinations : [{ toLocationId: input.toLocationId, items: input.items }];
  return prisma.$transaction(async (tx) => {
    const locationIds = [input.fromLocationId, ...destinations.map((d) => d.toLocationId)];
    // The website sells pooled stock, so ONLINE locations take no part in transfers.
    const locations = await tx.location.count({
      where: { id: { in: locationIds }, active: true, type: { not: "ONLINE" } },
    });
    if (locations !== locationIds.length) throw new HttpError(400, "Pick active locations");
    const wanted = new Map<number, number>();
    for (const item of destinations.flatMap((d) => d.items)) wanted.set(item.variantId, (wanted.get(item.variantId) ?? 0) + item.qty);
    const variantIds = [...wanted.keys()];
    if ((await tx.productVariant.count({ where: { id: { in: variantIds } } })) !== variantIds.length) {
      throw new HttpError(400, "One or more variants do not exist");
    }
    if (checkStock) {
      const levels = await tx.inventoryLevel.findMany({
        where: { locationId: input.fromLocationId, variantId: { in: variantIds } },
        select: { variantId: true, quantity: true },
      });
      const held = new Map(levels.map((l) => [l.variantId, l.quantity]));
      if (variantIds.some((id) => wanted.get(id)! > Math.max(0, held.get(id) ?? 0))) {
        throw new HttpError(409, "Not enough stock at the source for these quantities");
      }
    }
    const created = [];
    for (const destination of destinations) {
      const number = `TR-${String(await nextNumber(tx, "transfer")).padStart(6, "0")}`;
      created.push(
        await tx.stockTransfer.create({
          data: {
            number,
            fromLocationId: input.fromLocationId,
            toLocationId: destination.toLocationId,
            note: input.note,
            createdById: userId,
            items: { create: destination.items },
          },
          include: transferInclude,
        }),
      );
    }
    return created;
  });
}

/** The single-destination form returns the transfer; the destinations form returns one transfer per destination. */
export async function createTransfer(input: TransferInput, userId: number) {
  if ("destinations" in input) return createTransfers(input, userId, true);
  const [transfer] = await createTransfers(input, userId, false);
  return transfer;
}

export type TransferAction = "send" | "receive" | "cancel";

const allowedFrom: Record<TransferAction, string[]> = {
  send: ["DRAFT"],
  receive: ["SENT"],
  cancel: ["DRAFT", "SENT"],
};

/** Moves a transfer to its next status and applies the matching stock changes in one transaction. */
export async function advanceTransfer(id: number, action: TransferAction, userId: number) {
  await prisma.$transaction((tx) => applyTransferAction(tx, id, action, userId));
  if (action === "send") notifyInBackground(() => notifyTransferSent(id, userId));
  if (action === "receive") notifyInBackground(() => notifyTransferReceived(id, userId));
  return getTransfer(id);
}

/** The status change and stock moves of advanceTransfer, inside the caller's transaction. */
export async function applyTransferAction(tx: Prisma.TransactionClient, id: number, action: TransferAction, userId: number) {
  const transfer = await tx.stockTransfer.findUnique({ where: { id }, include: { items: true } });
  if (!transfer) throw new HttpError(404, "Transfer not found");
  const from = transfer.status;
  if (!allowedFrom[action].includes(from)) {
    throw new HttpError(409, `This transfer is ${from.toLowerCase()} and cannot be changed that way`);
  }
  if (action === "receive") return void (await receiveTransfer(tx, transfer, userId));

  const now = new Date();
  const data: Prisma.StockTransferUpdateManyMutationInput =
    action === "send" ? { status: "SENT", sentAt: now } : { status: "CANCELLED", cancelledAt: now };
  // Conditional on the status just read, so two concurrent clicks cannot both apply the stock changes.
  const { count } = await tx.stockTransfer.updateMany({ where: { id, status: from }, data });
  if (count === 0) throw new HttpError(409, "The transfer was changed by someone else. Reload and try again");

  const step =
    action === "send"
      ? { locationId: transfer.fromLocationId, sign: -1, reason: "TRANSFER_OUT" as const }
      : from === "SENT"
        ? { locationId: transfer.fromLocationId, sign: 1, reason: "TRANSFER_IN" as const }
        : null;
  if (!step) return;
  // Fixed variant order keeps row locks in a consistent order across concurrent transactions.
  for (const item of [...transfer.items].sort((a, b) => a.variantId - b.variantId)) {
    await applyStockChange(tx, {
      variantId: item.variantId,
      locationId: step.locationId,
      delta: step.sign * item.qty,
      reason: step.reason,
      refType: "transfer",
      refId: transfer.id,
      note: action === "cancel" ? `${transfer.number} cancelled, stock returned` : transfer.number,
      userId,
    });
  }
}

export type ReceiveLine = { itemId: number; receivedQty: number };
type LoadedTransfer = Prisma.StockTransferGetPayload<{ include: { items: true } }>;

/**
 * Confirms receipt of a SENT transfer. Only the confirmed pieces are added at the destination; without `lines` every
 * line arrived in full. Pieces short of what was sent were already taken from the source on send and are written off:
 * the receiveNote explains them and the movement note records the shortage. Conditional on SENT, so a second confirm
 * gets 409. A linked request becomes FULFILLED.
 */
export async function receiveTransfer(
  tx: Prisma.TransactionClient,
  transfer: LoadedTransfer,
  userId: number,
  input: { lines?: ReceiveLine[]; note?: string | null } = {},
) {
  if (transfer.status !== "SENT") {
    throw new HttpError(409, `This transfer is ${transfer.status.toLowerCase()} and cannot be received`);
  }
  const given = new Map((input.lines ?? []).map((l) => [l.itemId, l.receivedQty]));
  for (const itemId of given.keys()) {
    if (!transfer.items.some((i) => i.id === itemId)) throw new HttpError(400, "A line does not belong to this transfer");
  }
  const lines = transfer.items.map((item) => {
    const receivedQty = given.get(item.id) ?? item.qty;
    if (receivedQty > item.qty) throw new HttpError(400, "Received quantity cannot be more than was sent");
    return { item, receivedQty };
  });
  const short = lines.reduce((s, l) => s + l.item.qty - l.receivedQty, 0);
  const note = input.note?.trim() || null;
  if (short > 0 && !note) throw new HttpError(400, "Add a note about the missing or damaged pieces");

  const { count } = await tx.stockTransfer.updateMany({
    where: { id: transfer.id, status: "SENT" },
    data: { status: "RECEIVED", receivedAt: new Date(), receivedById: userId, receiveNote: note },
  });
  if (count === 0) throw new HttpError(409, "This transfer was already received. Reload to see it");

  for (const { item, receivedQty } of [...lines].sort((a, b) => a.item.variantId - b.item.variantId)) {
    await tx.stockTransferItem.update({ where: { id: item.id }, data: { receivedQty } });
    await applyStockChange(tx, {
      variantId: item.variantId,
      locationId: transfer.toLocationId,
      delta: receivedQty,
      reason: "TRANSFER_IN",
      refType: "transfer",
      refId: transfer.id,
      note: receivedQty < item.qty ? `${transfer.number}, ${item.qty - receivedQty} short` : transfer.number,
      userId,
    });
  }
  if (transfer.requestId) {
    await tx.stockRequest.updateMany({
      where: { id: transfer.requestId, status: { in: ["APPROVED", "PARTIAL"] } },
      data: { status: "FULFILLED", fulfilledAt: new Date() },
    });
  }
  return { short };
}
