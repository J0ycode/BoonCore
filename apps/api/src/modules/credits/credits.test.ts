import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";
import { changeStatus } from "../admin-orders/service.js";
import { markOrderPaid, releaseOrder } from "../orders/service.js";
import { creditExpiry, creditsEarnedFor, maxRedeemable, planRedeem } from "./calc.js";
import { creditSummary, creditsOwed, earnCredits, redeemCredits } from "./service.js";

// Integration tests against the dev database. Every row created here is prefixed credits- / CREDITS-TEST and removed
// again. Bills come to whole rupees, so the round-off setting never changes the figures.
const app = createApp();
const username = "credits-owner";
const password = "credits-correct-horse-battery";
const SLUG = "credits-test-product";
const SHOP_CODE = "CREDITS-TEST-SHOP";
const PHONES = { a: "+919000000771", b: "+919000000772", c: "+919000000773", d: "+919000000774", e: "+919000000775", f: "+919000000776", g: "+919000000777", h: "+919000000778" };
type Agent = ReturnType<typeof request.agent>;

let agent: Agent;
let shopId = 0;
let ownerId = 0;
let variantId = 0;
/** Rs 600 selling price under a Rs 700 MRP, so it can carry an item discount. */
let discountableId = 0;

async function cleanup() {
  const customers = await prisma.customer.findMany({ where: { phone: { in: Object.values(PHONES) } }, select: { id: true } });
  const customerIds = customers.map((c) => c.id);
  const shop = await prisma.location.findUnique({ where: { code: SHOP_CODE } });
  if (shop) {
    const sales = await prisma.posSale.findMany({ where: { locationId: shop.id }, select: { orderId: true } });
    await prisma.securityAlert.deleteMany({ where: { kind: "pos-damaged-refund", summary: { contains: shop.name } } });
    await prisma.posReturn.deleteMany({ where: { locationId: shop.id } });
    await prisma.order.deleteMany({ where: { id: { in: sales.map((s) => s.orderId) } } });
  }
  await prisma.order.deleteMany({ where: { customerId: { in: customerIds } } });
  await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
  await prisma.stockMovement.deleteMany({ where: { variant: { product: { slug: SLUG } } } });
  await prisma.product.deleteMany({ where: { slug: SLUG } });
  await prisma.location.deleteMany({ where: { code: SHOP_CODE } });
  await prisma.auditLog.deleteMany({ where: { actor: { username } } });
  await prisma.user.deleteMany({ where: { username } });
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  ownerId = (await prisma.user.create({ data: { username, name: "Credits Owner", role: "OWNER", passwordHash: await argon2.hash(password) } })).id;
  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "credits Test Romper",
      slug: SLUG,
      description: "test",
      price: 60_000,
      mrp: 60_000,
      categoryId: category.id,
      variants: {
        create: [
          { sku: "credits-test-a", label: "A", price: 60_000, mrp: 60_000, sortOrder: 0 },
          { sku: "credits-test-b", label: "B", price: 60_000, mrp: 70_000, sortOrder: 1 },
        ],
      },
    },
    include: { variants: true },
  });
  variantId = product.variants.find((v) => v.sku === "credits-test-a")!.id;
  discountableId = product.variants.find((v) => v.sku === "credits-test-b")!.id;
  shopId = (await prisma.location.create({ data: { name: "credits Test Shop", code: SHOP_CODE, billPrefix: `T${SHOP_CODE}`, type: "STORE" } })).id;
  await prisma.inventoryLevel.createMany({
    data: [
      { variantId, locationId: shopId, quantity: 200 },
      { variantId: discountableId, locationId: shopId, quantity: 200 },
    ],
  });
  agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

/** A till bill of `qty` x Rs 600 paid in cash, less `credits` x Rs 5. */
const sell = (qty: number, phone: string | null, credits = 0) =>
  agent.post("/api/admin/pos/sales").send({
    locationId: shopId,
    lines: [{ variantId, qty }],
    ...(phone && { customer: { phone } }),
    ...(credits && { credits }),
    payments: [{ method: "CASH", amount: qty * 60_000 - credits * 500 }],
  });
