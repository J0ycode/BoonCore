import argon2 from "argon2";
import { Prisma, type OrderStatus, type PaymentMethod, type StaffRole } from "../../generated/prisma/client.js";
import { hasFullAccess } from "../../lib/access.js";
import { istDateStart, istDayStart } from "../../lib/istTime.js";
import { prisma } from "../../lib/prisma.js";
import { RateLimiter } from "../../lib/rateLimit.js";
import { posBillKey, posBillNo } from "../../lib/orderNumbers.js";
import { nextNumber } from "../../lib/sequence.js";
import { applyStockChange } from "../../lib/stock.js";
import { HttpError } from "../../middleware/error.js";
import { CREDIT_VALUE, creditsEarnedFor, maxRedeemable } from "../credits/calc.js";
import { creditSummary, earnCredits, lockedBalance, redeemCredits, reduceEarned, resetEarned, restoreRedeemed } from "../credits/service.js";
import { dayCash, expectedCashFor, openingSuggestion } from "./cash.js";
import type { Approval, Denominations, EditSaleBody, ExchangeBody, OpenBody, ReturnBody, SaleBody, SalesQuery, SettingsBody } from "./schema.js";

type Tx = Prisma.TransactionClient;
interface Staff {
  id: number;
  name: string;
  role: StaffRole;
}
type Approver = { id: number; name: string };

/** Shared customer for sales without a phone number. Not a valid mobile, so nobody can sign in as it. */
export const WALK_IN_PHONE = "+910000000000";
const WALK_IN_NAME = "Walk-in customer";
const DAY_MS = 24 * 3600_000;
const IST_OFFSET_MS = 330 * 60_000;
const METHODS: PaymentMethod[] = ["CASH", "CARD", "UPI"];

const pad = (n: number) => String(n).padStart(6, "0");
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const istYmd = (at = new Date()) => new Date(istDayStart(at).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
const dayRange = (day: string) => {
  const start = istDateStart(day);
  return { gte: start, lt: new Date(start.getTime() + DAY_MS) };
};

const shopSelect = { id: true, name: true, code: true, address: true, phone: true, billPrefix: true } as const;

// ---- Settings ----

const SETTING_KEYS = {
  maxLineDiscountPct: "posMaxLineDiscountPct",
  maxBillDiscountPct: "posMaxBillDiscountPct",
  roundOff: "posRoundOff",
  attendanceRequirePin: "attendanceRequirePin",
} as const satisfies Record<keyof SettingsBody, string>;

/** Used until an owner saves the POS settings. */
export const DEFAULT_POS_SETTINGS: SettingsBody = { maxLineDiscountPct: 5, maxBillDiscountPct: 5, roundOff: true, attendanceRequirePin: false };

/**
 * Global till settings in the Setting table. STAFF may give at most maxBillDiscountPct off the bill; more needs
 * OWNER/DEVELOPER approval. A line's price is limited to its MRP-to-selling-price range instead, so maxLineDiscountPct
 * no longer applies; it is still stored and returned so older clients keep working. roundOff rounds totals to the nearest rupee.
 * attendanceRequirePin makes kiosk attendance (marking for a colleague) ask for that colleague's PIN.
 */
export async function posSettings(db: Tx = prisma): Promise<SettingsBody> {
  const rows = await db.setting.findMany({ where: { key: { in: Object.values(SETTING_KEYS) } } });
  const value = (key: string) => rows.find((r) => r.key === key)?.value;
  const pct = (key: string, fallback: number) => {
    const raw = value(key);
    const n = Number(raw);
    return raw !== undefined && Number.isInteger(n) && n >= 0 && n <= 100 ? n : fallback;
  };
  return {
    maxLineDiscountPct: pct(SETTING_KEYS.maxLineDiscountPct, DEFAULT_POS_SETTINGS.maxLineDiscountPct),
    maxBillDiscountPct: pct(SETTING_KEYS.maxBillDiscountPct, DEFAULT_POS_SETTINGS.maxBillDiscountPct),
    roundOff: (value(SETTING_KEYS.roundOff) ?? String(DEFAULT_POS_SETTINGS.roundOff)) === "true",
    attendanceRequirePin: value(SETTING_KEYS.attendanceRequirePin) === "true",
  };
}

export async function updatePosSettings(body: SettingsBody) {
  await prisma.$transaction(
    (Object.keys(SETTING_KEYS) as (keyof SettingsBody)[]).map((field) =>
      prisma.setting.upsert({
        where: { key: SETTING_KEYS[field] },
        create: { key: SETTING_KEYS[field], value: String(body[field]) },
        update: { value: String(body[field]) },
      }),
    ),
  );
  return posSettings();
}

/** The number the next bill at a shop will most likely get. A preview only: another till may take it first. */
export async function nextBillNo(locationId: number | undefined) {
  if (!locationId) return null;
  const shop = await prisma.location.findUnique({ where: { id: locationId }, select: { billPrefix: true } });
  if (!shop?.billPrefix) return null;
  const seq = await prisma.numberSequence.findUnique({ where: { key: posBillKey(locationId) } });
  return posBillNo(shop.billPrefix, (seq?.value ?? 0) + 1);
}

/** Paise to add so the total lands on a whole rupee (50 paise rounds up). Zero when round-off is off. */
export const roundOffFor = (payable: number, enabled: boolean) => (enabled ? Math.round(payable / 100) * 100 - payable : 0);

// ---- Discount approval ----

/** Per login ID, like the staff login, so approval cannot be used to guess an owner's password. */
export const approvalLimiter = new RateLimiter(5, 15 * 60_000);
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= argon2.hash("boon-baby-approval-equaliser"));

/** Checks an OWNER/DEVELOPER login typed at the till. Any failure is the same 403 so it reveals nothing. */
export async function verifyApprover({ username, password }: Approval): Promise<Approver> {
  approvalLimiter.consume(username);
  const user = await prisma.user.findUnique({
    where: { username },
    select: { id: true, name: true, role: true, active: true, passwordHash: true },
  });
  const ok = await argon2.verify(user?.passwordHash ?? (await getDummyHash()), password);
  if (!user || !ok || !user.active || !hasFullAccess(user.role)) {
    throw new HttpError(403, "Approval failed. An owner must enter their own login ID and password.", { approvalFailed: true });
  }
  return { id: user.id, name: user.name };
}

/** Test logins and their sandbox accounts never appear as helpers on a real bill. */
const assistableStaff = { active: true, role: { not: "TEST" }, NOT: { username: { startsWith: "test-sandbox-" } } } satisfies Prisma.UserWhereInput;

/** The till's "Assisted by" choices: every active staff account. */
export async function staffOptions() {
  return prisma.user.findMany({ where: assistableStaff, orderBy: { name: "asc" }, select: { id: true, name: true, role: true, staffCode: true } });
}

/** A staff member's bill code now (null when the account has none), for the sale's snapshot. */
async function staffCodeOf(tx: Tx, id: number) {
  return (await tx.user.findUnique({ where: { id }, select: { staffCode: true } }))?.staffCode ?? null;
}

/** Resolves the picked helper inside the sale's transaction, so the name snapshot matches the account at billing time. */
async function resolveAssistant(tx: Tx, id: number | null | undefined) {
  if (!id) return null;
  const user = await tx.user.findFirst({ where: { id, ...assistableStaff }, select: { id: true, name: true, staffCode: true } });
  if (!user) throw new HttpError(400, "Assisted by must be an active staff member");
  return user;
}

// ---- Shops, products, customers ----

/** `ids` limits the list to those shops; null lists every active shop. */
export async function listShops(ids: number[] | null = null) {
  return prisma.location.findMany({
    where: { type: "STORE", active: true, ...(ids && { id: { in: ids } }) },
    select: shopSelect,
    orderBy: { name: "asc" },
  });
}

export async function requireShop(tx: Tx, id: number) {
  const shop = await tx.location.findUnique({ where: { id }, select: { ...shopSelect, type: true, active: true, billPrefix: true } });
  if (!shop || shop.type !== "STORE") throw new HttpError(404, "Shop not found");
  if (!shop.active) throw new HttpError(409, "This shop is not active");
  return shop;
}

const hitInclude = (locationId: number) =>
  ({
    product: {
      select: {
        name: true,
        category: { select: { name: true } },
        images: { select: { url: true }, orderBy: { sortOrder: "asc" }, take: 1 },
      },
    },
    inventory: { where: { locationId }, select: { quantity: true } },
  }) satisfies Prisma.ProductVariantInclude;

