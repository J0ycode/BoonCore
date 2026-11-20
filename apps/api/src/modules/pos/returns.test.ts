import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";
import { billDiscountShares } from "./service.js";

// Integration tests against the dev database. Every row created here is prefixed posret- / POSRET-TEST and removed again.
// Every bill comes to whole rupees, so the round-off setting never changes the figures.
const app = createApp();
const username = "posret-owner";
const password = "posret-correct-horse-battery";
const SLUG = "posret-test-product";
const SHOP_CODE = "POSRET-TEST-SHOP";
type Agent = ReturnType<typeof request.agent>;

let agent: Agent;
let shopId = 0;
const v = { a: 0, b: 0, c: 0 };

async function cleanup() {
  const shop = await prisma.location.findUnique({ where: { code: SHOP_CODE } });
  if (shop) {
    const orders = await prisma.posSale.findMany({ where: { locationId: shop.id }, select: { orderId: true } });
    await prisma.posReturn.deleteMany({ where: { locationId: shop.id } });
    await prisma.order.deleteMany({ where: { id: { in: orders.map((o) => o.orderId) } } });
  }
  await prisma.stockMovement.deleteMany({ where: { variant: { product: { slug: SLUG } } } });
  await prisma.product.deleteMany({ where: { slug: SLUG } });
  await prisma.location.deleteMany({ where: { code: SHOP_CODE } });
  await prisma.auditLog.deleteMany({ where: { actor: { username } } });
  await prisma.user.deleteMany({ where: { username } });
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  // An owner, so the discounts in these bills never need approval.
  await prisma.user.create({ data: { username, name: "POSRET Owner", role: "OWNER", passwordHash: await argon2.hash(password) } });
  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "posret Test Romper",
      slug: SLUG,
      description: "test",
      price: 60_000,
      mrp: 70_000,
      categoryId: category.id,
      variants: {
        create: [
          { sku: "posret-test-a", label: "A", price: 60_000, mrp: 70_000, sortOrder: 0 },
          { sku: "posret-test-b", label: "B", price: 40_000, mrp: 40_000, sortOrder: 1 },
          { sku: "posret-test-c", label: "C", price: 30_000, mrp: 30_000, sortOrder: 2 },
        ],
      },
    },
    include: { variants: { orderBy: { sortOrder: "asc" } } },
  });
  [v.a, v.b, v.c] = product.variants.map((x) => x.id);
  shopId = (await prisma.location.create({ data: { name: "posret Test Shop", code: SHOP_CODE, type: "STORE" } })).id;
  await prisma.inventoryLevel.createMany({ data: [v.a, v.b, v.c].map((variantId) => ({ variantId, locationId: shopId, quantity: 50 })) });
  agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

type Line = { variantId: number; qty: number; unitPrice?: number };
const sell = async (lines: Line[], discount: number, cash: number) => {
  const res = await agent
    .post("/api/admin/pos/sales")
    .send({ locationId: shopId, lines, ...(discount && { discount: { type: "FLAT", value: discount } }), payments: [{ method: "CASH", amount: cash }] })
    .expect(201);
  const receipt = await agent.get(`/api/admin/pos/sales/${res.body.orderNo}/receipt`).expect(200);
  const line = (sku: string) => receipt.body.items.find((i: { sku: string }) => i.sku === sku).id as number;
  return { orderNo: res.body.orderNo as string, line };
};
const giveBack = (orderNo: string, lines: { orderItemId: number; qty: number }[]) =>
  agent.post(`/api/admin/pos/sales/${orderNo}/returns`).send({ lines, refundMethod: "CASH", unusedConfirmed: true });
const stored = (number: string) =>
  prisma.posReturn.findUniqueOrThrow({ where: { number }, include: { items: { orderBy: { id: "asc" } } } });

describe("billDiscountShares", () => {
  it("shares by value in whole paise, the remainder going to the largest fractions", () => {
    const lines = [
      { id: 1, price: 60_000, qty: 1, lineDiscount: 0 },
      { id: 2, price: 40_000, qty: 1, lineDiscount: 0 },
      { id: 3, price: 30_000, qty: 1, lineDiscount: 0 },
    ];
    expect([...billDiscountShares(lines, 10_000).values()]).toEqual([4_615, 3_077, 2_308]);
    expect([...billDiscountShares(lines, 0).values()]).toEqual([0, 0, 0]);
  });
});

