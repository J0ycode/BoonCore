import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";

// Integration tests against the dev database. Every row here is tagged so cleanup only removes this file's data.
const app = createApp();
const password = "correct-horse-battery-staple";
const owner = "coupons-test-owner@boonbaby.test";
const store = "coupons-test-store@boonbaby.test";
const email = "coupons-test-customer@boonbaby.test";
let agent: ReturnType<typeof request.agent>;
let storeAgent: ReturnType<typeof request.agent>;

const hoursFromNow = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const base = { type: "PERCENT", value: 10 } as const;

async function cleanup() {
  await prisma.order.deleteMany({ where: { customer: { email } } });
  await prisma.customer.deleteMany({ where: { email } });
  await prisma.coupon.deleteMany({ where: { code: { startsWith: "CPNT" } } });
  await prisma.auditLog.deleteMany({ where: { actor: { username: { in: [owner, store] } } } });
  await prisma.user.deleteMany({ where: { username: { in: [owner, store] } } });
}

async function login(username: string) {
  const a = request.agent(app);
  await a.post("/api/admin/auth/login").send({ username, password }).expect(200);
  return a;
}

beforeAll(async () => {
  await cleanup();
  const passwordHash = await argon2.hash(password);
  await prisma.user.create({ data: { username: owner, name: "Coupon Owner", role: "OWNER", passwordHash } });
  await prisma.user.create({ data: { username: store, name: "Coupon Store", role: "STORE_STAFF", passwordHash } });
  agent = await login(owner);
  storeAgent = await login(store);
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("admin coupons access", () => {
  it("needs a staff login and owner or developer role", async () => {
    await request(app).get("/api/admin/coupons").expect(401);
    await storeAgent.get("/api/admin/coupons").expect(403);
    await storeAgent.post("/api/admin/coupons").send({ ...base, code: "CPNTSTORE" }).expect(403);
  });
});

describe("admin coupons", () => {
  it("creates a coupon with an uppercase unique code and logs it", async () => {
    const res = await agent
      .post("/api/admin/coupons")
      .send({ ...base, code: "cpnt-ten", minRequirement: "SUBTOTAL", minSubtotal: 99_900, minQuantity: 4, maxDiscount: 50_000, note: "Diwali" })
      .expect(201);
    expect(res.body.coupon).toMatchObject({
      code: "CPNT-TEN",
      minRequirement: "SUBTOTAL",
      minSubtotal: 99_900,
      minQuantity: 0,
      maxDiscount: 50_000,
      status: "active",
      note: "Diwali",
    });
    const dup = await agent.post("/api/admin/coupons").send({ ...base, code: "CPNT-ten" });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe("A coupon with this code already exists");
    const log = await prisma.auditLog.findFirst({ where: { action: "coupon.created", targetId: String(res.body.coupon.id) } });
    expect(log?.fields).toEqual(["code:CPNT-TEN"]);
  });

  it("rejects bad values with a readable message", async () => {
    const cases: [object, string][] = [
      [{ ...base, code: "CPNTBAD1", value: 150 }, "A percentage must be between 1 and 100"],
      [{ code: "CPNTBAD2", type: "FLAT", value: 50 }, "A fixed amount must be at least ₹1"],
      [{ ...base, code: "CPNTBAD3", minRequirement: "QUANTITY", minQuantity: 0 }, "Enter a minimum quantity of at least 1 item"],
      [{ ...base, code: "CPNTBAD4", startsAt: hoursFromNow(2), endsAt: hoursFromNow(1) }, "The end date must be after the start date"],
    ];
    for (const [body, error] of cases) {
      const res = await agent.post("/api/admin/coupons").send(body);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe(error);
    }
    await agent.post("/api/admin/coupons").send({ ...base, code: "CPNT BAD" }).expect(400);
  });

  it("stores free shipping with no value or cap", async () => {
    const res = await agent.post("/api/admin/coupons").send({ code: "CPNTSHIP", type: "FREE_SHIPPING", value: 25, maxDiscount: 100 }).expect(201);
    expect(res.body.coupon).toMatchObject({ type: "FREE_SHIPPING", value: 0, maxDiscount: null, minRequirement: "NONE" });
  });

  it("lists with search and a status filter", async () => {
    await agent.post("/api/admin/coupons").send({ ...base, code: "CPNTSOON", startsAt: hoursFromNow(5) }).expect(201);
    await agent.post("/api/admin/coupons").send({ ...base, code: "CPNTOLD", startsAt: hoursFromNow(-5), endsAt: hoursFromNow(-1) }).expect(201);
    await agent.post("/api/admin/coupons").send({ ...base, code: "CPNTOFF", active: false }).expect(201);
    const codes = async (status: string) =>
      ((await agent.get(`/api/admin/coupons?q=cpnt&status=${status}`).expect(200)).body.coupons as { code: string }[]).map((c) => c.code).sort();
    expect(await codes("scheduled")).toEqual(["CPNTSOON"]);
    expect(await codes("expired")).toEqual(["CPNTOLD"]);
    expect(await codes("disabled")).toEqual(["CPNTOFF"]);
    expect(await codes("active")).toEqual(["CPNT-TEN", "CPNTSHIP"]);
    const all = await agent.get("/api/admin/coupons?q=cpnt").expect(200);
    expect(all.body.total).toBe(5);
    await agent.get("/api/admin/coupons?status=bogus").expect(400);
  });

  it("shows usage stats, and a used coupon can be disabled but not deleted", async () => {
    const coupon = await prisma.coupon.findUniqueOrThrow({ where: { code: "CPNT-TEN" } });
    const customer = await prisma.customer.create({ data: { name: "Coupon Test Parent", email } });
    const ship = { shipName: "Asha", shipPhone: "9876543210", shipLine1: "12 MG Road", shipCity: "Kochi", shipState: "Kerala", shipPincode: "682001" };
    await prisma.order.createMany({
      data: [
        { ...ship, orderNo: "CPNT-1", customerId: customer.id, couponId: coupon.id, couponCode: coupon.code, status: "PAID", subtotal: 100_000, discount: 10_000, total: 90_000 },
        { ...ship, orderNo: "CPNT-2", customerId: customer.id, couponId: coupon.id, couponCode: coupon.code, status: "CANCELLED", subtotal: 100_000, discount: 10_000, total: 90_000 },
      ],
    });
    await prisma.coupon.update({ where: { id: coupon.id }, data: { usedCount: 1 } });

    const detail = await agent.get(`/api/admin/coupons/${coupon.id}`).expect(200);
    expect(detail.body.stats).toEqual({ timesUsed: 1, paidOrders: 1, totalDiscount: 10_000, totalSales: 90_000 });
    expect(detail.body.recentOrders.map((o: { orderNo: string }) => o.orderNo).sort()).toEqual(["CPNT-1", "CPNT-2"]);

    const del = await agent.delete(`/api/admin/coupons/${coupon.id}`);
    expect(del.status).toBe(409);
    const off = await agent.put(`/api/admin/coupons/${coupon.id}`).send({ ...base, code: coupon.code, maxDiscount: 50_000, active: false }).expect(200);
    expect(off.body.coupon.status).toBe("disabled");
    const log = await prisma.auditLog.findFirst({ where: { action: "coupon.updated", targetId: String(coupon.id) } });
    expect(log?.fields.sort()).toEqual(["active", "minSubtotal", "note"]);
  });

  it("deletes a coupon that was never used", async () => {
    const { id } = await prisma.coupon.findUniqueOrThrow({ where: { code: "CPNTOFF" } });
    await agent.delete(`/api/admin/coupons/${id}`).expect(204);
    expect(await prisma.coupon.findUnique({ where: { id } })).toBeNull();
    await agent.get(`/api/admin/coupons/${id}`).expect(404);
  });
});
