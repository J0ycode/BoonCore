import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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
    await prisma.securityAlert.deleteMany({ where: { kind: { in: ["pos-damaged-refund", "pos-return"] }, summary: { contains: shop.name } } });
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
      price: 50_000,
      mrp: 60_000,
      categoryId: category.id,
      variants: {
        create: [
          // Lines start at MRP and may come down to the selling price; the saving off MRP is the line discount.
          { sku: "posret-test-a", label: "A", price: 50_000, mrp: 60_000, sortOrder: 0 },
          { sku: "posret-test-b", label: "B", price: 35_000, mrp: 40_000, sortOrder: 1 },
          // No MRP above the selling price: fixed at the selling price.
          { sku: "posret-test-c", label: "C", price: 30_000, mrp: 30_000, sortOrder: 2 },
        ],
      },
    },
    include: { variants: { orderBy: { sortOrder: "asc" } } },
  });
  [v.a, v.b, v.c] = product.variants.map((x) => x.id);
  shopId = (await prisma.location.create({ data: { name: "posret Test Shop", code: SHOP_CODE, billPrefix: `T${SHOP_CODE}`, type: "STORE" } })).id;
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
// Straight returns are exchange only; the one refund the till gives is for items damaged when bought, which keeps the maths.
const giveBack = (orderNo: string, lines: { orderItemId: number; qty: number }[], discountTakeBack?: number) =>
  agent.post(`/api/admin/pos/sales/${orderNo}/returns`).send({ lines, damaged: true, reason: "Torn seam when bought", discountTakeBack });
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