type HitVariant = Prisma.ProductVariantGetPayload<{ include: ReturnType<typeof hitInclude> }>;

const toHit = (v: HitVariant) => ({
  variantId: v.id,
  productName: v.product.name,
  category: v.product.category.name,
  label: v.label,
  sku: v.sku,
  barcode: v.barcode,
  price: v.price,
  mrp: v.mrp,
  imageUrl: v.product.images[0]?.url ?? null,
  quantity: v.inventory[0]?.quantity ?? 0,
});

/**
 * The size a scan or typed code means: an exact barcode, else an exact SKU (any case), else the one SKU that equals
 * the code once spaces and dashes are ignored ("bb-001" = "BB 001"). Two SKUs that look the same that way never match.
 */
async function exactVariant(locationId: number, q: string): Promise<HitVariant | null> {
  const sellable = { isActive: true, product: { isActive: true } } as const;
  const direct = await prisma.productVariant.findMany({
    where: { ...sellable, OR: [{ barcode: q }, { sku: { equals: q, mode: "insensitive" } }] },
    include: hitInclude(locationId),
    orderBy: { id: "asc" },
    take: 5,
  });
  const byBarcode = direct.find((v) => v.barcode === q);
  if (byBarcode) return byBarcode;
  const bySku = direct.filter((v) => v.sku.toLowerCase() === q.toLowerCase());
  if (bySku.length === 1) return bySku[0];
  if (bySku.length > 1) return bySku.find((v) => v.sku === q) ?? null;
  const key = q.toUpperCase().replace(/[\s-]/g, "");
  if (key.length < 3) return null;
  const loose = await prisma.$queryRaw<{ id: number }[]>`
    SELECT v.id FROM "ProductVariant" v JOIN "Product" p ON p.id = v."productId"
    WHERE v."isActive" AND p."isActive" AND regexp_replace(upper(v.sku), '[\\s-]', '', 'g') = ${key}
    LIMIT 2`;
  if (loose.length !== 1) return null;
  return prisma.productVariant.findUnique({ where: { id: loose[0].id }, include: hitInclude(locationId) });
}

export async function searchProducts(locationId: number, q: string) {
  await requireShop(prisma, locationId);
  const variants = await prisma.productVariant.findMany({
    where: {
      isActive: true,
      product: { isActive: true },
      OR: [
        { barcode: q },
        { sku: { contains: q, mode: "insensitive" } },
        { product: { name: { contains: q, mode: "insensitive" } } },
      ],
    },
    include: hitInclude(locationId),
    orderBy: [{ product: { name: "asc" } }, { sortOrder: "asc" }],
    take: 30,
  });
  const exact = await exactVariant(locationId, q);
  // The exact size comes first even when the name/SKU search had more than a page of other hits.
  const items = (exact ? [exact, ...variants.filter((v) => v.id !== exact.id)] : variants).slice(0, 30).map(toHit);
  return { items, exactVariantId: exact?.id ?? null };
}

export async function listFavourites(locationId: number) {
  await requireShop(prisma, locationId);
  const rows = await prisma.posFavourite.findMany({
    where: { locationId, variant: { isActive: true, product: { isActive: true } } },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    include: { variant: { include: hitInclude(locationId) } },
  });
  return { items: rows.map((r) => toHit(r.variant)) };
}

/** Replaces the shop's quick items with `variantIds`, in that order. */
export async function setFavourites(locationId: number, variantIds: number[]) {
  await prisma.$transaction(async (tx) => {
    await requireShop(tx, locationId);
    const found = await tx.productVariant.count({ where: { id: { in: variantIds } } });
    if (found !== variantIds.length) throw new HttpError(400, "A quick item is not a known product");
    await tx.posFavourite.deleteMany({ where: { locationId } });
    await tx.posFavourite.createMany({ data: variantIds.map((variantId, sortOrder) => ({ locationId, variantId, sortOrder })) });
  });
  return listFavourites(locationId);
}

/**
 * The customer with their last 3 paid bills (any channel) and spend after POS refunds. `billsSince` hides older bills
 * from the recent list (STAFF and STORE_STAFF see the last 7 days only); the totals still cover everything.
 */
export async function findCustomer(phone: string, billsSince?: Date) {
  const customer = await prisma.customer.findUnique({ where: { phone }, select: { id: true, name: true, phone: true } });
  if (!customer) return null;
  const paid = { customerId: customer.id, paidAt: { not: null } } satisfies Prisma.OrderWhereInput;
  const [recent, spend, refunds, shopVisits, lastShop] = await Promise.all([
    prisma.order.findMany({
      where: { ...paid, ...(billsSince && { createdAt: { gte: billsSince } }) },
      orderBy: { createdAt: "desc" },
      take: 3,
      select: { orderNo: true, createdAt: true, total: true, channel: true },
    }),
    prisma.order.aggregate({ where: paid, _sum: { total: true }, _count: true }),
    prisma.posReturn.aggregate({ where: { order: { customerId: customer.id } }, _sum: { refundAmount: true } }),
    prisma.order.count({ where: { ...paid, channel: "POS" } }),
    prisma.posSale.findFirst({
      where: { order: paid },
      orderBy: { order: { createdAt: "desc" } },
      select: { order: { select: { createdAt: true } }, location: { select: { name: true } } },
    }),
  ]);
  return {
    ...customer,
    billCount: spend._count,
    /** Paid shop bills (one per visit) and paid website orders, counted apart. */
    shopVisits,
    onlineOrders: spend._count - shopVisits,
    lastVisit: lastShop ? { at: lastShop.order.createdAt, shop: lastShop.location.name } : null,
    /** Everything paid, shop and website, less refunds on returns. */
    totalSpend: (spend._sum.total ?? 0) - (refunds._sum.refundAmount ?? 0),
    recent,
    /** Boon Credits balance and the soonest expiry. */
    credits: await creditSummary(customer.id),
  };
}

// ---- Sales ----

/**
 * Prices and records one bill inside `tx`. `creditAvailable` is returned goods' value from an exchange; it pays for the
 * bill first and the payments must cover the rest exactly. Caps for STAFF are enforced here, never on the client.
 */
/**
 * Checks and prices a bill without writing it: lines, discount and its approval, Boon Credits, round-off and payments.
 * Shared by new bills and bill edits so both follow the same rules. Upserts the customer row only.
 */