const customerId = async (phone: string) => (await prisma.customer.findUniqueOrThrow({ where: { phone } })).id;
const balanceOf = async (phone: string) => (await creditSummary(await customerId(phone))).balance;
const lotOf = async (orderNo: string) => prisma.creditLot.findFirstOrThrow({ where: { order: { orderNo } } });

describe("Boon Credits calculations", () => {
  it("earns one credit per full Rs 500", () => {
    expect([0, 49_999, 50_000, 99_999, 100_000, 238_000].map(creditsEarnedFor)).toEqual([0, 0, 1, 1, 2, 4]);
    expect(creditsEarnedFor(-100)).toBe(0);
  });

  it("redeems only on bills of Rs 2000 or more, up to the balance and the bill", () => {
    expect(maxRedeemable(100, 199_999)).toBe(0);
    expect(maxRedeemable(100, 200_000)).toBe(100);
    expect(maxRedeemable(1_000, 200_000)).toBe(400);
    expect(maxRedeemable(0, 500_000)).toBe(0);
  });

  it("expires 6 calendar months later, clamped to the month's last day", () => {
    expect(creditExpiry(new Date("2026-11-21T08:30:00Z")).toISOString()).toBe("2027-05-21T08:30:00.000Z");
    expect(creditExpiry(new Date("2026-08-31T10:00:00Z")).toISOString()).toBe("2027-02-28T10:00:00.000Z");
    expect(creditExpiry(new Date("2027-08-31T10:00:00Z")).toISOString()).toBe("2028-02-29T10:00:00.000Z");
  });

  it("plans FIFO by expiry, then lot id, and refuses when short", () => {
    const lots = [
      { id: 1, remaining: 5, expiresAt: new Date("2027-03-01") },
      { id: 2, remaining: 2, expiresAt: new Date("2027-01-01") },
      { id: 3, remaining: 4, expiresAt: new Date("2027-01-01") },
    ];
    expect(planRedeem(lots, 7)).toEqual([
      { lotId: 2, take: 2 },
      { lotId: 3, take: 4 },
      { lotId: 1, take: 1 },
    ]);
    expect(planRedeem(lots, 12)).toBeNull();
  });
});