describe("pos returns take back the discount", () => {
  it("line discount only: credits the list price and takes back the line discount", async () => {
    const { orderNo, line } = await sell([{ variantId: v.a, qty: 2, unitPrice: 54_000 }], 0, 108_000);
    const res = await giveBack(orderNo, [{ orderItemId: line("posret-test-a"), qty: 1 }]).expect(201);
    expect(res.body.receipt.returns[0]).toMatchObject({ returnValue: 60_000, discountTakenBack: 6_000, roundOff: 0, refundAmount: 54_000 });
    const row = await stored(res.body.number);
    expect(row.items.map((i) => [i.qty, i.amount, i.discountShare])).toEqual([[1, 54_000, 6_000]]);
  });

  it("bill discount shared across items by value with exact paise; a full return refunds what was paid", async () => {
    const lines = [
      { variantId: v.a, qty: 1 },
      { variantId: v.b, qty: 1 },
      { variantId: v.c, qty: 1 },
    ];
    const { orderNo, line } = await sell(lines, 10_000, 120_000);
    const picks = ["posret-test-a", "posret-test-b", "posret-test-c"].map((sku) => ({ orderItemId: line(sku), qty: 1 }));
    const res = await giveBack(orderNo, picks).expect(201);
    expect(res.body.receipt.returns[0]).toMatchObject({ returnValue: 130_000, discountTakenBack: 10_000, refundAmount: 120_000 });
    const row = await stored(res.body.number);
    expect(row.items.map((i) => [i.discountShare, i.amount])).toEqual([
      [4_615, 55_385],
      [3_077, 36_923],
      [2_308, 27_692],
    ]);
  });

  it("a partial return then the rest never takes back more discount than the bill had", async () => {
    const { orderNo, line } = await sell([{ variantId: v.b, qty: 3 }, { variantId: v.c, qty: 1 }], 10_000, 140_000);
    const b = line("posret-test-b");
    const first = await giveBack(orderNo, [{ orderItemId: b, qty: 1 }]).expect(201);
    expect(first.body.receipt.returns[0]).toMatchObject({ returnValue: 40_000, discountTakenBack: 2_666, refundAmount: 37_334 });
    const second = await giveBack(orderNo, [
      { orderItemId: b, qty: 2 },
      { orderItemId: line("posret-test-c"), qty: 1 },
    ]).expect(201);
    expect(second.body.receipt.returns[1]).toMatchObject({ returnValue: 110_000, discountTakenBack: 7_334, refundAmount: 102_666 });
    const rows = await prisma.posReturnItem.findMany({ where: { return: { order: { orderNo } } } });
    expect(rows.reduce((s, r) => s + r.discountShare, 0)).toBe(10_000);
    expect(rows.reduce((s, r) => s + r.amount, 0)).toBe(140_000);
    expect((await giveBack(orderNo, [{ orderItemId: b, qty: 1 }])).status).toBe(409);
  });

  it("exchange for more: pays new items less what was paid for the returned ones", async () => {
    const { orderNo, line } = await sell([{ variantId: v.a, qty: 1 }], 6_000, 54_000);
    const body = (amount: number) => ({
      lines: [{ orderItemId: line("posret-test-a"), qty: 1 }],
      refundMethod: "CASH",
      unusedConfirmed: true,
      sale: { locationId: shopId, lines: [{ variantId: v.b, qty: 2 }], payments: [{ method: "CASH", amount }] },
    });
    // 800 - 600 would ignore the 60 discount being taken back.
    const short = await agent.post(`/api/admin/pos/sales/${orderNo}/exchange`).send(body(20_000));
    expect(short.status).toBe(400);
    const res = await agent.post(`/api/admin/pos/sales/${orderNo}/exchange`).send(body(26_000)).expect(201);
    expect(res.body).toMatchObject({ returnedValue: 54_000, total: 80_000, netPayable: 26_000, netRefund: 0 });
    expect(res.body.receipt).toMatchObject({
      exchangeCredit: 54_000,
      exchangeReturn: { returnValue: 60_000, discountTakenBack: 6_000, roundOff: 0, netReturn: 54_000 },
    });
  });

  it("exchange for less: refunds what was paid for the returned items less the new items", async () => {
    const { orderNo, line } = await sell([{ variantId: v.b, qty: 2, unitPrice: 36_000 }], 2_000, 70_000);
    const res = await agent
      .post(`/api/admin/pos/sales/${orderNo}/exchange`)
      .send({
        lines: [{ orderItemId: line("posret-test-b"), qty: 2 }],
        refundMethod: "CASH",
        unusedConfirmed: true,
        sale: { locationId: shopId, lines: [{ variantId: v.c, qty: 1 }], payments: [] },
      })
      .expect(201);
    expect(res.body).toMatchObject({ returnedValue: 70_000, total: 30_000, netPayable: 0, netRefund: 40_000 });
    expect(res.body.receipt.exchangeReturn).toMatchObject({ returnValue: 80_000, discountTakenBack: 10_000, netReturn: 70_000 });
    expect(await prisma.posReturn.findUniqueOrThrow({ where: { number: res.body.returnNumber } })).toMatchObject({ exchangeAmount: 30_000 });
  });

  it("totals the day's refunds at what was paid, so the expected cash stays right", async () => {
    const day = await agent.get("/api/admin/pos/day").query({ locationId: shopId }).expect(200);
    const returns = await prisma.posReturn.findMany({ where: { locationId: shopId } });
    const paidOut = returns.reduce((s, r) => s + r.refundAmount - r.exchangeAmount, 0);
    // 54,000 + 120,000 + 37,334 + 102,666 + 0 + 40,000 paid back in cash.
    expect(paidOut).toBe(354_000);
    expect(day.body.report).toMatchObject({
      returnCount: 6,
      refunds: returns.reduce((s, r) => s + r.refundAmount, 0),
      cashRefunds: paidOut,
      exchangeCredit: 54_000 + 30_000,
    });
    expect(day.body.report.cashInDrawer).toBe(day.body.report.cashSales - paidOut);
  });
});