async function priceSale(tx: Tx, body: SaleBody, staff: Staff, approver: Approver | null, creditAvailable: number) {
  const shop = await requireShop(tx, body.locationId);
  if (!shop.billPrefix) {
    throw new HttpError(400, `${shop.name} has no bill number prefix yet. Ask the owner to set it on the Locations page.`);
  }
  const assistant = await resolveAssistant(tx, body.assistedById);
  const settings = await posSettings(tx);
  const ids = [...new Set(body.lines.map((l) => l.variantId))];
  const variants = await tx.productVariant.findMany({
    where: { id: { in: ids } },
    include: { product: { select: { id: true, name: true, isActive: true } } },
  });
  const byId = new Map(variants.map((v) => [v.id, v]));

  const items = body.lines.map((line) => {
    const v = byId.get(line.variantId);
    if (!v || !v.isActive || !v.product.isActive) throw new HttpError(409, "A product in the bill is not available");
    // A line starts at MRP; the biller may lower it to the selling price, never below it nor above MRP.
    // Without an MRP above the selling price, the price is fixed at the selling price.
    const mrp = v.mrp > v.price ? v.mrp : v.price;
    const price = line.unitPrice ?? mrp;
    if (price < v.price || price > mrp) {
      const range = mrp > v.price ? `between ${rupees(v.price)} and ${rupees(mrp)}` : `${rupees(v.price)}`;
      throw new HttpError(400, `Price of ${v.sku} must be ${range}`);
    }
    return {
      variantId: v.id,
      productId: v.product.id,
      productName: v.product.name,
      variantLabel: v.label,
      sku: v.sku,
      price,
      mrp: v.mrp,
      qty: line.qty,
      // Discount off MRP per unit, so a return values the units at MRP and can take back the whole saving.
      lineDiscount: mrp - price,
    };
  });

  const subtotal = items.reduce((sum, i) => sum + i.price * i.qty, 0);
  const d = body.discount;
  const discount = !d ? 0 : d.type === "FLAT" ? d.value : Math.round((subtotal * d.value) / 100);
  if (discount > subtotal) throw new HttpError(400, "Discount cannot be more than the bill");
  // A bill that uses Boon Credits takes no discount at all: every line at MRP and no bill discount.
  if ((body.credits ?? 0) > 0 && (discount > 0 || items.some((i) => i.lineDiscount > 0))) {
    throw new HttpError(400, "Boon Credits cannot be used with discounts. Remove the item and bill discounts, or do not use credits.");
  }
  const overBill = discount * 100 > subtotal * settings.maxBillDiscountPct;

  const needsApproval = !hasFullAccess(staff.role) && overBill;
  if (needsApproval && !approver) {
    throw new HttpError(
      403,
      `Bill discounts above ${settings.maxBillDiscountPct}% need owner approval`,
      { needsApproval: true },
    );
  }

  // Boon Credits: only for a real customer, on a bill of Rs 2000+ (after discounts, before credits), checked against
  // the locked balance. They come off before round-off, and credits are then earned on what is left to pay.
  const credits = body.credits ?? 0;
  if (credits > 0) {
    if (!body.customer || body.customer.phone === WALK_IN_PHONE) throw new HttpError(400, "Boon Credits need the customer's phone number");
    const holder = await tx.customer.findUnique({ where: { phone: body.customer.phone }, select: { id: true } });
    const usable = holder ? maxRedeemable(await lockedBalance(tx, holder.id), subtotal - discount) : 0;
    if (credits > usable) {
      throw new HttpError(409, usable === 0 ? "Boon Credits can be used only on bills of ₹2000 or more, up to the balance" : `At most ${usable} Boon Credits can be used on this bill`, { usableCredits: usable });
    }
  }
  const creditDiscount = credits * CREDIT_VALUE;
  const payable = subtotal - discount - creditDiscount;
  const roundOff = roundOffFor(payable, settings.roundOff);
  const total = payable + roundOff;
  const credit = Math.min(creditAvailable, total);
  const due = total - credit;

  const paid = body.payments.reduce((sum, p) => sum + p.amount, 0);
  if (paid !== due) throw new HttpError(400, "Payments must add up to the bill total", { total, due, paid });
  const cash = body.payments.filter((p) => p.method === "CASH").reduce((sum, p) => sum + p.amount, 0);
  const cashTendered = body.cashTendered ?? cash;
  if (cash === 0 && cashTendered > 0) throw new HttpError(400, "Cash tendered given without a cash payment");
  if (cashTendered < cash) throw new HttpError(400, "Cash tendered is less than the cash payment");

  const customer = body.customer
    ? await tx.customer.upsert({
        where: { phone: body.customer.phone },
        create: { phone: body.customer.phone, name: body.customer.name ?? "Shop customer" },
        update: {},
      })
    : await tx.customer.upsert({
        where: { phone: WALK_IN_PHONE },
        create: { phone: WALK_IN_PHONE, name: WALK_IN_NAME },
        update: {},
      });

  const approvedBy = needsApproval ? approver : null;
  return { shop, billPrefix: shop.billPrefix, assistant, items, subtotal, discount, credits, creditDiscount, roundOff, total, credit, cash, cashTendered, customer, approvedBy };
}

async function saleInTx(
  tx: Tx,
  body: SaleBody,
  staff: Staff,
  approver: Approver | null,
  ip: string | null,
  creditAvailable = 0,
) {
  const { shop, billPrefix, assistant, items, subtotal, discount, credits, creditDiscount, roundOff, total, credit, cash, cashTendered, customer, approvedBy } =
    await priceSale(tx, body, staff, approver, creditAvailable);
  const orderNo = posBillNo(billPrefix, await nextNumber(tx, posBillKey(shop.id)));
  const now = new Date();
  const cashierCode = await staffCodeOf(tx, staff.id);
  const order = await tx.order.create({
    data: {
      orderNo,
      customerId: customer.id,
      channel: "POS",
      status: "DELIVERED",
      shipName: body.customer?.name ?? customer.name,
      // Looked up by phone just above, so it always has one; the fallback only satisfies the nullable column type.
      shipPhone: customer.phone ?? body.customer?.phone ?? WALK_IN_PHONE,
      shipLine1: shop.address ? `${shop.name}, ${shop.address}` : shop.name,
      shipCity: "",
      shipState: "",
      shipPincode: "",
      subtotal,
      discount,
      total,
      creditsRedeemed: credits,
      creditDiscount,
      paidAt: now,
      items: { create: items },
      payments: {
        create: body.payments.map((p, i) => ({
          provider: "POS" as const,
          providerOrderId: `${orderNo}-${i + 1}`,
          status: "SUCCESS" as const,
          amount: p.amount,
          method: p.method,
          reference: p.reference ?? null,
        })),
      },
      events: { create: { status: "DELIVERED" } },
      posSale: {
        create: {
          locationId: shop.id,
          cashierId: staff.id,
          cashierName: staff.name,
          cashierCode,
          cashTendered,
          changeGiven: cashTendered - cash,
          roundOff,
          exchangeCredit: credit,
          approverId: approvedBy?.id ?? null,
          approverName: approvedBy?.name ?? null,
          assistedById: assistant?.id ?? null,
          assistedByName: assistant?.name ?? null,
          assistedByCode: assistant?.staffCode ?? null,
        },
      },
    },
  });

  if (approvedBy) {
    await tx.auditLog.create({
      data: {
        actorId: approvedBy.id,
        action: "pos.discount_approved",
        targetType: "Order",
        targetId: orderNo,
        fields: ["billDiscount"],
        ip,
      },
    });
  }

  // Walk-in bills neither spend nor earn credits.
  const creditsEarned = body.customer && customer.phone !== WALK_IN_PHONE ? await settleCredits(tx, customer.id, order.id, credits, now) : 0;

  for (const item of items) {
    await applyStockChange(tx, {
      variantId: item.variantId,
      locationId: shop.id,
      delta: -item.qty,
      reason: "POS_SALE",
      refType: "ORDER",
      refId: order.id,
      userId: staff.id,
      // Stock was just imported and is not yet trusted: the till bills what the shop hands over, even below zero.
      allowNegative: true,
    });
  }
  return {
    orderId: order.id,
    orderNo,
    total,
    roundOff,
    credit,
    changeGiven: cashTendered - cash,
    approverName: approvedBy?.name ?? null,
    creditsRedeemed: credits,
    creditsEarned,
  };
}

async function settleCredits(tx: Tx, customerId: number, orderId: number, redeem: number, now: Date) {
  await redeemCredits(tx, { customerId, orderId, credits: redeem }, now);
  return earnCredits(tx, orderId, now);
}

export async function createSale(body: SaleBody, staff: Staff, ip: string | null = null) {
  // argon2 runs before the transaction so a slow hash never holds row locks.
  const approver = body.approval ? await verifyApprover(body.approval) : null;
  const sale = await prisma.$transaction((tx) => saleInTx(tx, body, staff, approver, ip));
  return {
    orderNo: sale.orderNo,
    total: sale.total,
    roundOff: sale.roundOff,
    changeGiven: sale.changeGiven,
    approverName: sale.approverName,
    creditsRedeemed: sale.creditsRedeemed,
    creditsEarned: sale.creditsEarned,
  };
}

// ---- Bill edits ----

type EditableSale = { status: OrderStatus; createdAt: Date; returnCount: number; exchangeCredit: number };

/** Why a bill cannot be edited, or null when it can. */
export function saleEditBlock(s: EditableSale) {
  if (s.status !== "DELIVERED") return "Cancelled bills cannot be edited";
  if (s.returnCount > 0) return "This bill has a return or exchange against it and can no longer be edited";
  if (s.exchangeCredit > 0) return "Exchange bills cannot be edited";
  return null;
}

/** Whether a bill can still be edited (no time limit; only status, returns and exchanges block it). */
const saleEditable = (s: EditableSale) => saleEditBlock(s) === null;

/** The billing staff picked on an edit: an active, real staff account. */
async function resolveCashier(tx: Tx, id: number) {
  const user = await tx.user.findFirst({ where: { id, ...assistableStaff }, select: { id: true, name: true, staffCode: true } });
  if (!user) throw new HttpError(400, "Billed by must be an active staff member");
  return user;
}

