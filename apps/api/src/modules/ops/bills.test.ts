import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { cleanupTestCustomers, testPhone } from "../../test/helpers.js";
import { loginIpLimiter } from "../admin/routes.js";

const app = createApp();
const GROUP = 3;
const password = "bills-test-password";
// 2017-05 IST: no real POS bills exist that early, so the list holds exactly these fixtures.
const range = { from: "2017-05-01", to: "2017-05-31" };

async function cleanup() {
  // Returns restrict order deletes, and bills restrict their shop's delete, so they go first.
  await prisma.posReturn.deleteMany({ where: { number: { startsWith: "bills-R-" } } });
  await prisma.order.deleteMany({ where: { orderNo: { startsWith: "BLT" } } });
  await cleanupTestCustomers(GROUP);
  await prisma.location.deleteMany({ where: { code: { startsWith: "bills-" } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "bills-" } } });
}

async function login(username: string) {
  loginIpLimiter.reset();
  const agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
  return agent;
}

let shopA = 0;
let shopB = 0;
let ownerId = 0;
let anuId = 0;

beforeAll(async () => {
  await cleanup();
  const passwordHash = await argon2.hash(password);
  ownerId = (await prisma.user.create({ data: { username: "bills-owner", name: "Bills Owner", role: "OWNER", passwordHash } })).id;
  anuId = (await prisma.user.create({ data: { username: "bills-anu", name: "Bills Anu", role: "STAFF", passwordHash } })).id;
  await prisma.user.create({ data: { username: "bills-dev", name: "Bills Dev", role: "DEVELOPER", passwordHash } });
  await prisma.user.create({ data: { username: "bills-store", name: "Bills Store", role: "STORE_STAFF", passwordHash } });
  shopA = (await prisma.location.create({ data: { name: "Bills Shop A", code: "bills-a", type: "STORE", billPrefix: "BLTA" } })).id;
  shopB = (await prisma.location.create({ data: { name: "Bills Shop B", code: "bills-b", type: "STORE", billPrefix: "BLTB" } })).id;
  const meera = await prisma.customer.create({ data: { name: "bills-Meera Nair", phone: testPhone(GROUP, 1) } });
  const ravi = await prisma.customer.create({ data: { name: "bills-Ravi Kumar", phone: testPhone(GROUP, 2) } });
  const ship = { shipName: "Fixture", shipPhone: meera.phone, shipLine1: "1 Road", shipCity: "Kochi", shipState: "Kerala", shipPincode: "682001" };
  const sale = (
    orderNo: string,
    at: string,
    locationId: number,
    customerId: number,
    cashier: { id: number; name: string },
    money: { total: number; discount?: number; lineDiscount?: number; method?: "CASH" | "UPI" | "CARD"; exchangeCredit?: number },
  ) =>
    prisma.order.create({
      data: {
        ...ship,
        orderNo,
        customerId,
        channel: "POS",
        status: "DELIVERED",
        subtotal: money.total + (money.discount ?? 0),
        discount: money.discount ?? 0,
        total: money.total,
        createdAt: new Date(at),
        paidAt: new Date(at),
        items: {
          create: [{ productName: "bills-Romper", variantLabel: "0-3 M", sku: "bills-sku", price: money.total, mrp: money.total + 10000, qty: 1, lineDiscount: money.lineDiscount ?? 0 }],
        },
        payments: { create: [{ provider: "POS", providerOrderId: `${orderNo}-1`, method: money.method ?? "CASH", amount: money.total, status: "SUCCESS" }] },
        posSale: {
          create: { locationId, cashierId: cashier.id, cashierName: cashier.name, exchangeCredit: money.exchangeCredit ?? 0, createdAt: new Date(at) },
        },
      },
    });
  const owner = { id: ownerId, name: "Bills Owner" };
  const anu = { id: anuId, name: "Bills Anu" };
  const a12 = await sale("BLTA-00012", "2017-05-10T10:00:00+05:30", shopA, meera.id, owner, { total: 50000, discount: 2000, lineDiscount: 500 });
  await sale("BLTA-00013", "2017-05-10T23:30:00+05:30", shopA, ravi.id, anu, { total: 20000, method: "UPI" });
  await sale("BLTB-00012", "2017-05-11T12:00:00+05:30", shopB, ravi.id, owner, { total: 30000, exchangeCredit: 5000 });
  await sale("BLTB-00013", "2017-05-12T09:00:00+05:30", shopB, meera.id, anu, { total: 10000, method: "CARD" });
  await prisma.posReturn.create({
    data: { number: "bills-R-1", orderId: a12.id, locationId: shopA, refundMethod: "CASH", refundAmount: 8000, cashierId: ownerId, cashierName: "Bills Owner" },
  });
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

type Row = { orderNo: string; shop: { id: number }; returnCount: number; exchange: boolean; itemCount: number; methods: string[] };
const numbers = (body: { items: Row[] }) => body.items.map((r) => r.orderNo);

describe("ops bills", () => {
  it("is for owners and developers only", async () => {
    expect((await request(app).get("/api/admin/ops/bills").query(range)).status).toBe(401);
    for (const user of ["bills-anu", "bills-store"]) {
      const agent = await login(user);
      expect((await agent.get("/api/admin/ops/bills").query(range)).status).toBe(403);
      expect((await agent.get("/api/admin/ops/bills/BLTA-00012")).status).toBe(403);
    }
    const dev = await login("bills-dev");
    expect((await dev.get("/api/admin/ops/bills").query(range)).status).toBe(200);
  });

  it("lists every shop's bills newest first, with totals for the whole filtered set", async () => {
    const agent = await login("bills-owner");
    const res = await agent.get("/api/admin/ops/bills").query(range);
    expect(res.status).toBe(200);
    expect(numbers(res.body)).toEqual(["BLTB-00013", "BLTB-00012", "BLTA-00013", "BLTA-00012"]);
    expect(res.body.items[3]).toMatchObject({ itemCount: 1, methods: ["CASH"], returnCount: 1, refunded: 8000, cashierName: "Bills Owner" });
    expect(res.body.items[3].customer).toMatchObject({ name: "bills-Meera Nair" });
    expect(res.body.totals).toEqual({ bills: 4, sales: 110000, returns: 8000, netSales: 102000, discounts: 2500, credits: 0 });
    expect(res.body.shops).toEqual(expect.arrayContaining([{ id: shopA, name: "Bills Shop A", billPrefix: "BLTA" }]));
    expect(res.body.cashiers).toEqual([
      { id: anuId, name: "Bills Anu" },
      { id: ownerId, name: "Bills Owner" },
    ]);
  });

  it("filters by shop, IST day, cashier, payment method and returns", async () => {
    const agent = await login("bills-owner");
    const list = async (q: Record<string, string | number>) => (await agent.get("/api/admin/ops/bills").query({ ...range, ...q })).body;
    expect(numbers(await list({ locationId: shopA }))).toEqual(["BLTA-00013", "BLTA-00012"]);
    // 23:30 IST on the 10th stays on the 10th.
    expect(numbers(await list({ from: "2017-05-10", to: "2017-05-10" }))).toEqual(["BLTA-00013", "BLTA-00012"]);
    expect(numbers(await list({ cashierId: anuId }))).toEqual(["BLTB-00013", "BLTA-00013"]);
    expect(numbers(await list({ method: "UPI" }))).toEqual(["BLTA-00013"]);
    const withReturns = await list({ returns: "yes" });
    expect(numbers(withReturns)).toEqual(["BLTB-00012", "BLTA-00012"]);
    expect(withReturns.items[0].exchange).toBe(true);
    expect((await list({ locationId: shopB })).totals).toMatchObject({ bills: 2, sales: 40000, returns: 0, netSales: 40000 });
  });

  it("searches by bill number, short number, phone and name", async () => {
    const agent = await login("bills-owner");
    const search = async (q: string) => numbers((await agent.get("/api/admin/ops/bills").query({ ...range, q })).body);
    expect(await search("blta-00012")).toEqual(["BLTA-00012"]);
    expect(await search("12")).toEqual(["BLTB-00012", "BLTA-00012"]);
    expect(await search(testPhone(GROUP, 2).slice(-10))).toEqual(["BLTB-00012", "BLTA-00013"]);
    expect(await search("meera")).toEqual(["BLTB-00013", "BLTA-00012"]);
  });

  it("pages server-side and keeps the totals for the whole set", async () => {
    const agent = await login("bills-owner");
    const page = async (n: number) => (await agent.get("/api/admin/ops/bills").query({ ...range, page: n, pageSize: 3 })).body;
    const first = await page(1);
    const second = await page(2);
    expect(numbers(first)).toEqual(["BLTB-00013", "BLTB-00012", "BLTA-00013"]);
    expect(numbers(second)).toEqual(["BLTA-00012"]);
    expect(second).toMatchObject({ page: 2, pageSize: 3, totals: { bills: 4 } });
  });

  it("rejects a bad query", async () => {
    const agent = await login("bills-owner");
    expect((await agent.get("/api/admin/ops/bills").query({ from: "2017-05-31", to: "2017-05-01" })).status).toBe(400);
    expect((await agent.get("/api/admin/ops/bills").query({ ...range, method: "CHEQUE" })).status).toBe(400);
    expect((await agent.get("/api/admin/ops/bills").query({ ...range, pageSize: 500 })).status).toBe(400);
  });

  it("opens a bill's full receipt and answers 404 for an unknown bill", async () => {
    const agent = await login("bills-owner");
    const res = await agent.get("/api/admin/ops/bills/BLTA-00012");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      orderNo: "BLTA-00012",
      shop: { id: shopA, billPrefix: "BLTA" },
      cashierName: "Bills Owner",
      discount: 2000,
      total: 50000,
      returns: [{ number: "bills-R-1", refundAmount: 8000 }],
    });
    expect(res.body.items[0]).toMatchObject({ mrp: 60000, price: 50000, lineDiscount: 500 });
    expect((await agent.get("/api/admin/ops/bills/BLTA-99999")).status).toBe(404);
  });
});
