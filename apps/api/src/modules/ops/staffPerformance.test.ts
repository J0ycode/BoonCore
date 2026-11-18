import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { cleanupTestCustomers, testPhone } from "../../test/helpers.js";
import { loginIpLimiter } from "../admin/routes.js";

const app = createApp();
const GROUP = 11;
const password = "perf-test-password";
// 2018-07 IST: no real POS sales exist that early, so the report holds exactly these fixtures.
const range = { from: "2018-07-01", to: "2018-07-31" };

async function cleanup() {
  // Returns restrict order deletes, so they go first.
  await prisma.posReturn.deleteMany({ where: { number: { startsWith: "perf-R-" } } });
  await prisma.order.deleteMany({ where: { orderNo: { startsWith: "perf-T-" } } });
  await cleanupTestCustomers(GROUP);
  await prisma.user.deleteMany({ where: { username: { startsWith: "perf-" } } });
}

let shopId = 0;
let ownerId = 0;
let anuId = 0;
let testId = 0;

beforeAll(async () => {
  await cleanup();
  const passwordHash = await argon2.hash(password);
  ownerId = (await prisma.user.create({ data: { username: "perf-owner", name: "Perf Owner", role: "OWNER", passwordHash } })).id;
  anuId = (await prisma.user.create({ data: { username: "perf-anu", name: "Perf Anu", role: "STAFF", passwordHash } })).id;
  testId = (await prisma.user.create({ data: { username: "perf-tester", name: "Perf Tester", role: "TEST", passwordHash } })).id;
  const customer = await prisma.customer.create({ data: { name: "perf-Fixture", phone: testPhone(GROUP, 1) } });
  shopId = (await prisma.location.findFirstOrThrow({ select: { id: true } })).id;
  const ship = { shipName: "Fixture", shipPhone: customer.phone, shipLine1: "1 Road", shipCity: "Kochi", shipState: "Kerala", shipPincode: "682001" };
  let n = 0;
  const sale = (total: number, at: string, cashierId: number, assistedById: number | null, status: "PAID" | "CANCELLED" = "PAID") =>
    prisma.order.create({
      data: {
        ...ship,
        orderNo: `perf-T-${++n}`,
        customerId: customer.id,
        channel: "POS",
        status,
        subtotal: total,
        total,
        paidAt: new Date(at),
        posSale: { create: { locationId: shopId, cashierId, cashierName: "x", assistedById, assistedByName: assistedById ? "x" : null } },
      },
    });
  // Owner bills everything; Anu helps on two bills; the TEST account bills one and helps on one.
  const big = await sale(50000, "2018-07-10T11:00:00+05:30", ownerId, anuId);
  await sale(20000, "2018-07-10T23:30:00+05:30", ownerId, anuId);
  await sale(10000, "2018-07-11T10:00:00+05:30", ownerId, ownerId);
  await sale(5000, "2018-07-11T12:00:00+05:30", ownerId, testId);
  await sale(70000, "2018-07-12T12:00:00+05:30", testId, null);
  await sale(99000, "2018-07-12T13:00:00+05:30", ownerId, anuId, "CANCELLED");
  await prisma.posReturn.create({
    data: { number: "perf-R-1", orderId: big.id, locationId: shopId, refundMethod: "CASH", refundAmount: 8000, cashierId: ownerId, cashierName: "x" },
  });
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("staff performance report", () => {
  it("ranks staff by billed plus assisted value, nets returns and leaves out TEST accounts", async () => {
    loginIpLimiter.reset();
    const agent = request.agent(app);
    await agent.post("/api/admin/auth/login").send({ username: "perf-owner", password }).expect(200);
    const res = await agent.get("/api/admin/ops/reports/staff-performance").query({ ...range, locationId: shopId });
    expect(res.status).toBe(200);
    const rows = res.body.staff.map((s: { staffId: number }) => s.staffId);
    expect(rows).toEqual([ownerId, anuId]);
    expect(res.body.staff[0]).toMatchObject({ billedBills: 4, billedValue: 85000, assistedBills: 0, value: 85000, avgBill: 21250, returns: 8000 });
    expect(res.body.staff[1]).toMatchObject({ role: "STAFF", billedBills: 0, assistedBills: 2, assistedValue: 70000, avgBill: 35000, returns: 8000 });
    expect(res.body.totals).toEqual({ bills: 4, value: 85000, assistedBills: 2, returns: 8000 });
    // 23:30 IST on the 10th stays on the 10th.
    expect(res.body.series).toEqual([
      { day: "2018-07-10", bills: 2, value: 70000 },
      { day: "2018-07-11", bills: 2, value: 15000 },
    ]);
    expect((await agent.get("/api/admin/ops/reports/staff-performance").query({ from: "2018-07-31", to: "2018-07-01" })).status).toBe(400);
  });
});