const editInclude = {
  customer: { select: { name: true, phone: true } },
  items: { orderBy: { id: "asc" } },
  payments: { orderBy: { id: "asc" } },
  posSale: true,
  _count: { select: { posReturns: true } },
} satisfies Prisma.OrderInclude;
type EditOrder = Prisma.OrderGetPayload<{ include: typeof editInclude }>;

/** What the PosEdit row keeps of a bill, before and after. */
const saleSnapshot = (o: EditOrder) => ({
  customer: o.customer.phone === WALK_IN_PHONE ? null : { phone: o.customer.phone, name: o.customer.name },
  items: o.items.map((i) => ({ variantId: i.variantId, sku: i.sku, productName: i.productName, variantLabel: i.variantLabel, price: i.price, qty: i.qty })),
  payments: o.payments.map((p) => ({ method: p.method, amount: p.amount, reference: p.reference })),
  subtotal: o.subtotal,
  discount: o.discount,
  total: o.total,
  creditsRedeemed: o.creditsRedeemed,
  creditsEarned: o.creditsEarned,
  roundOff: o.posSale?.roundOff ?? 0,
  cashTendered: o.posSale?.cashTendered ?? 0,
  cashierName: o.posSale?.cashierName ?? null,
  assistedByName: o.posSale?.assistedByName ?? null,
  approverName: o.posSale?.approverName ?? null,
});

/**
 * Rewrites a POS bill (no time limit): lines, payments, customer, discount and staff. Priced by the same rules as
 * a new bill. Stock moves by the difference per product at the bill's shop, the credits it used go back before the new
 * amount is taken, what it earns is reset to the new total, and the before/after values go into PosEdit. Same number.
 */
