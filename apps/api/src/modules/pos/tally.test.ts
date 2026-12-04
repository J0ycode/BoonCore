import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";
import { todayYmd } from "./cash.js";
import { dayReport, finalizeDay, finalizePastDays } from "./service.js";

// Integration tests against the dev database. Every row created here is prefixed tally- / TALLY-TEST and removed again.
const app = createApp();
const username = "tally-cashier";
const password = "tally-correct-horse-battery";
const SLUG = "tally-test-product";
const SHOP_CODE = "TALLY-TEST-SHOP";
const today = todayYmd();
const shift = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Noon IST on a day, inside that day's range. */
const noonOf = (day: string) => new Date(`${day}T12:00:00+05:30`);
const denominations = (fiveHundreds: number) => ({ "500": fiveHundreds, "200": 0, "100": 0, "50": 0, "20": 0, "10": 0, coins: 0 });

type Agent = ReturnType<typeof request.agent>;
let agent: Agent;
let shopId = 0;
let variantId = 0;

const sell = async () =>
  (
    await agent
      .post("/api/admin/pos/sales")
      .send({ locationId: shopId, lines: [{ variantId, qty: 1 }], payments: [{ method: "CASH", amount: 10_000 }] })
      .expect(201)
  ).body.orderNo as string;
const moveSaleTo = (orderNo: string, day: string) => prisma.order.update({ where: { orderNo }, data: { createdAt: noonOf(day) } });
const tally = (body: Record<string, unknown>) => agent.post("/api/admin/pos/day/tally").send({ locationId: shopId, ...body });
const row = (day: string) => prisma.posDayClose.findUnique({ where: { locationId_day: { locationId: shopId, day } } });