describe("Boon Credits at the till", () => {
  it("earns on a customer's bill, never on a walk-in bill, and expires 6 months on", async () => {
    const res = await sell(2, PHONES.a).expect(201);
    expect(res.body).toMatchObject({ total: 120_000, creditsEarned: 2, creditsRedeemed: 0 });
    const lot = await lotOf(res.body.orderNo);
    expect(lot).toMatchObject({ earned: 2, remaining: 2 });
    expect(lot.expiresAt.toISOString()).toBe(creditExpiry(lot.earnedAt).toISOString());

    const walkIn = await sell(2, null).expect(201);
    expect(walkIn.body.creditsEarned).toBe(0);
    expect(await prisma.creditLot.count({ where: { order: { orderNo: walkIn.body.orderNo } } })).toBe(0);

    const found = await agent.get("/api/admin/pos/customers").query({ phone: PHONES.a }).expect(200);
    expect(found.body.customer.credits).toMatchObject({ balance: 2, nextExpiry: { credits: 2 } });
  });

  it("refuses credits below Rs 2000, beyond the balance, and on a walk-in bill", async () => {
    await sell(2, PHONES.a).expect(201); // balance now 4
    const small = await sell(3, PHONES.a, 1).expect(409);
    expect(small.body.usableCredits).toBe(0);
    const over = await sell(4, PHONES.a, 5).expect(409);
    expect(over.body.usableCredits).toBe(4);
    await sell(4, null, 1).expect(400);
    expect(await balanceOf(PHONES.a)).toBe(4);
  });

  it("refuses credits together with a bill discount or an item discount", async () => {
    await sell(4, PHONES.h).expect(201); // 4 credits
    const message = "Boon Credits cannot be used with discounts. Remove the item and bill discounts, or do not use credits.";
    const billDiscount = await agent
      .post("/api/admin/pos/sales")
      .send({
        locationId: shopId,
        lines: [{ variantId, qty: 4 }],
        customer: { phone: PHONES.h },
        discount: { type: "FLAT", value: 1_000 },
        credits: 2,
        payments: [{ method: "CASH", amount: 240_000 - 1_000 - 1_000 }],
      })
      .expect(400);
    expect(billDiscount.body.error).toBe(message);
    const itemDiscount = await agent
      .post("/api/admin/pos/sales")
      .send({
        locationId: shopId,
        lines: [{ variantId: discountableId, qty: 4, unitPrice: 65_000 }],
        customer: { phone: PHONES.h },
        credits: 2,
        payments: [{ method: "CASH", amount: 260_000 - 1_000 }],
      })
      .expect(400);
    expect(itemDiscount.body.error).toBe(message);
    // At MRP with no bill discount the same credits go through.
    await agent
      .post("/api/admin/pos/sales")
      .send({
        locationId: shopId,
        lines: [{ variantId: discountableId, qty: 4 }],
        customer: { phone: PHONES.h },
        credits: 2,
        payments: [{ method: "CASH", amount: 280_000 - 1_000 }],
      })
      .expect(201);
    expect(await balanceOf(PHONES.h)).toBe(4 - 2 + 5);
  });

  it("spends the soonest-expiring lot first and shows it on the receipt", async () => {
    const older = (await sell(2, PHONES.b).expect(201)).body.orderNo; // 2 credits
    const newer = (await sell(3, PHONES.b).expect(201)).body.orderNo; // 3 credits
    // The newer lot is made to expire first, so FIFO must follow expiry rather than age.
    const soon = new Date(Date.now() + 86_400_000);
    await prisma.creditLot.update({ where: { orderId: (await lotOf(newer)).orderId }, data: { expiresAt: soon } });

    const res = await sell(4, PHONES.b, 4).expect(201);
    expect(res.body).toMatchObject({ total: 238_000, creditsRedeemed: 4, creditsEarned: 4 });
    expect((await lotOf(newer)).remaining).toBe(0);
    expect((await lotOf(older)).remaining).toBe(1);
    expect(await balanceOf(PHONES.b)).toBe(1 + 4);

    const receipt = await agent.get(`/api/admin/pos/sales/${res.body.orderNo}/receipt`).expect(200);
    expect(receipt.body).toMatchObject({ creditsRedeemed: 4, creditDiscount: 2_000, creditsEarned: 4, creditBalance: 5, total: 238_000 });
  });

  it("stops counting a lot once it has expired", async () => {
    const id = await customerId(PHONES.b);
    const lots = await prisma.creditLot.findMany({ where: { customerId: id, remaining: { gt: 0 } } });
    const latest = lots.find((l) => l.earned === 4)!;
    expect((await creditSummary(id, prisma, new Date(latest.earnedAt.getTime() + 86_400_000))).balance).toBe(5);
    // Six months after earning, the newest lot (and so every lot) is gone from the balance.
    expect((await creditSummary(id, prisma, latest.expiresAt)).balance).toBe(0);
  });

  it("a return lowers the credits earned on that bill to what the rest still earns", async () => {
    const sale = await sell(4, PHONES.c).expect(201); // Rs 2400, 4 credits
    const receipt = await agent.get(`/api/admin/pos/sales/${sale.body.orderNo}/receipt`).expect(200);
    await agent
      .post(`/api/admin/pos/sales/${sale.body.orderNo}/returns`)
      .send({ lines: [{ orderItemId: receipt.body.items[0].id, qty: 3 }], damaged: true, reason: "Torn seam when bought" })
      .expect(201);
    // Rs 600 still paid: 1 credit.
    expect(await lotOf(sale.body.orderNo)).toMatchObject({ earned: 4, reversed: 3, remaining: 1 });
    expect((await prisma.order.findUniqueOrThrow({ where: { orderNo: sale.body.orderNo } })).creditsEarned).toBe(1);
    expect(await balanceOf(PHONES.c)).toBe(1);
  });

  it("credits used on a bill count as discount the cashier can take back on a return", async () => {
    await sell(4, PHONES.e).expect(201); // 4 credits
    const sale = await sell(4, PHONES.e, 4).expect(201); // Rs 2400 less Rs 20 of credits
    const receipt = await agent.get(`/api/admin/pos/sales/${sale.body.orderNo}/receipt`).expect(200);
    const orderItemId = receipt.body.items[0].id;
    const ret = await agent
      .post(`/api/admin/pos/sales/${sale.body.orderNo}/returns`)
      .send({ lines: [{ orderItemId, qty: 1 }], damaged: true, discountTakeBack: 2_000, reason: "Torn seam when bought" })
      .expect(201);
    expect(ret.body.receipt.returns[0]).toMatchObject({ refundAmount: 58_000, discountTakenBack: 2_000 });
    // All of the credit discount has been taken back, so nothing is left to take.
    await agent
      .post(`/api/admin/pos/sales/${sale.body.orderNo}/returns`)
      .send({ lines: [{ orderItemId, qty: 1 }], damaged: true, discountTakeBack: 1, reason: "Torn seam when bought" })
      .expect(409);
  });

  it("a return claws back credits already spent from the customer's other lots, soonest-expiring first", async () => {
    const phone = PHONES.f;
    const older = (await sell(3, phone).expect(201)).body.orderNo; // Rs 1800: 3 credits
    const first = (await sell(4, phone).expect(201)).body.orderNo; // Rs 2400: 4 credits
    // Spend the first bill's 4 (made soonest to expire, so FIFO takes it first) on another bill.
    await prisma.creditLot.update({ where: { orderId: (await lotOf(first)).orderId }, data: { expiresAt: new Date(Date.now() + 3_600_000) } });
    await sell(4, phone, 4).expect(201); // earns 4 more
    expect((await lotOf(first)).remaining).toBe(0);
    const before = await balanceOf(phone); // 3 + 4
    const receipt = await agent.get(`/api/admin/pos/sales/${first}/receipt`).expect(200);
    const ret = await agent
      .post(`/api/admin/pos/sales/${first}/returns`)
      .send({ lines: [{ orderItemId: receipt.body.items[0].id, qty: 4 }], damaged: true, reason: "Torn seam when bought" })
      .expect(201);
    expect(ret.body.receipt.returns[0].refundAmount).toBe(240_000);
    expect(await lotOf(first)).toMatchObject({ earned: 4, reversed: 4, remaining: 0 });
    // The older lot expires sooner than the spending bill's lot, so it pays the 4 first: 3 from it, 1 from the other.
    expect((await lotOf(older)).remaining).toBe(0);
    expect(await balanceOf(phone)).toBe(before - 4);
  });

  it("what other lots cannot cover is owed and paid off first from later credits, never a negative balance", async () => {
    const phone = PHONES.g;
    const first = (await sell(4, phone).expect(201)).body.orderNo; // 4 credits
    await sell(4, phone, 4).expect(201); // spends them, earns 4 (Rs 2380)
    const spender = await lotOf((await prisma.order.findFirstOrThrow({ where: { customer: { phone }, creditsRedeemed: 4 } })).orderNo);
    // Spend the second bill's 4 as well, so nothing is left anywhere.
    await prisma.creditLot.update({ where: { id: spender.id }, data: { remaining: 0 } });
    await prisma.creditEntry.create({ data: { customerId: spender.customerId, type: "REDEEM", credits: -4, lotId: spender.id } });
    expect(await balanceOf(phone)).toBe(0);
    const receipt = await agent.get(`/api/admin/pos/sales/${first}/receipt`).expect(200);
    await agent
      .post(`/api/admin/pos/sales/${first}/returns`)
      .send({ lines: [{ orderItemId: receipt.body.items[0].id, qty: 4 }], damaged: true, reason: "Torn seam when bought" })
      .expect(201);
    expect(await balanceOf(phone)).toBe(0);
    expect(await creditsOwed(prisma, spender.customerId)).toBe(4);
    // The next bill earns 6 (Rs 3000): 4 pay off what is owed, 2 are left to spend.
    const next = (await sell(5, phone).expect(201)).body.orderNo;
    expect(await lotOf(next)).toMatchObject({ earned: 6, remaining: 2 });
    expect(await creditsOwed(prisma, spender.customerId)).toBe(0);
    expect(await balanceOf(phone)).toBe(2);
  });

  it("two bills spending the same credits at once: only one goes through", async () => {
    await sell(10, PHONES.d).expect(201); // 12 credits
    const [one, two] = await Promise.all([sell(4, PHONES.d, 10), sell(4, PHONES.d, 10)]);
    expect([one.status, two.status].sort()).toEqual([201, 409]);
    // 12 - 10 spent, plus the 4 the paid bill earned on Rs 2350. The 4 it earned do not let the other bill through.
    expect(await balanceOf(PHONES.d)).toBe(2 + 4);
  });
});