export async function editSale(orderNo: string, body: EditSaleBody, staff: Staff, ip: string | null = null, now = new Date()) {
  const approver = body.approval ? await verifyApprover(body.approval) : null;
  return prisma.$transaction(async (tx) => {
    const found = await tx.order.findUnique({ where: { orderNo }, select: { id: true, channel: true } });
    if (!found || found.channel !== "POS") throw new HttpError(404, "Sale not found");
    // Lock the order row so an edit and a return (or two edits) cannot interleave.
    await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${found.id} FOR UPDATE`;
    const order = await tx.order.findUniqueOrThrow({ where: { id: found.id }, include: editInclude });
    const sale = order.posSale;
    if (!sale) throw new HttpError(404, "Sale not found");
    const blocked = saleEditBlock(
      { status: order.status, createdAt: order.createdAt, returnCount: order._count.posReturns, exchangeCredit: sale.exchangeCredit },
    );
    if (blocked) throw new HttpError(409, blocked);
    if (order.items.some((i) => i.variantId === null)) throw new HttpError(409, "A product on this bill was deleted, so the bill can no longer be edited");

    // Credits this bill used go back first, so the edited bill can use them again. What it earned goes too, so it can
    // never spend its own credits; the new amount is earned again below.
    await restoreRedeemed(tx, order.id);
    await resetEarned(tx, order.id, 0, now);
    const { cashierId, ...saleFields } = body;
    const priced = await priceSale(tx, { ...saleFields, locationId: sale.locationId }, staff, approver, 0);
    const cashier =
      cashierId && cashierId !== sale.cashierId
        ? await resolveCashier(tx, cashierId)
        : { id: sale.cashierId, name: sale.cashierName, staffCode: sale.cashierCode ?? (await staffCodeOf(tx, sale.cashierId)) };

    await tx.orderItem.deleteMany({ where: { orderId: order.id } });
    await tx.payment.deleteMany({ where: { orderId: order.id } });
    await tx.order.update({
      where: { id: order.id },
      data: {
        customerId: priced.customer.id,
        shipName: body.customer?.name ?? priced.customer.name,
        shipPhone: priced.customer.phone ?? body.customer?.phone ?? WALK_IN_PHONE,
        subtotal: priced.subtotal,
        discount: priced.discount,
        total: priced.total,
        creditsRedeemed: priced.credits,
        creditDiscount: priced.creditDiscount,
        items: { create: priced.items },
        payments: {
          create: body.payments.map((p, i) => ({
            provider: "POS" as const,
            providerOrderId: `${orderNo}-${i + 1}`,
            status: "SUCCESS" as const,
            amount: p.amount,
            method: p.method,
            reference: p.reference ?? null,
          })),
        },
        posSale: {
          update: {
            cashierId: cashier.id,
            cashierName: cashier.name,
            cashierCode: cashier.staffCode,
            cashTendered: priced.cashTendered,
            changeGiven: priced.cashTendered - priced.cash,
            roundOff: priced.roundOff,
            approverId: priced.approvedBy?.id ?? null,
            approverName: priced.approvedBy?.name ?? null,
            assistedById: priced.assistant?.id ?? null,
            assistedByName: priced.assistant?.name ?? null,
            assistedByCode: priced.assistant?.staffCode ?? null,
            editedAt: now,
            editedByName: staff.name,
          },
        },
      },
    });

    if (priced.approvedBy) {
      await tx.auditLog.create({
        data: { actorId: priced.approvedBy.id, action: "pos.discount_approved", targetType: "Order", targetId: orderNo, fields: ["billDiscount"], ip },
      });
    }

    // Walk-in bills neither spend nor earn credits.
    const walkIn = !body.customer || priced.customer.phone === WALK_IN_PHONE;
    if (!walkIn) await redeemCredits(tx, { customerId: priced.customer.id, orderId: order.id, credits: priced.credits }, now);
    const creditsEarned = await resetEarned(tx, order.id, walkIn ? 0 : creditsEarnedFor(priced.total), now);

    // Stock: only the difference per product moves. More units sell as on a new bill (may go below zero); fewer go back.
    const qtyBy = (lines: { variantId: number | null; qty: number }[]) => {
      const m = new Map<number, number>();
      for (const l of lines) if (l.variantId !== null) m.set(l.variantId, (m.get(l.variantId) ?? 0) + l.qty);
      return m;
    };
    const oldQty = qtyBy(order.items);
    const newQty = qtyBy(priced.items);
    for (const variantId of new Set([...oldQty.keys(), ...newQty.keys()])) {
      const sold = (newQty.get(variantId) ?? 0) - (oldQty.get(variantId) ?? 0);
      if (sold === 0) continue;
      await applyStockChange(tx, {
        variantId,
        locationId: sale.locationId,
        delta: -sold,
        reason: sold > 0 ? "POS_SALE" : "POS_SALE_EDIT",
        refType: "ORDER",
        refId: order.id,
        userId: staff.id,
        allowNegative: true,
      });
    }

    const after = await tx.order.findUniqueOrThrow({ where: { id: order.id }, include: editInclude });
    const edit = await tx.posEdit.create({
      data: {
        kind: "SALE",
        locationId: sale.locationId,
        orderId: order.id,
        orderNo,
        editedById: staff.id,
        editedByName: staff.name,
        before: saleSnapshot(order),
        after: saleSnapshot(after),
      },
    });
    return {
      orderNo,
      total: priced.total,
      roundOff: priced.roundOff,
      changeGiven: priced.cashTendered - priced.cash,
      approverName: priced.approvedBy?.name ?? null,
      creditsRedeemed: priced.credits,
      creditsEarned,
      editId: edit.id,
    };
  });
}

/** A bill as the edit screen loads it: the lines as product hits with their qty and charged price, and the rest. */
export async function saleForEdit(orderNo: string) {
  const order = await prisma.order.findUnique({ where: { orderNo }, include: editInclude });
  if (!order || order.channel !== "POS" || !order.posSale) throw new HttpError(404, "Sale not found");
  const sale = order.posSale;
  const blocked = saleEditBlock({ status: order.status, createdAt: order.createdAt, returnCount: order._count.posReturns, exchangeCredit: sale.exchangeCredit });
  const ids = order.items.flatMap((i) => (i.variantId === null ? [] : [i.variantId]));
  const variants = await prisma.productVariant.findMany({ where: { id: { in: ids } }, include: hitInclude(sale.locationId) });
  const byId = new Map(variants.map((v) => [v.id, v]));
  return {
    orderNo,
    createdAt: order.createdAt,
    editable: !blocked,
    blockedReason: blocked,
    /** The bill's IST day is already closed: the saved close stays as it was, the live day report follows the edit. */
    dayClosed: !!(await prisma.posDayClose.findUnique({ where: { locationId_day: { locationId: sale.locationId, day: istYmd(order.createdAt) } }, select: { id: true } })),
    lines: order.items.flatMap((i) => {
      const v = i.variantId === null ? undefined : byId.get(i.variantId);
      return v ? [{ ...toHit(v), qty: i.qty, unitPrice: i.price }] : [];
    }),
    discount: order.discount,
    customer: order.customer.phone === WALK_IN_PHONE ? null : order.customer,
    creditsRedeemed: order.creditsRedeemed,
    creditsEarned: order.creditsEarned,
    payments: order.payments.map((p) => ({ method: p.method, amount: p.amount, reference: p.reference })),
    cashTendered: sale.cashTendered,
    cashierId: sale.cashierId,
    cashierName: sale.cashierName,
    assistedById: sale.assistedById,
  };
}

const receiptInclude = {
  customer: { select: { name: true, phone: true } },
  items: { orderBy: { id: "asc" }, include: { posReturnItems: { select: { qty: true } } } },
  payments: { orderBy: { id: "asc" }, select: { method: true, amount: true, reference: true } },
  posSale: { include: { location: { select: shopSelect } } },
  posReturns: {
    orderBy: { id: "asc" },
    include: { items: { select: { orderItemId: true, qty: true, amount: true, discountShare: true, condition: true } } },
  },
} satisfies Prisma.OrderInclude;

type ReceiptOrder = Prisma.OrderGetPayload<{ include: typeof receiptInclude }>;

/** The return an exchange bill was settled against, as its bill shows it. */
type ExchangeReturn = {
  number: string;
  refundAmount: number;
  discountTakenBack: number;
  roundOff: number;
  exchangeAmount: number;
  items: { condition: "RESTOCK" | "DAMAGED" }[];
};

/** Items damaged when bought: the only returns whose unused part is paid back (in cash). */
const isDamagedReturn = (r: Pick<ExchangeReturn, "items">) => r.items.length > 0 && r.items.every((i) => i.condition === "DAMAGED");

/** Return value is the price of the returned units before discounts; refundAmount is what was paid for them. */
const returnValueOf = (r: Pick<ExchangeReturn, "refundAmount" | "discountTakenBack" | "roundOff">) => r.refundAmount + r.discountTakenBack - r.roundOff;

type BillCodes = { cashierCode: string | null; assistedByCode: string | null };

function toReceipt(order: ReceiptOrder, brand: string, exchange: ExchangeReturn | null, creditBalance: number | null, codes: BillCodes) {
  const sale = order.posSale!;
  const walkIn = order.customer.phone === WALK_IN_PHONE;
  return {
    brand,
    orderNo: order.orderNo,
    createdAt: order.createdAt,
    /** Last IST day staff may take a return or exchange on this bill (owners: any day). */
    returnBy: lastReturnDay(order.createdAt),
    shop: sale.location,
    cashierName: sale.cashierName,
    assistedByName: sale.assistedByName,
    /** Staff codes for the "Billed:" line: as stored at billing, else the account's code now; null falls back to initials. */
    ...codes,
    approverName: sale.approverName,
    /** Last edit (null when never edited) and whether it can be edited now. */
    editedAt: sale.editedAt,
    editedByName: sale.editedByName,
    editable: saleEditable({ status: order.status, createdAt: order.createdAt, returnCount: order.posReturns.length, exchangeCredit: sale.exchangeCredit }),
    customer: walkIn ? null : order.customer,
    items: order.items.map((i) => ({
      id: i.id,
      productName: i.productName,
      variantLabel: i.variantLabel,
      sku: i.sku,
      price: i.price,
      mrp: i.mrp,
      qty: i.qty,
      lineDiscount: i.lineDiscount,
      returnedQty: i.posReturnItems.reduce((sum, r) => sum + r.qty, 0),
    })),
    subtotal: order.subtotal,
    discount: order.discount,
    roundOff: sale.roundOff,
    total: order.total,
    exchangeCredit: sale.exchangeCredit,
    /** Boon Credits: used on this bill (and the paise they took off), earned by it now, and the customer's balance. */
    creditsRedeemed: order.creditsRedeemed,
    creditDiscount: order.creditDiscount,
    creditsEarned: order.creditsEarned,
    creditBalance: walkIn ? null : creditBalance,
    exchangedFrom: exchange?.number ?? null,
    /** Exchange bills: the return applied to this bill. netReturn is what was paid for the returned units. */
    exchangeReturn: exchange && {
      returnValue: returnValueOf(exchange),
      discountTakenBack: exchange.discountTakenBack,
      roundOff: exchange.roundOff,
      netReturn: exchange.refundAmount,
      /** Part of the return the new bill did not use, paid back in cash (damaged-when-bought returns only). */
      damagedRefund: isDamagedReturn(exchange) ? exchange.refundAmount - exchange.exchangeAmount : 0,
    },
    payments: order.payments,
    cashTendered: sale.cashTendered,
    changeGiven: sale.changeGiven,
    returns: order.posReturns.map((r) => ({
      number: r.number,
      createdAt: r.createdAt,
      refundMethod: r.refundMethod,
      refundAmount: r.refundAmount,
      returnValue: returnValueOf(r),
      discountTakenBack: r.discountTakenBack,
      roundOff: r.roundOff,
      exchangeAmount: r.exchangeAmount,
      damaged: isDamagedReturn(r),
      refundReference: r.refundReference,
      reason: r.reason,
      items: r.items,
    })),
  };
}

async function brandName() {
  return (await prisma.setting.findUnique({ where: { key: "shopName" } }))?.value || "Boon Baby";
}

/** The shop a POS sale was rung up at and when; 404 when there is no such sale. */
export async function saleRef(orderNo: string) {
  const sale = await prisma.posSale.findFirst({
    where: { order: { orderNo, channel: "POS" } },
    select: { locationId: true, order: { select: { createdAt: true } } },
  });
  if (!sale) throw new HttpError(404, "Sale not found");
  return { locationId: sale.locationId, createdAt: sale.order.createdAt };
}

/** STAFF and STORE_STAFF take returns and exchanges up to this many IST calendar days after the sale day; owners have no limit. */
export const RETURN_DAYS = 3;

/** The last IST day (YYYY-MM-DD) a limited role may take a return on a bill sold at `soldAt`: sale day + 3. */
export function lastReturnDay(soldAt: Date) {
  return istYmd(new Date(istDayStart(soldAt).getTime() + RETURN_DAYS * DAY_MS));
}

/** Days of POS bills STAFF and STORE_STAFF may see: today (IST) and the 6 calendar days before. */
export const LIMITED_SALES_DAYS = 7;

/** The IST days a limited role may see bills for, as YYYY-MM-DD; IST has no daylight saving, so 24h steps are exact. */
export function limitedSalesWindow(now = new Date()) {
  const first = istYmd(new Date(now.getTime() - (LIMITED_SALES_DAYS - 1) * DAY_MS));
  return { first, last: istYmd(now), start: istDateStart(first) };
}

/** Bills from before codes were stored fall back to the staff member's code now, looked up by id. */
async function billCodes(sale: { cashierId: number; cashierCode: string | null; assistedById: number | null; assistedByCode: string | null }): Promise<BillCodes> {
  const missing = [sale.cashierCode ? null : sale.cashierId, sale.assistedByCode || !sale.assistedById ? null : sale.assistedById].filter((id) => id !== null);
  const users = missing.length ? await prisma.user.findMany({ where: { id: { in: missing } }, select: { id: true, staffCode: true } }) : [];
  const now = (id: number | null) => users.find((u) => u.id === id)?.staffCode ?? null;
  return {
    cashierCode: sale.cashierCode ?? now(sale.cashierId),
    assistedByCode: sale.assistedById ? (sale.assistedByCode ?? now(sale.assistedById)) : null,
  };
}

export async function getReceipt(orderNo: string) {
  const order = await prisma.order.findUnique({ where: { orderNo }, include: receiptInclude });
  if (!order || order.channel !== "POS" || !order.posSale) throw new HttpError(404, "Sale not found");
  const from = order.posSale.exchangeCredit
    ? await prisma.posReturn.findFirst({
        where: { exchangeOrderId: order.id },
        select: {
          number: true,
          refundAmount: true,
          discountTakenBack: true,
          roundOff: true,
          exchangeAmount: true,
          items: { select: { condition: true } },
        },
      })
    : null;
  const creditBalance = order.customer.phone === WALK_IN_PHONE ? null : (await creditSummary(order.customerId)).balance;
  return toReceipt(order, await brandName(), from, creditBalance, await billCodes(order.posSale));
}

export async function listSales({ locationId, day, q, method, returned }: SalesQuery) {
  const where: Prisma.OrderWhereInput = {
    channel: "POS",
    posSale: { locationId },
    createdAt: dayRange(day ?? istYmd()),
    ...(method && { payments: { some: { method } } }),
    ...(returned && { posReturns: { some: {} } }),
    ...(q
      ? {
          OR: [
            { orderNo: { contains: q, mode: "insensitive" } },
            // Only digit-like searches match phone numbers, so "POSB1-0001" does not match phones containing 0001.
            ...(/^[\d\s+-]{4,}$/.test(q) ? [{ customer: { phone: { contains: q.replace(/\D/g, "").slice(-10) } } }] : []),
          ],
        }
      : {}),
  };
  const orders = await prisma.order.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 200,
    include: {
      customer: { select: { name: true, phone: true } },
      payments: { select: { method: true, amount: true } },
      posReturns: { select: { refundAmount: true } },
      posSale: { select: { cashierName: true, assistedByName: true, exchangeCredit: true, editedAt: true, editedByName: true } },
      _count: { select: { items: true } },
    },
  });
  return {
    items: orders.map((o) => ({
      orderNo: o.orderNo,
      createdAt: o.createdAt,
      total: o.total,
      cashierName: o.posSale?.cashierName ?? null,
      assistedByName: o.posSale?.assistedByName ?? null,
      itemCount: o._count.items,
      customer: o.customer.phone === WALK_IN_PHONE ? null : o.customer,
      methods: [...new Set(o.payments.map((p) => p.method).filter((m) => m !== null))],
      refunded: o.posReturns.reduce((sum, r) => sum + r.refundAmount, 0),
      editedAt: o.posSale?.editedAt ?? null,
      editedByName: o.posSale?.editedByName ?? null,
      editable: saleEditable({ status: o.status, createdAt: o.createdAt, returnCount: o.posReturns.length, exchangeCredit: o.posSale?.exchangeCredit ?? 0 }),
    })),
  };
}

// ---- Returns and exchanges ----

type DiscountLine = { id: number; price: number; qty: number; lineDiscount: number };

/**
 * The bill discount shared out across the lines in proportion to their value after line discounts (price x qty), in
 * whole paise. Largest remainder, so the shares add up to exactly `discount`; ties go to the lower line id.
 */
export function billDiscountShares(lines: DiscountLine[], discount: number) {
  const base = lines.reduce((sum, l) => sum + l.price * l.qty, 0);
  const shares = new Map(lines.map((l) => [l.id, 0]));
  if (base === 0 || discount <= 0) return shares;
  const parts = lines.map((l) => {
    const raw = discount * l.price * l.qty;
    return { id: l.id, share: Math.floor(raw / base), rest: raw % base };
  });
  let left = discount - parts.reduce((sum, p) => sum + p.share, 0);
  for (const p of [...parts].sort((a, b) => b.rest - a.rest || a.id - b.id)) {
    if (left <= 0) break;
    p.share += 1;
    left -= 1;
  }
  for (const p of parts) shares.set(p.id, p.share);
  return shares;
}

/**
 * Discount of a bill still left to take back on a return: the line discounts on every unit plus the bill discount,
 * less what earlier returns took back. Never below zero.
 */
export function discountLeft(
  items: Pick<DiscountLine, "qty" | "lineDiscount">[],
  billDiscount: number,
  returns: { discountTakenBack: number }[],
) {
  const given = items.reduce((sum, i) => sum + i.lineDiscount * i.qty, 0) + billDiscount;
  return Math.max(0, given - returns.reduce((sum, r) => sum + r.discountTakenBack, 0));
}

/**
 * Records a return inside `tx`. Unused items are RESTOCK lines and go back to the shop stock; a return ticked as
 * damaged when bought records every line DAMAGED, which is never restocked.
 */
async function returnInTx(tx: Tx, orderNo: string, body: ReturnBody, staff: Staff) {
  const found = await tx.order.findUnique({ where: { orderNo }, select: { id: true, channel: true } });
  if (!found || found.channel !== "POS") throw new HttpError(404, "Sale not found");
  // Lock the order row so two returns against the same sale cannot both pass the quantity check.
  await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${found.id} FOR UPDATE`;
  const order = await tx.order.findUniqueOrThrow({
    where: { id: found.id },
    include: {
      posSale: { select: { locationId: true } },
      items: { include: { posReturnItems: { select: { qty: true } } } },
      posReturns: { select: { refundAmount: true, discountTakenBack: true } },
    },
  });
  if (!order.posSale) throw new HttpError(404, "Sale not found");
  const locationId = order.posSale.locationId;
  const lastDay = lastReturnDay(order.createdAt);
  if (!hasFullAccess(staff.role) && istYmd() > lastDay) {
    throw new HttpError(403, `Returns and exchanges are accepted only within ${RETURN_DAYS} days of the sale. The last day for this bill was ${lastDay}.`);
  }

  const remaining = new Map(
    order.items.map((i) => [i.id, i.qty - i.posReturnItems.reduce((sum, r) => sum + r.qty, 0)]),
  );
  const wanted = new Map<number, number>();
  const groups = new Map<string, { orderItemId: number; condition: "RESTOCK" | "DAMAGED"; qty: number }>();
  const condition = body.damaged ? "DAMAGED" : "RESTOCK";
  for (const line of body.lines) {
    wanted.set(line.orderItemId, (wanted.get(line.orderItemId) ?? 0) + line.qty);
    const key = `${line.orderItemId}:${condition}`;
    const group = groups.get(key) ?? { orderItemId: line.orderItemId, condition, qty: 0 };
    group.qty += line.qty;
    groups.set(key, group);
  }
  for (const [orderItemId, qty] of wanted) {
    const item = order.items.find((i) => i.id === orderItemId);
    if (!item) throw new HttpError(400, "A returned line is not on this sale");
    if (qty > (remaining.get(orderItemId) ?? 0)) {
      throw new HttpError(409, `Only ${remaining.get(orderItemId)} of ${item.sku} can still be returned`);
    }
  }

  // Worked out from the stored sale, never from the till: the return value is the price before discounts. The cashier
  // chooses how much of the bill's discount to take back from it, up to what is left of the discount given.
  // Credits used on the bill count as bill discount here, so the refund is never more than was paid for the units.
  const lines = [...groups.values()].map(({ orderItemId, condition, qty }) => {
    const item = order.items.find((i) => i.id === orderItemId)!;
    if (condition === "RESTOCK" && item.variantId === null) {
      throw new HttpError(409, `${item.sku} no longer exists and cannot be restocked`);
    }
    return { orderItemId, variantId: item.variantId, condition, qty, value: (item.price + item.lineDiscount) * qty, discountShare: 0, amount: 0 };
  });
  const returnValue = lines.reduce((sum, l) => sum + l.value, 0);
  const left = discountLeft(order.items, order.discount + order.creditDiscount, order.posReturns);
  if (body.discountTakeBack > left) {
    throw new HttpError(409, `Only ${rupees(left)} of this bill's discount is left to take back`);
  }
  if (body.discountTakeBack > returnValue) {
    throw new HttpError(400, "The discount taken back is more than the returned items are worth");
  }

  const refundedBefore = order.posReturns.reduce((sum, r) => sum + r.refundAmount, 0);
  const refundable = order.total - refundedBefore;
  const returnsAll = [...remaining].every(([id, left]) => left === (wanted.get(id) ?? 0));
  let discountTakenBack = body.discountTakeBack;
  let refundAmount = returnValue - discountTakenBack;
  if (refundAmount > refundable) {
    // Never pay back more than was paid: the excess is taken back as discount.
    discountTakenBack = returnValue - refundable;
    refundAmount = refundable;
  }
  let roundOff = 0;
  if (returnsAll && refundAmount < refundable) {
    // Returning the last units refunds whatever is left of what was paid, so the refunds add up to exactly that.
    roundOff = refundable - refundAmount;
    refundAmount = refundable;
  }
  const shares = billDiscountShares(
    lines.map((l) => ({ id: l.orderItemId, price: l.value, qty: 1, lineDiscount: 0 })),
    discountTakenBack,
  );
  for (const l of lines) {
    l.discountShare = shares.get(l.orderItemId) ?? 0;
    l.amount = l.value - l.discountShare;
  }
  lines[lines.length - 1].amount += roundOff;

  const number = `POSR-${pad(await nextNumber(tx, "pos-return"))}`;
  const created = await tx.posReturn.create({
    data: {
      number,
      orderId: order.id,
      locationId,
      // Exchange only: any part the new bill does not use is a damaged-item refund, and those are paid in cash.
      refundMethod: "CASH",
      refundAmount,
      discountTakenBack,
      roundOff,
      reason: body.reason ?? null,
      cashierId: staff.id,
      cashierName: staff.name,
      items: {
        create: lines.map((l) => ({
          orderItemId: l.orderItemId,
          qty: l.qty,
          amount: l.amount,
          discountShare: l.discountShare,
          condition: l.condition,
        })),
      },
    },
  });
  for (const line of lines) {
    if (line.condition !== "RESTOCK" || line.variantId === null) continue;
    await applyStockChange(tx, {
      variantId: line.variantId,
      locationId,
      delta: line.qty,
      reason: "POS_RETURN",
      refType: "POS_RETURN",
      refId: created.id,
      userId: staff.id,
    });
  }
  // Credits earned on the bill fall to what the amount still paid would earn (credits it used are not given back).
  await reduceEarned(tx, order.id, creditsEarnedFor(refundable - refundAmount));
  return { id: created.id, number, refundAmount, returnValue, discountTakenBack, roundOff, locationId };
}

export async function createReturn(orderNo: string, body: ReturnBody, staff: Staff) {
  if (!body.damaged) {
    throw new HttpError(400, "Returns are exchange only — no refunds. Add the new items the customer is taking.");
  }
  const { number } = await prisma.$transaction((tx) => returnInTx(tx, orderNo, body, staff));
  return { number, receipt: await getReceipt(orderNo) };
}

/**
 * A return plus a new bill at the same shop, in one transaction. The returned value pays for the new bill first:
 * netPayable is what the customer still pays (sale.payments must equal it); netRefund is paid back in cash, and only
 * for a return ticked as damaged when bought. Otherwise the new bill must use the whole return.
 */
export async function createExchange(orderNo: string, body: ExchangeBody, staff: Staff, ip: string | null = null) {
  const approver = body.sale.approval ? await verifyApprover(body.sale.approval) : null;
  const { ret, sale } = await prisma.$transaction(async (tx) => {
    const ret = await returnInTx(tx, orderNo, body, staff);
    if (body.sale.locationId !== ret.locationId) throw new HttpError(400, "Exchange items at the shop they were sold at");
    const sale = await saleInTx(tx, body.sale, staff, approver, ip, ret.refundAmount);
    if (!body.damaged && sale.credit < ret.refundAmount) {
      throw new HttpError(400, `No refunds — add items worth at least ${rupees(ret.refundAmount - sale.credit)} more`);
    }
    await tx.posReturn.update({ where: { id: ret.id }, data: { exchangeOrderId: sale.orderId, exchangeAmount: sale.credit } });
    return { ret, sale };
  });
  return {
    returnNumber: ret.number,
    orderNo: sale.orderNo,
    returnedValue: ret.refundAmount,
    damaged: body.damaged,
    total: sale.total,
    netPayable: sale.total - sale.credit,
    netRefund: ret.refundAmount - sale.credit,
    changeGiven: sale.changeGiven,
    receipt: await getReceipt(sale.orderNo),
  };
}

// ---- Day open and close ----

async function buildReport(tx: Tx, locationId: number, day: string) {
  const range = dayRange(day);
  // Sequential: queries on one transaction client must not run concurrently.
  const orders = await tx.order.findMany({
    where: { channel: "POS", posSale: { locationId }, createdAt: range },
    select: { subtotal: true, discount: true, total: true, payments: { select: { method: true, amount: true } } },
  });
  const returns = await tx.posReturn.findMany({
    where: { locationId, createdAt: range },
    select: { refundMethod: true, refundAmount: true, exchangeAmount: true },
  });
  const sales = Object.fromEntries(METHODS.map((m) => [m, 0])) as Record<PaymentMethod, number>;
  const refundsBy = { ...sales };
  for (const o of orders) for (const p of o.payments) if (p.method) sales[p.method] += p.amount;
  // Only money paid out counts by method; the exchanged part paid for a new bill instead.
  for (const r of returns) refundsBy[r.refundMethod] += r.refundAmount - r.exchangeAmount;
  const sum = <T>(rows: T[], pick: (row: T) => number) => rows.reduce((s, row) => s + pick(row), 0);
  return {
    locationId,
    day,
    saleCount: orders.length,
    grossSales: sum(orders, (o) => o.subtotal),
    discounts: sum(orders, (o) => o.discount),
    netSales: sum(orders, (o) => o.total),
    cashSales: sales.CASH,
    cardSales: sales.CARD,
    upiSales: sales.UPI,
    returnCount: returns.length,
    refunds: sum(returns, (r) => r.refundAmount),
    cashRefunds: refundsBy.CASH,
    cardRefunds: refundsBy.CARD,
    upiRefunds: refundsBy.UPI,
    cashInDrawer: sales.CASH - refundsBy.CASH,
  };
}

/** Counted cash in paise. */
export const countDenominations = (d: Denominations) =>
  (500 * d["500"] + 200 * d["200"] + 100 * d["100"] + 50 * d["50"] + 20 * d["20"] + 10 * d["10"]) * 100 + d.coins;

/** Bills that count as sold (the same set the ops reports use); cancelled and expired bills are left out. */
const SOLD_STATUSES: OrderStatus[] = ["PAID", "PACKED", "SHIPPED", "DELIVERED"];

export async function dayReport(locationId: number, day = istYmd()) {
  const shop = await requireShop(prisma, locationId);
  if (day < istYmd()) await ensurePastDaysFinal(new Date(), locationId);
  const [report, closeRow, opened, extra, cash, sold, previousClose] = await Promise.all([
    buildReport(prisma, locationId, day),
    prisma.posDayClose.findUnique({
      where: { locationId_day: { locationId, day } },
      include: { saves: { orderBy: [{ savedAt: "desc" }, { id: "desc" }] } },
    }),
    prisma.posDayOpen.findUnique({ where: { locationId_day: { locationId, day } } }),
    prisma.posSale.aggregate({
      where: { locationId, order: { createdAt: dayRange(day) } },
      _sum: { roundOff: true, exchangeCredit: true },
    }),
    dayCash(prisma, locationId, day),
    prisma.order.aggregate({
      where: { channel: "POS", posSale: { locationId }, createdAt: dayRange(day), status: { in: SOLD_STATUSES } },
      _count: true,
      _sum: { total: true },
    }),
    prisma.posDayClose.findFirst({
      where: { locationId, day: { lt: day }, countedCash: { not: null } },
      orderBy: { day: "desc" },
      select: {
        day: true,
        countedCash: true,
        expectedCash: true,
        variance: true,
        denominations: true,
        note: true,
        lastSavedByName: true,
        lastSavedAt: true,
        finalizedAt: true,
      },
    }),
  ]);
  const openingFloat = opened?.openingFloat ?? 0;
  const { saves, ...closed } = closeRow ?? { saves: [] };
  return {
    shop,
    brand: await brandName(),
    report: {
      ...report,
      roundOff: extra._sum.roundOff ?? 0,
      exchangeCredit: extra._sum.exchangeCredit ?? 0,
      openingFloat,
      ...cash.totals,
      expectedCash: expectedCashFor(openingFloat, report.cashInDrawer, cash.totals),
      /** Sale bills of the day, cancelled ones left out; return slips are not bills. */
      billCount: sold._count,
      /** Sold bill totals minus every refund of the day (the exchanged part included: those goods came back). */
      netAfterReturns: (sold._sum.total ?? 0) - report.refunds,
    },
    cashEntries: cash.entries,
    opened,
    closed: closeRow ? (closed as Omit<typeof closeRow, "saves">) : null,
    /** Every tally save of the day, newest first; the first one is what `closed` holds. */
    tallySaves: saves,
    /** The last counted close of the most recent earlier day of this shop, or null when there is none. */
    previousClose,
  };
}

/** The suggested float for a day (carried from the last closed day) and whether it is already opened. */
export async function openingState(locationId: number, day = istYmd()) {
  await requireShop(prisma, locationId);
  await ensurePastDaysFinal(new Date(), locationId);
  const [suggestion, opened] = await Promise.all([
    openingSuggestion(prisma, locationId, day),
    prisma.posDayOpen.findUnique({ where: { locationId_day: { locationId, day } } }),
  ]);
  return { day, suggestion, opened };
}

/**
 * Sets today's opening float; it can be corrected until the day closes at midnight. A MANUAL amount equal to the carry-over
 * is stored as CARRIED; a different one needs a reason. Without any closed day before, the float is MANUAL.
 */
export async function openDay(
  locationId: number,
  day: string | undefined,
  { openingFloat, floatSource, overrideReason }: Pick<OpenBody, "openingFloat" | "floatSource" | "overrideReason">,
  staff: Staff,
) {
  const ymd = day ?? istYmd();
  if (ymd > istYmd()) throw new HttpError(400, "Cannot open a future day");
  if (ymd < istYmd()) throw new HttpError(409, "This day is closed. Past days close automatically at midnight.");
  await ensurePastDaysFinal(new Date(), locationId);
  await prisma.$transaction(async (tx) => {
    await requireShop(tx, locationId);
    const suggestion = await openingSuggestion(tx, locationId, ymd);
    let float: { openingFloat: number; floatSource: "CARRIED" | "MANUAL"; carriedFromDay: string | null; overrideReason: string | null };
    if (floatSource === "CARRIED" || (suggestion && openingFloat === suggestion.amount)) {
      if (!suggestion) throw new HttpError(409, "There is no closed day to carry the float from. Enter it by hand.");
      float = { openingFloat: suggestion.amount, floatSource: "CARRIED", carriedFromDay: suggestion.fromDay, overrideReason: null };
    } else {
      if (suggestion && !overrideReason) {
        throw new HttpError(400, `Give a reason for changing the float carried from ${suggestion.fromDay}`, { overrideReasonRequired: true });
      }
      float = { openingFloat: openingFloat ?? 0, floatSource: "MANUAL", carriedFromDay: null, overrideReason: suggestion ? overrideReason! : null };
    }
    await tx.posDayOpen.upsert({
      where: { locationId_day: { locationId, day: ymd } },
      create: { locationId, day: ymd, ...float, openedById: staff.id, openedByName: staff.name },
      update: { ...float, openedById: staff.id, openedByName: staff.name, openedAt: new Date() },
    });
  });
  return dayReport(locationId, ymd);
}

/**
 * Saves today's tally: recomputes the figures so far and stores the count, denominations and note. Staff may save any
 * number of times; each save overwrites the row (the current tally) and is also kept in PosTallySave as history. Past days are finalized automatically.
 */
export async function saveTally(
  locationId: number,
  day: string | undefined,
  note: string | null | undefined,
  denominations: Denominations | undefined,
  staff: Staff,
) {
  const ymd = istYmd();
  if (day && day > ymd) throw new HttpError(400, "Cannot save a tally for a future day");
  if (day && day < ymd) throw new HttpError(409, "This day is closed. Past days close automatically at midnight.");
  let id: number;
  try {
    id = await prisma.$transaction(async (tx) => {
      await requireShop(tx, locationId);
      const report = await buildReport(tx, locationId, ymd);
      const opened = await tx.posDayOpen.findUnique({ where: { locationId_day: { locationId, day: ymd } } });
      const openingFloat = opened?.openingFloat ?? 0;
      const { totals } = await dayCash(tx, locationId, ymd);
      const expectedCash = expectedCashFor(openingFloat, report.cashInDrawer, totals);
      const countedCash = denominations ? countDenominations(denominations) : null;
      const data = {
        ...report,
        openingFloat,
        ...totals,
        expectedCash,
        countedCash,
        variance: countedCash === null ? null : countedCash - expectedCash,
        denominations: denominations ?? Prisma.DbNull,
        note: note ?? null,
        lastSavedById: staff.id,
        lastSavedByName: staff.name,
        lastSavedAt: new Date(),
      };
      const row = await tx.posDayClose.upsert({
        where: { locationId_day: { locationId, day: ymd } },
        create: { ...data, saveCount: 1 },
        update: { ...data, saveCount: { increment: 1 } },
        select: { id: true, finalizedAt: true },
      });
      if (row.finalizedAt) throw new HttpError(409, "This day is closed. Past days close automatically at midnight.");
      await tx.posTallySave.create({
        data: {
          dayCloseId: row.id,
          expectedCash,
          countedCash,
          variance: data.variance,
          denominations: data.denominations,
          note: data.note,
          savedById: staff.id,
          savedByName: staff.name,
          savedAt: data.lastSavedAt,
        },
      });
      return row.id;
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new HttpError(409, "The tally was saved by someone else at the same moment. Save again.");
    }
    throw err;
  }
  return { id, ...(await dayReport(locationId, ymd)) };
}

/** How many past days the automatic close looks back over for days with activity but no final record. */
export const FINALIZE_LOOKBACK_DAYS = 7;

/**
 * Makes a past day final: full-day figures recomputed now, with the count, denominations and note of the last tally
 * save (variance against the full-day expected cash). A day with activity but no save still gets a final row, flagged
 * noTally. Days without any activity get no row. Already-final days are left alone, so this is safe to repeat.
 */
export async function finalizeDay(locationId: number, day: string, now = new Date()) {
  if (day >= istYmd(now)) throw new HttpError(400, "Only a past day can be finalized");
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.posDayClose.findUnique({ where: { locationId_day: { locationId, day } } });
      if (existing?.finalizedAt) return false;
      const opened = await tx.posDayOpen.findUnique({ where: { locationId_day: { locationId, day } } });
      const report = await buildReport(tx, locationId, day);
      const { entries, totals } = await dayCash(tx, locationId, day);
      if (!existing && !opened && !entries.length && !report.saleCount && !report.returnCount) return false;
      const openingFloat = opened?.openingFloat ?? 0;
      const expectedCash = expectedCashFor(openingFloat, report.cashInDrawer, totals);
      const tallied = !!existing && existing.saveCount > 0;
      const countedCash = tallied ? existing.countedCash : null;
      const data = {
        ...report,
        openingFloat,
        ...totals,
        expectedCash,
        countedCash,
        variance: countedCash === null ? null : countedCash - expectedCash,
        noTally: !tallied,
        finalizedAt: now,
      };
      if (!existing) {
        await tx.posDayClose.create({ data });
        return true;
      }
      const done = await tx.posDayClose.updateMany({ where: { id: existing.id, finalizedAt: null }, data });
      return done.count === 1;
    });
  } catch (err) {
    // Another process created the final row first.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return false;
    throw err;
  }
}