describe("pos returns take back the discount the cashier chooses", () => {
  it("line discount only: credits the list price and takes back the chosen amount", async () => {
    const { orderNo, line } = await sell([{ variantId: v.a, qty: 2, unitPrice: 54_000 }], 0, 108_000);
    const res = await giveBack(orderNo, [{ orderItemId: line("posret-test-a"), qty: 1 }], 6_000).expect(201);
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

  it("a partial amount, then a second return can only take what is left of the bill's discount", async () => {
    const { orderNo, line } = await sell([{ variantId: v.b, qty: 3 }, { variantId: v.c, qty: 1 }], 10_000, 140_000);
    const b = line("posret-test-b");
    const first = await giveBack(orderNo, [{ orderItemId: b, qty: 1 }], 2_000).expect(201);
    expect(first.body.receipt.returns[0]).toMatchObject({ returnValue: 40_000, discountTakenBack: 2_000, refundAmount: 38_000 });
    const rest = [
      { orderItemId: b, qty: 2 },
      { orderItemId: line("posret-test-c"), qty: 1 },
    ];
    const over = await giveBack(orderNo, rest, 8_001);
    expect(over.status).toBe(409);
    expect(over.body.error).toBe("Only ₹80 of this bill's discount is left to take back");
    const second = await giveBack(orderNo, rest, 8_000).expect(201);
    expect(second.body.receipt.returns[1]).toMatchObject({ returnValue: 110_000, discountTakenBack: 8_000, roundOff: 0, refundAmount: 102_000 });
    const shares = (await stored(second.body.number)).items.map((i) => [i.discountShare, i.amount]);
    expect(shares).toEqual([
      [5_818, 74_182],
      [2_182, 27_818],
    ]);
    const rows = await prisma.posReturnItem.findMany({ where: { return: { order: { orderNo } } } });
    expect(rows.reduce((s, r) => s + r.discountShare, 0)).toBe(10_000);
    expect(rows.reduce((s, r) => s + r.amount, 0)).toBe(140_000);
    expect((await giveBack(orderNo, [{ orderItemId: b, qty: 1 }])).status).toBe(409);
  });

  it("takes nothing back by default: refunds the price before discounts, capped at what is left of the paid amount", async () => {
    const { orderNo, line } = await sell([{ variantId: v.a, qty: 2, unitPrice: 54_000 }], 0, 108_000);
    const a = line("posret-test-a");
    const first = await giveBack(orderNo, [{ orderItemId: a, qty: 1 }]).expect(201);
    expect(first.body.receipt.returns[0]).toMatchObject({ returnValue: 60_000, discountTakenBack: 0, roundOff: 0, refundAmount: 60_000 });
    // Only 480 of the 1,080 paid is left, so the last unit refunds exactly that and the rest counts as discount taken back.
    const second = await giveBack(orderNo, [{ orderItemId: a, qty: 1 }]).expect(201);
    expect(second.body.receipt.returns[1]).toMatchObject({ returnValue: 60_000, discountTakenBack: 12_000, roundOff: 0, refundAmount: 48_000 });
  });

  it("fixes a no-MRP item at its selling price, and values a lowered item at MRP on return", async () => {
    const send = (lines: Line[], amount: number) =>
      agent.post("/api/admin/pos/sales").send({ locationId: shopId, lines, payments: [{ method: "CASH", amount }] });
    expect((await send([{ variantId: v.c, qty: 1, unitPrice: 29_999 }], 29_999)).status).toBe(400);
    expect((await send([{ variantId: v.c, qty: 1, unitPrice: 30_001 }], 30_001)).status).toBe(400);
    const { orderNo, line } = await sell([{ variantId: v.c, qty: 1 }, { variantId: v.b, qty: 1, unitPrice: 35_000 }], 0, 65_000);
    const receipt = await agent.get(`/api/admin/pos/sales/${orderNo}/receipt`).expect(200);
    const byS = (sku: string) => receipt.body.items.find((i: { sku: string }) => i.sku === sku);
    expect(byS("posret-test-c")).toMatchObject({ price: 30_000, lineDiscount: 0 });
    expect(byS("posret-test-b")).toMatchObject({ price: 35_000, mrp: 40_000, lineDiscount: 5_000 });
    // B returns at its MRP; the cashier takes back its 50 off MRP.
    const res = await giveBack(orderNo, [{ orderItemId: line("posret-test-b"), qty: 1 }], 5_000).expect(201);
    expect(res.body.receipt.returns[0]).toMatchObject({ returnValue: 40_000, discountTakenBack: 5_000, refundAmount: 35_000 });
  });

  it("refuses taking back more discount than the returned items are worth", async () => {
    const { orderNo, line } = await sell([{ variantId: v.b, qty: 1 }, { variantId: v.c, qty: 1 }], 40_000, 30_000);
    const res = await giveBack(orderNo, [{ orderItemId: line("posret-test-c"), qty: 1 }], 35_000);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("The discount taken back is more than the returned items are worth");
    expect(await prisma.posReturn.count({ where: { order: { orderNo } } })).toBe(0);
  });

  it("exchange for more: pays new items less what was paid for the returned ones", async () => {
    const { orderNo, line } = await sell([{ variantId: v.a, qty: 1 }], 6_000, 54_000);
    const body = (amount: number) => ({
      lines: [{ orderItemId: line("posret-test-a"), qty: 1 }],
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

  it("exchange for less: no refund, unless the items were damaged when bought (then the rest is paid in cash)", async () => {
    const { orderNo, line } = await sell([{ variantId: v.b, qty: 2, unitPrice: 36_000 }], 2_000, 70_000);
    const body = {
      lines: [{ orderItemId: line("posret-test-b"), qty: 2 }],
      unusedConfirmed: true,
      sale: { locationId: shopId, lines: [{ variantId: v.c, qty: 1 }], payments: [] },
    };
    const short = await agent.post(`/api/admin/pos/sales/${orderNo}/exchange`).send(body);
    expect(short.status).toBe(400);
    expect(short.body.error).toBe("No refunds — add items worth at least ₹400 more");
    expect(await prisma.posReturn.count({ where: { order: { orderNo } } })).toBe(0);
    const res = await agent
      .post(`/api/admin/pos/sales/${orderNo}/exchange`)
      .send({ ...body, unusedConfirmed: undefined, damaged: true, reason: "Zip broken when bought" })
      .expect(201);
    expect(res.body).toMatchObject({ returnedValue: 70_000, total: 30_000, netPayable: 0, netRefund: 40_000 });
    expect(res.body.receipt.exchangeReturn).toMatchObject({ returnValue: 80_000, discountTakenBack: 10_000, netReturn: 70_000 });
    expect(res.body.receipt.exchangeReturn).toMatchObject({ damagedRefund: 40_000 });
    expect(await prisma.posReturn.findUniqueOrThrow({ where: { number: res.body.returnNumber } })).toMatchObject({
      exchangeAmount: 30_000,
      refundMethod: "CASH",
    });
  });

  it("totals the day's refunds at what was paid, so the expected cash stays right", async () => {
    const day = await agent.get("/api/admin/pos/day").query({ locationId: shopId }).expect(200);
    const returns = await prisma.posReturn.findMany({ where: { locationId: shopId } });
    const paidOut = returns.reduce((s, r) => s + r.refundAmount - r.exchangeAmount, 0);
    // 54,000 + 120,000 + 38,000 + 102,000 + 60,000 + 48,000 + 35,000 + 0 + 40,000 paid back in cash.
    expect(paidOut).toBe(497_000);
    expect(day.body.report).toMatchObject({
      returnCount: 9,
      refunds: returns.reduce((s, r) => s + r.refundAmount, 0),
      cashRefunds: paidOut,
      exchangeCredit: 54_000 + 30_000,
    });
    expect(day.body.report.cashInDrawer).toBe(day.body.report.cashSales - paidOut);
  });
});

describe("pos returns are exchange only", () => {
  const stock = async (variantId: number) =>
    (await prisma.inventoryLevel.findFirstOrThrow({ where: { variantId, locationId: shopId } })).quantity;
  const alertFor = (returnNumber: string) =>
    prisma.posReturn
      .findUniqueOrThrow({ where: { number: returnNumber } })
      .then((r) => prisma.securityAlert.findUnique({ where: { dedupeKey: `pos-return-${r.id}` } }));

  it("rejects a straight return that is not damaged, and a damaged one without a note", async () => {
    const { orderNo, line } = await sell([{ variantId: v.a, qty: 1 }], 0, 60_000);
    const lines = [{ orderItemId: line("posret-test-a"), qty: 1 }];
    const plain = await agent.post(`/api/admin/pos/sales/${orderNo}/returns`).send({ lines, unusedConfirmed: true });
    expect(plain.status).toBe(400);
    expect(plain.body.error).toBe("Returns are exchange only — no refunds. Add the new items the customer is taking.");
    const noNote = await agent.post(`/api/admin/pos/sales/${orderNo}/returns`).send({ lines, damaged: true, reason: "bad" });
    expect(noNote.status).toBe(400);
    expect(await prisma.posReturn.count({ where: { order: { orderNo } } })).toBe(0);
  });

  it("damaged when bought: cash refund on its own, recorded DAMAGED, not restocked, owners notified", async () => {
    const { orderNo, line } = await sell([{ variantId: v.c, qty: 1 }], 0, 30_000);
    const before = await stock(v.c);
    const res = await giveBack(orderNo, [{ orderItemId: line("posret-test-c"), qty: 1 }]).expect(201);
    expect(res.body.receipt.returns[0]).toMatchObject({ refundMethod: "CASH", refundAmount: 30_000, damaged: true });
    expect((await stored(res.body.number)).items.map((i) => i.condition)).toEqual(["DAMAGED"]);
    expect(await stock(v.c)).toBe(before);
    await vi.waitFor(async () => {
      const alert = await alertFor(res.body.number);
      expect(alert).toMatchObject({ category: "SALE", kind: "pos-return" });
      expect(alert!.summary).toContain(`Damaged-item return ${res.body.number} at `);
      expect(alert!.summary).toContain(`on bill ${orderNo} (1 x posret-test-c); items ₹300, discount taken back ₹0, return value ₹300; cash refund ₹300; reason: Torn seam when bought; by `);
    });
  });

  it("equal amounts: the new bill is fully paid by the return, ₹0 to pay, items restocked", async () => {
    const { orderNo, line } = await sell([{ variantId: v.c, qty: 1 }], 0, 30_000);
    const before = await stock(v.c);
    const res = await agent
      .post(`/api/admin/pos/sales/${orderNo}/exchange`)
      .send({
        lines: [{ orderItemId: line("posret-test-c"), qty: 1 }],
        unusedConfirmed: true,
        sale: { locationId: shopId, lines: [{ variantId: v.c, qty: 1 }], payments: [] },
      })
      .expect(201);
    expect(res.body).toMatchObject({ returnedValue: 30_000, total: 30_000, netPayable: 0, netRefund: 0 });
    expect(await stock(v.c)).toBe(before);
  });

  it("a damaged item can still pay towards new items; nothing paid out, so no refund alert", async () => {
    const { orderNo, line } = await sell([{ variantId: v.c, qty: 1 }], 0, 30_000);
    const res = await agent
      .post(`/api/admin/pos/sales/${orderNo}/exchange`)
      .send({
        lines: [{ orderItemId: line("posret-test-c"), qty: 1 }],
        damaged: true,
        reason: "Stain when bought",
        sale: { locationId: shopId, lines: [{ variantId: v.b, qty: 1 }], payments: [{ method: "CASH", amount: 10_000 }] },
      })
      .expect(201);
    expect(res.body).toMatchObject({ returnedValue: 30_000, total: 40_000, netPayable: 10_000, netRefund: 0 });
    expect(res.body.receipt.exchangeReturn).toMatchObject({ damagedRefund: 0 });
    expect((await stored(res.body.returnNumber)).items.map((i) => i.condition)).toEqual(["DAMAGED"]);
    await vi.waitFor(async () => {
      const alert = await alertFor(res.body.returnNumber);
      expect(alert!.summary).toContain(`return value ₹300; exchanged for ${res.body.orderNo} (₹400); reason: Stain when bought`);
      expect(alert!.summary).not.toContain("cash refund");
    });
  });
});