async function cleanup() {
  const shop = await prisma.location.findUnique({ where: { code: SHOP_CODE } });
  if (shop) {
    const orders = await prisma.posSale.findMany({ where: { locationId: shop.id }, select: { orderId: true } });
    await prisma.posDayClose.deleteMany({ where: { locationId: shop.id } });
    await prisma.posDayOpen.deleteMany({ where: { locationId: shop.id } });
    await prisma.posCashEntry.deleteMany({ where: { locationId: shop.id } });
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
  const cashier = await prisma.user.create({ data: { username, name: "Tally Cashier", role: "STAFF", passwordHash: await argon2.hash(password) } });
  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "tally Test Bib",
      slug: SLUG,
      description: "test",
      price: 10_000,
      mrp: 10_000,
      categoryId: category.id,
      variants: { create: [{ sku: "tally-test-a", label: "A", price: 10_000, mrp: 10_000, sortOrder: 0 }] },
    },
    include: { variants: true },
  });
  variantId = product.variants[0].id;
  shopId = (await prisma.location.create({ data: { name: "tally Test Shop", code: SHOP_CODE, billPrefix: `T${SHOP_CODE}`, type: "STORE" } })).id;
  await prisma.staffLocation.create({ data: { userId: cashier.id, locationId: shopId } });
  await prisma.inventoryLevel.create({ data: { variantId, locationId: shopId, quantity: 20 } });
  agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("pos day tally", () => {
  it("saves today's tally many times, upserting one row, and blocks nothing", async () => {
    await agent.post("/api/admin/pos/day/open").send({ locationId: shopId, openingFloat: 50_000 }).expect(201);
    await sell();
    const first = await tally({ denominations: denominations(1), note: "first" }).expect(201);
    expect(first.body.closed).toMatchObject({ saveCount: 1, saleCount: 1, expectedCash: 60_000, countedCash: 50_000, finalizedAt: null });

    // After a save: sales, cash entries and the float still work, and the next save includes them.
    await sell();
    await agent.post("/api/admin/pos/cash").send({ locationId: shopId, type: "PAY_IN", category: "CHANGE_TOP_UP", amount: 5_000 }).expect(201);
    await agent.post("/api/admin/pos/day/open").send({ locationId: shopId, openingFloat: 40_000 }).expect(201);
    const second = await tally({ denominations: denominations(2) }).expect(201);
    expect(second.body.closed).toMatchObject({
      id: first.body.closed.id,
      saveCount: 2,
      saleCount: 2,
      openingFloat: 40_000,
      payInsTotal: 5_000,
      expectedCash: 40_000 + 20_000 + 5_000,
      countedCash: 100_000,
      variance: 35_000,
      note: null,
      lastSavedByName: "Tally Cashier",
      noTally: false,
    });
    expect(await prisma.posDayClose.count({ where: { locationId: shopId } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "pos.tally_saved", targetId: String(first.body.closed.id) } })).toBe(2);
  });

  it("keeps every save as history, newest first, and the day report prefills from the latest", async () => {
    const report = await agent.get("/api/admin/pos/day").query({ locationId: shopId, day: today }).expect(200);
    expect(report.body.closed).toMatchObject({ saveCount: 2, countedCash: 100_000, denominations: denominations(2), note: null });
    expect(report.body.closed.saves).toBeUndefined();
    expect(report.body.tallySaves).toHaveLength(2);
    expect(report.body.tallySaves[0]).toMatchObject({ countedCash: 100_000, variance: 35_000, note: null, savedByName: "Tally Cashier" });
    expect(report.body.tallySaves[1]).toMatchObject({ countedCash: 50_000, expectedCash: 60_000, note: "first", denominations: denominations(1) });

    const third = await tally({ denominations: denominations(3), note: "recount" }).expect(201);
    expect(third.body.closed).toMatchObject({ saveCount: 3, countedCash: 150_000, note: "recount" });
    expect(third.body.tallySaves.map((s: { countedCash: number }) => s.countedCash)).toEqual([150_000, 100_000, 50_000]);
    expect(await prisma.posTallySave.count({ where: { dayCloseId: third.body.closed.id } })).toBe(3);
  });

  it("finalizes a past day with full-day totals and the last counted cash", async () => {
    const day = shift(-1);
    await prisma.posDayOpen.create({ data: { locationId: shopId, day, openingFloat: 30_000, openedById: 0, openedByName: "test" } });
    await moveSaleTo(await sell(), day);
    // The last save of that day, made before a later sale.
    await prisma.posDayClose.create({
      data: {
        ...{ saleCount: 1, grossSales: 10_000, discounts: 0, netSales: 10_000, cashSales: 10_000, cardSales: 0, upiSales: 0 },
        ...{ returnCount: 0, refunds: 0, cashRefunds: 0, cardRefunds: 0, upiRefunds: 0, cashInDrawer: 10_000 },
        locationId: shopId,
        day,
        openingFloat: 30_000,
        expectedCash: 40_000,
        countedCash: 40_000,
        variance: 0,
        denominations: denominations(0),
        note: "evening count",
        saveCount: 3,
        lastSavedById: 0,
        lastSavedByName: "test",
        lastSavedAt: noonOf(day),
      },
    });
    await moveSaleTo(await sell(), day);

    expect(await finalizeDay(shopId, day)).toBe(true);
    expect(await row(day)).toMatchObject({
      saleCount: 2,
      cashSales: 20_000,
      expectedCash: 50_000,
      countedCash: 40_000,
      variance: -10_000,
      note: "evening count",
      saveCount: 3,
      noTally: false,
      finalizedAt: expect.any(Date),
    });
  });

  it("finalizes a day with activity but no tally, and skips days without any", async () => {
    const day = shift(-2);
    await moveSaleTo(await sell(), day);
    expect(await finalizeDay(shopId, day)).toBe(true);
    expect(await row(day)).toMatchObject({ saleCount: 1, expectedCash: 10_000, countedCash: null, variance: null, noTally: true, saveCount: 0 });
    expect(await finalizeDay(shopId, shift(-3))).toBe(false);
    expect(await row(shift(-3))).toBeNull();
  });

  it("shows the last counted close of an earlier day as previousClose, skipping days without a count", async () => {
    const report = await agent.get("/api/admin/pos/day").query({ locationId: shopId, day: today }).expect(200);
    expect(report.body.previousClose).toMatchObject({
      day: shift(-1),
      countedCash: 40_000,
      denominations: denominations(0),
      note: "evening count",
      lastSavedByName: "test",
    });
    const older = await agent.get("/api/admin/pos/day").query({ locationId: shopId, day: shift(-2) }).expect(200);
    expect(older.body.previousClose).toBeNull();
  });

  it("hides a previous count older than the staff 7-day window, but the service still finds it", async () => {
    const day = shift(-12);
    await prisma.posDayClose.create({
      data: {
        ...{ saleCount: 0, grossSales: 0, discounts: 0, netSales: 0, cashSales: 0, cardSales: 0, upiSales: 0 },
        ...{ returnCount: 0, refunds: 0, cashRefunds: 0, cardRefunds: 0, upiRefunds: 0, cashInDrawer: 0 },
        locationId: shopId,
        day,
        countedCash: 20_000,
        variance: 0,
        saveCount: 1,
        lastSavedByName: "test",
        lastSavedAt: noonOf(day),
      },
    });
    expect((await dayReport(shopId, shift(-2))).previousClose).toMatchObject({ day, countedCash: 20_000 });
    const staffView = await agent.get("/api/admin/pos/day").query({ locationId: shopId, day: shift(-2) }).expect(200);
    expect(staffView.body.previousClose).toBeNull();
  });

  it("finalizing again changes nothing", async () => {
    const before = await row(shift(-1));
    await moveSaleTo(await sell(), shift(-1));
    expect(await finalizeDay(shopId, shift(-1))).toBe(false);
    await finalizePastDays(new Date(), shopId);
    expect(await row(shift(-1))).toEqual(before);
    // Today is never finalized by the automatic close.
    expect((await row(today))?.finalizedAt).toBeNull();
    await expect(finalizeDay(shopId, today)).rejects.toThrow("Only a past day");
  });

  it("past days are read-only", async () => {
    expect((await tally({ day: shift(-1), denominations: denominations(1) })).status).toBe(409);
    expect((await agent.post("/api/admin/pos/day/open").send({ locationId: shopId, day: shift(-1), openingFloat: 0 })).status).toBe(409);
    const entry = await prisma.posCashEntry.create({
      data: { locationId: shopId, day: new Date(`${shift(-1)}T00:00:00.000Z`), type: "EXPENSE", category: "CLEANING", amount: 100, createdById: 0, createdByName: "test" },
    });
    expect((await agent.post(`/api/admin/pos/cash/${entry.id}/void`).send({ reason: "too late" })).status).toBe(409);
    const past = await agent.get("/api/admin/pos/day").query({ locationId: shopId, day: shift(-1) }).expect(200);
    expect(past.body.closed.finalizedAt).not.toBeNull();
  });
});

