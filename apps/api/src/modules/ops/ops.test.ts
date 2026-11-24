import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { cleanupTestCustomers, testPhone } from "../../test/helpers.js";
import { loginIpLimiter } from "../admin/routes.js";
import { reauthLimiter } from "../credentials/reauth.js";
import { assertDeveloperRemains, assertFullAccessRemains } from "./staff.js";

const app = createApp();
const GROUP = 9;
const password = "ops-test-password";
const admin = "ops-test-admin";
const staffUser = "ops-test-staff";
const developer = "ops-test-dev";
const ownerUser = "ops-test-owner2";

async function cleanup() {
  await cleanupTestCustomers(GROUP);
  await prisma.user.deleteMany({ where: { username: { startsWith: "ops-" } } });
}

async function login(username: string, pass = password) {
  // Tests log in more often than the real limits allow.
  loginIpLimiter.reset();
  reauthLimiter.reset();
  const agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password: pass }).expect(200);
  return agent;
}

let adminId = 0;
let devId = 0;
let ownerId = 0;
let customerId = 0;
let shop = { id: 0, name: "" };

beforeAll(async () => {
  await cleanup();
  const passwordHash = await argon2.hash(password);
  adminId = (await prisma.user.create({ data: { username: admin, name: "Ops Admin", role: "OWNER", passwordHash } })).id;
  await prisma.user.create({ data: { username: staffUser, name: "Ops Staff", role: "STAFF", passwordHash } });
  devId = (await prisma.user.create({ data: { username: developer, name: "Ops Developer", role: "DEVELOPER", passwordHash } })).id;
  ownerId = (await prisma.user.create({ data: { username: ownerUser, name: "Ops Owner", role: "OWNER", passwordHash } })).id;
  const customer = await prisma.customer.create({
    data: { name: "ops-Meera Fixture", phone: testPhone(GROUP, 1), email: "ops-meera@boonbaby.test" },
  });
  customerId = customer.id;
  shop = await prisma.location.findFirstOrThrow({ select: { id: true, name: true } });
  const ship = {
    shipName: "Meera",
    shipPhone: customer.phone,
    shipLine1: "1 Test Road",
    shipCity: "Kochi",
    shipState: "Kerala",
    shipPincode: "682001",
  };
  // 2019-03-15 IST: no real orders exist that early, so report totals are exactly these fixtures.
  await prisma.order.create({
    data: {
      ...ship,
      orderNo: "ops-T-1",
      customerId,
      channel: "ONLINE",
      status: "PAID",
      subtotal: 100000,
      discount: 10000,
      total: 90000,
      couponCode: "OPS10",
      paidAt: new Date("2019-03-15T10:00:00+05:30"),
      items: { create: [{ productName: "ops-Romper", variantLabel: "0-3 M", sku: "ops-sku-1", price: 50000, mrp: 60000, qty: 2 }] },
    },
  });
  await prisma.order.create({
    data: {
      ...ship,
      orderNo: "ops-T-2",
      customerId,
      channel: "POS",
      status: "DELIVERED",
      subtotal: 30000,
      total: 30000,
      // 23:30 IST is still the 15th in IST although it is 18:00 UTC.
      paidAt: new Date("2019-03-15T23:30:00+05:30"),
      items: { create: [{ productName: "ops-Bib", variantLabel: "Free", sku: "ops-sku-2", price: 10000, mrp: 10000, qty: 3 }] },
      posSale: { create: { locationId: shop.id, cashierId: adminId, cashierName: "Ops Admin" } },
    },
  });
  await prisma.order.create({
    data: {
      ...ship,
      orderNo: "ops-T-3",
      customerId,
      status: "CANCELLED",
      subtotal: 5000,
      total: 5000,
      paidAt: new Date("2019-03-15T12:00:00+05:30"),
    },
  });
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("ops staff management", () => {
  const confirm = { currentPassword: password };

  it("is DEVELOPER only", async () => {
    for (const username of [staffUser, admin]) {
      const agent = await login(username);
      expect((await agent.get("/api/admin/ops/staff")).status).toBe(403);
      expect((await agent.post("/api/admin/ops/staff").send({})).status).toBe(403);
      expect((await agent.get(`/api/admin/ops/staff/${ownerId}`)).status).toBe(403);
      expect((await agent.patch(`/api/admin/ops/staff/${ownerId}`).send({ name: "X" })).status).toBe(403);
      expect((await agent.post(`/api/admin/ops/staff/${ownerId}/password`).send({ password: "secret1", ...confirm })).status).toBe(403);
      expect((await agent.post(`/api/admin/ops/staff/${ownerId}/sign-out`)).status).toBe(403);
    }
    expect((await (await login(staffUser)).get("/api/admin/ops/customers")).status).toBe(403);
    expect((await (await login(admin)).get("/api/admin/ops/customers")).status).toBe(200);
    expect((await (await login(developer)).get("/api/admin/ops/staff")).status).toBe(200);
    expect((await request(app).get("/api/admin/ops/staff")).status).toBe(401);
  });

  it("creates staff who can then log in", async () => {
    const agent = await login(developer);
    const body = { name: "Ops Cashier", username: "OPS-New-Cashier", role: "STORE_STAFF", password: "secret1" };
    expect((await agent.post("/api/admin/ops/staff").send(body)).status).toBe(400);
    const res = await agent.post("/api/admin/ops/staff").send({ ...body, ...confirm });
    expect(res.status).toBe(201);
    expect(res.body.staff).toMatchObject({ username: "ops-new-cashier", role: "STORE_STAFF", active: true, locations: [] });
    const dup = await agent
      .post("/api/admin/ops/staff")
      .send({ name: "X", username: "ops-new-cashier", role: "STAFF", password: "secret1", ...confirm });
    expect(dup.status).toBe(409);
    const short = await agent
      .post("/api/admin/ops/staff")
      .send({ name: "X", username: "ops-short", role: "STAFF", password: "12345", ...confirm });
    expect(short.status).toBe(400);
    const me = await (await login("ops-new-cashier", "secret1")).get("/api/admin/auth/me");
    expect(me.body.user).toMatchObject({ username: "ops-new-cashier", role: "STORE_STAFF" });
  });

  it("deactivating needs your password, ends sessions and blocks login", async () => {
    const devAgent = await login(developer);
    const { id } = await prisma.user.findUniqueOrThrow({ where: { username: "ops-new-cashier" } });
    const cashier = await login("ops-new-cashier", "secret1");
    expect((await devAgent.patch(`/api/admin/ops/staff/${id}`).send({ active: false })).status).toBe(400);
    const res = await devAgent.patch(`/api/admin/ops/staff/${id}`).send({ active: false, ...confirm });
    expect(res.body.staff.active).toBe(false);
    expect((await cashier.get("/api/admin/auth/me")).status).toBe(401);
    const again = await request(app).post("/api/admin/auth/login").send({ username: "ops-new-cashier", password: "secret1" });
    expect(again.status).toBe(403);
    expect(again.headers["set-cookie"]).toBeUndefined();
  });

  it("edits an owner's login ID, password and shops, ending only their sessions", async () => {
    const devAgent = await login(developer);
    const owner = await login(ownerUser);
    const shops = await storeShops();
    const res = await devAgent
      .patch(`/api/admin/ops/staff/${ownerId}`)
      .send({ username: "OPS-Owner-Renamed", password: "owner-new-pass", locationIds: shops, ...confirm });
    expect(res.status).toBe(200);
    expect(res.body.staff).toMatchObject({ username: "ops-owner-renamed", role: "OWNER" });
    expect(res.body.staff.locations.map((l: { id: number }) => l.id).sort()).toEqual([...shops].sort());
    expect((await owner.get("/api/admin/auth/me")).status).toBe(401);
    expect((await devAgent.get("/api/admin/auth/me")).status).toBe(200);
    loginIpLimiter.reset();
    const old = await request(app).post("/api/admin/auth/login").send({ username: ownerUser, password: "owner-new-pass" });
    expect(old.status).not.toBe(200);
    const me = await (await login("ops-owner-renamed", "owner-new-pass")).get("/api/admin/auth/me");
    expect(me.body.user).toMatchObject({ username: "ops-owner-renamed", role: "OWNER" });

    const log = await prisma.auditLog.findFirstOrThrow({
      where: { actorId: devId, action: "staff.update", targetId: String(ownerId) },
      orderBy: { id: "desc" },
    });
    expect([...log.fields].sort()).toEqual(["locationIds", "password", "username"]);
    expect(JSON.stringify(log)).not.toContain("owner-new-pass");

    // A name or shop change alone keeps their sessions and needs no password.
    const renamed = await login("ops-owner-renamed", "owner-new-pass");
    await devAgent.patch(`/api/admin/ops/staff/${ownerId}`).send({ name: "Ops Owner Two", locationIds: [] }).expect(200);
    expect((await renamed.get("/api/admin/auth/me")).status).toBe(200);
  });

  it("rejects a login ID clash with 409 and sensitive changes without the right password", async () => {
    const devAgent = await login(developer);
    const clash = await devAgent.patch(`/api/admin/ops/staff/${ownerId}`).send({ username: staffUser, ...confirm });
    expect(clash.status).toBe(409);
    for (const body of [{ username: "ops-x-1" }, { role: "STAFF" }, { password: "another-pass" }]) {
      expect((await devAgent.patch(`/api/admin/ops/staff/${ownerId}`).send(body)).status).toBe(400);
      const wrong = await devAgent.patch(`/api/admin/ops/staff/${ownerId}`).send({ ...body, currentPassword: "wrong-password" });
      expect(wrong.status).toBe(400);
    }
    expect(await prisma.user.findUniqueOrThrow({ where: { id: ownerId } })).toMatchObject({ username: "ops-owner-renamed", role: "OWNER" });
  });

  it("a developer cannot demote or deactivate themselves, and the last active developer stays", async () => {
    const agent = await login(developer);
    expect((await agent.patch(`/api/admin/ops/staff/${devId}`).send({ active: false, ...confirm })).status).toBe(400);
    expect((await agent.patch(`/api/admin/ops/staff/${devId}`).send({ role: "OWNER", ...confirm })).status).toBe(400);
    await expect(
      prisma.$transaction(async (tx) => {
        // Rolled back by the guard: leaves the test developer as the only active developer.
        await tx.user.updateMany({ where: { role: "DEVELOPER", id: { not: devId } }, data: { active: false } });
        await assertDeveloperRemains(tx, devId);
      }),
    ).rejects.toThrow("At least one active developer must remain");
    await expect(
      prisma.$transaction(async (tx) => {
        // Rolled back by the guard: leaves the test owner as the only active full-access account.
        await tx.user.updateMany({ where: { role: { in: ["DEVELOPER", "OWNER"] }, id: { not: adminId } }, data: { active: false } });
        await assertFullAccessRemains(tx, adminId);
      }),
    ).rejects.toThrow("At least one active developer or owner must remain");
  });

  it("changing your own login ID keeps this session", async () => {
    const agent = await login(developer);
    await agent.patch(`/api/admin/ops/staff/${devId}`).send({ username: "ops-test-dev-2", ...confirm }).expect(200);
    expect((await agent.get("/api/admin/auth/me")).body.user).toMatchObject({ username: "ops-test-dev-2" });
    await agent.patch(`/api/admin/ops/staff/${devId}`).send({ username: developer, ...confirm }).expect(200);
    expect((await agent.get("/api/admin/auth/me")).status).toBe(200);
  });

  it("password reset needs your password and ends that user's sessions", async () => {
    const devAgent = await login(developer);
    const staffAgent = await login(staffUser);
    const { id } = await prisma.user.findUniqueOrThrow({ where: { username: staffUser } });
    await devAgent.post(`/api/admin/ops/staff/${id}/password`).send({ password: "brand-new-pass" }).expect(400);
    await devAgent.post(`/api/admin/ops/staff/${id}/password`).send({ password: "brand-new-pass", ...confirm }).expect(204);
    expect((await staffAgent.get("/api/admin/auth/me")).status).toBe(401);
    await login(staffUser, "brand-new-pass");
    await prisma.user.update({ where: { id }, data: { passwordHash: await argon2.hash(password) } });
  });
});

async function storeShops() {
  const rows = await prisma.location.findMany({ where: { type: "STORE", active: true }, select: { id: true }, take: 2 });
  return rows.map((r) => r.id);
}

describe("ops CRM", () => {
  it("searches by name and phone and keeps notes and tags", async () => {
    const agent = await login(admin);
    const byName = await agent.get("/api/admin/ops/customers").query({ q: "ops-meera" });
    expect(byName.body.customers).toEqual([expect.objectContaining({ id: customerId, orderCount: 2, lifetimeValue: 120000 })]);
    const byPhone = await agent.get("/api/admin/ops/customers").query({ q: testPhone(GROUP, 1).slice(-10), channel: "POS" });
    expect(byPhone.body.customers.map((c: { id: number }) => c.id)).toEqual([customerId]);
    const none = await agent.get("/api/admin/ops/customers").query({ q: "ops-meera", hasOrders: "no" });
    expect(none.body.total).toBe(0);

    await agent.post(`/api/admin/ops/customers/${customerId}/notes`).send({ text: "Prefers WhatsApp" }).expect(201);
    await agent.put(`/api/admin/ops/customers/${customerId}/tags`).send({ tags: ["VIP", "vip", "twins"] }).expect(200);
    const detail = await agent.get(`/api/admin/ops/customers/${customerId}`);
    expect(detail.body.notes[0]).toMatchObject({ text: "Prefers WhatsApp", user: { name: "Ops Admin" } });
    expect(detail.body.customer.tags).toEqual(["twins", "vip"]);
    expect(detail.body.orders).toHaveLength(3);
    expect(detail.body.channelTotals).toEqual([
      { channel: "ONLINE", orders: 1, revenue: 90000 },
      { channel: "POS", orders: 1, revenue: 30000 },
    ]);

    const csv = await agent.get("/api/admin/ops/customers/export.csv").query({ q: "ops-meera", tag: "vip" });
    expect(csv.headers["content-type"]).toMatch(/text\/csv/);
    expect(csv.text).toContain("ops-Meera Fixture");
  });
});

describe("ops reports", () => {
  const range = { from: "2019-03-15", to: "2019-03-15" };

  it("totals sales per IST day and channel", async () => {
    const agent = await login(admin);
    const res = await agent.get("/api/admin/ops/reports/sales").query(range);
    expect(res.body.series).toEqual([{ period: "2019-03-15", online: 90000, pos: 30000, revenue: 120000, orders: 2, discount: 10000 }]);
    expect(res.body.byChannel).toEqual({ ONLINE: { orders: 1, revenue: 90000 }, POS: { orders: 1, revenue: 30000 } });
    expect(res.body.byLocation).toEqual([{ locationId: shop.id, name: shop.name, orders: 1, revenue: 30000 }]);
    const month = await agent.get("/api/admin/ops/reports/sales").query({ ...range, groupBy: "month" });
    expect(month.body.series[0].period).toBe("2019-03");
    expect((await agent.get("/api/admin/ops/reports/sales").query({ from: "2019-03-16", to: "2019-03-15" })).status).toBe(400);
  });

  it("ranks products and sums discounts and categories", async () => {
    const agent = await login(admin);
    const top = await agent.get("/api/admin/ops/reports/top-products").query(range);
    expect(top.body.byRevenue.map((p: { name: string }) => p.name)).toEqual(["ops-Romper", "ops-Bib"]);
    expect(top.body.byQty[0]).toMatchObject({ name: "ops-Bib", qty: 3, revenue: 30000 });
    const top1 = await agent.get("/api/admin/ops/reports/top-products").query({ ...range, limit: 1 });
    expect(top1.body.byRevenue.map((p: { name: string }) => p.name)).toEqual(["ops-Romper"]);
    expect(top1.body.byQty.map((p: { name: string }) => p.name)).toEqual(["ops-Bib"]);
    expect((await agent.get("/api/admin/ops/reports/top-products").query({ ...range, limit: 0 })).status).toBe(400);
    const discounts = await agent.get("/api/admin/ops/reports/discounts").query(range);
    expect(discounts.body).toEqual({ totalDiscount: 10000, discountedOrders: 1, byCode: [{ code: "OPS10", orders: 1, discount: 10000 }] });
    const categories = await agent.get("/api/admin/ops/reports/categories").query(range);
    expect(categories.body.categories).toEqual([{ categoryId: null, name: "Deleted products", qty: 5, revenue: 130000 }]);
    expect((await agent.get("/api/admin/ops/reports/stock-value")).status).toBe(200);
    expect((await agent.get("/api/admin/ops/reports/low-stock")).status).toBe(200);
  });
});