describe("Boon Credits on website orders", () => {
  let seq = 0;
  async function onlineOrder(phone: string, total: number, credits = 0) {
    const id = await customerId(phone);
    seq += 1;
    const orderNo = `CREDITS-TEST-${Date.now()}-${seq}`;
    return prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          orderNo,
          customerId: id,
          shipName: "credits test",
          shipPhone: phone,
          shipLine1: "x",
          shipCity: "x",
          shipState: "x",
          shipPincode: "600001",
          subtotal: total + credits * 500,
          total,
          creditsRedeemed: credits,
          creditDiscount: credits * 500,
          reservedUntil: new Date(Date.now() + 600_000),
          payments: { create: { providerOrderId: orderNo, amount: total } },
        },
      });
      await redeemCredits(tx, { customerId: id, orderId: order.id, credits });
      return order;
    });
  }

  it("an expired unpaid order gives its credits back", async () => {
    const before = await balanceOf(PHONES.d);
    const order = await onlineOrder(PHONES.d, 200_000, 3);
    expect(await balanceOf(PHONES.d)).toBe(before - 3);
    expect(await releaseOrder(order.id, "EXPIRED")).toBe(true);
    expect(await balanceOf(PHONES.d)).toBe(before);
  });

  it("earns when paid; cancelling restores what it used and takes back all it earned, spent or not", async () => {
    const before = await balanceOf(PHONES.d);
    const order = await onlineOrder(PHONES.d, 250_000, 2);
    expect(await prisma.$transaction((tx) => markOrderPaid(tx, order.orderNo, 250_000, null))).toBe("paid");
    expect(await balanceOf(PHONES.d)).toBe(before - 2 + 5);
    // A replayed earn adds nothing.
    expect(await prisma.$transaction((tx) => earnCredits(tx, order.id))).toBe(0);

    // Spend 4 of the 5 it earned (its lot expires last, so make it first in line).
    const lot = await prisma.creditLot.update({ where: { orderId: order.id }, data: { expiresAt: new Date(Date.now() + 3_600_000) } });
    const spender = await onlineOrder(PHONES.d, 200_000, 4);
    expect((await prisma.creditLot.findUniqueOrThrow({ where: { id: lot.id } })).remaining).toBe(1);

    await changeStatus(order.orderNo, { status: "CANCELLED", reason: "credits test" }, ownerId);
    expect(await prisma.creditLot.findUniqueOrThrow({ where: { id: lot.id } })).toMatchObject({ reversed: 5, remaining: 0 });
    // Back: the 2 it used. Gone: all 5 it earned, the 1 still on its lot and the 4 already spent, clawed back from
    // the customer's other lots.
    expect(await balanceOf(PHONES.d)).toBe(before - 4);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).creditsEarned).toBe(0);
    // The spending order is released too: its 4 were already clawed back, so they come back to the lot they left.
    await releaseOrder(spender.id, "CANCELLED");
    expect(await prisma.creditLot.findUniqueOrThrow({ where: { id: lot.id } })).toMatchObject({ remaining: 4 });
    expect(await balanceOf(PHONES.d)).toBe(before);
  });
});