describe("pos day summary", () => {
  it("nets sold bills minus refunds and counts sale bills only, leaving out a cancelled bill", async () => {
    const day = shift(-3);
    const [kept, returned, voided] = [await sell(), await sell(), await sell()];
    for (const orderNo of [kept, returned, voided]) await moveSaleTo(orderNo, day);
    await prisma.order.update({ where: { orderNo: voided }, data: { status: "CANCELLED", cancelledReason: "test void" } });
    const order = await prisma.order.findUniqueOrThrow({ where: { orderNo: returned } });
    const cashier = await prisma.user.findUniqueOrThrow({ where: { username } });
    await prisma.posReturn.create({
      data: {
        number: `${SHOP_CODE}-R1`,
        orderId: order.id,
        locationId: shopId,
        refundMethod: "CASH",
        refundAmount: 4_000,
        cashierId: cashier.id,
        cashierName: cashier.name,
        createdAt: noonOf(day),
      },
    });

    const res = await agent.get("/api/admin/pos/day").query({ locationId: shopId, day }).expect(200);
    expect(res.body.report).toMatchObject({ billCount: 2, netAfterReturns: 16_000, returnCount: 1, refunds: 4_000 });

    const empty = await agent.get("/api/admin/pos/day").query({ locationId: shopId, day: shift(-4) }).expect(200);
    expect(empty.body.report).toMatchObject({ billCount: 0, netAfterReturns: 0 });
  });
});