/**
 * Finalizes recent past days of every shop (or one shop), plus any older tally row still open. Returns how many were
 * finalized.
 */
export async function finalizePastDays(now = new Date(), locationId?: number) {
  const today = istYmd(now);
  const shops = await prisma.location.findMany({ where: { type: "STORE", ...(locationId && { id: locationId }) }, select: { id: true } });
  const keys = new Set<string>();
  for (const shop of shops) {
    for (let i = 1; i <= FINALIZE_LOOKBACK_DAYS; i++) keys.add(`${shop.id}:${istYmd(new Date(now.getTime() - i * DAY_MS))}`);
  }
  const open = await prisma.posDayClose.findMany({
    where: { finalizedAt: null, day: { lt: today }, ...(locationId && { locationId }) },
    select: { locationId: true, day: true },
  });
  for (const row of open) keys.add(`${row.locationId}:${row.day}`);
  let count = 0;
  for (const key of keys) {
    const [id, day] = key.split(":");
    if (await finalizeDay(Number(id), day, now)) count++;
  }
  return count;
}

/** IST day each scope ("all" or a shop id) was last finalized for, and the run in progress per scope. */
const finalizedFor = new Map<string, string>();
const finalizing = new Map<string, Promise<void>>();

/**
 * Runs finalizePastDays at most once per IST day per scope in this process: all shops (scheduler, start-up, ops
 * reports) or one shop (that shop's day requests). Once all shops are done, every shop counts as done.
 */
export async function ensurePastDaysFinal(now = new Date(), locationId?: number) {
  const today = istYmd(now);
  const scope = locationId ? String(locationId) : "all";
  if (finalizedFor.get("all") === today || finalizedFor.get(scope) === today) return;
  let run = finalizing.get(scope);
  if (!run) {
    run = finalizePastDays(now, locationId)
      .then(() => {
        finalizedFor.set(scope, today);
      })
      .finally(() => {
        finalizing.delete(scope);
      });
    finalizing.set(scope, run);
  }
  await run;
}
