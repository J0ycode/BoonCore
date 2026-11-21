import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { cleanupTestCustomers, loginCustomer, testPhone } from "../../test/helpers.js";
import { loginIpLimiter } from "../admin/routes.js";
import { WALK_IN_PHONE } from "../pos/service.js";
import { getScopedCustomer } from "./service.js";

const app = createApp();
const GROUP = 5;
const password = "cus-test-password";
const owner = "cus-test-owner";
const staff = "cus-test-staff";

const ids = { web: 0, account: 0, shop: 0, both: 0, otherShop: 0, walkIn: 0 };
const shops = { a: 0, b: 0 };
let ownerId = 0;

async function cleanup() {
  await prisma.order.deleteMany({ where: { orderNo: { startsWith: "cus-" } } });
  await cleanupTestCustomers(GROUP);
  await prisma.user.deleteMany({ where: { username: { startsWith: "cus-test-" } } });
  await prisma.location.deleteMany({ where: { code: { startsWith: "CUS-" } } });
}

async function login(username: string) {
  loginIpLimiter.reset();
  const agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
  return agent;
}

const ship = { shipName: "cus", shipPhone: "+916000005000", shipLine1: "1 Test Road", shipCity: "Kochi", shipState: "Kerala", shipPincode: "682001" };
let seq = 0;
function order(customerId: number, channel: "ONLINE" | "POS", total: number, locationId = shops.a) {
  seq += 1;
  return prisma.order.create({
    data: {
      ...ship,
      orderNo: `cus-${seq}`,
      customerId,
      channel,
      status: "PAID",
      subtotal: total,
      total,
      paidAt: new Date(),
      ...(channel === "POS" && { posSale: { create: { locationId, cashierId: ownerId, cashierName: "cus" } } }),
    },
  });
}

const customer = (n: number, name: string, extra: object = {}) =>
  prisma.customer.create({ data: { name: `cus-${name}`, phone: testPhone(GROUP, n), ...extra } }).then((c) => c.id);

beforeAll(async () => {
  await cleanup();
  const passwordHash = await argon2.hash(password);
  ownerId = (await prisma.user.create({ data: { username: owner, name: "Cus Owner", role: "OWNER", passwordHash } })).id;
  const staffId = (await prisma.user.create({ data: { username: staff, name: "Cus Staff", role: "STAFF", passwordHash } })).id;
  shops.a = (await prisma.location.create({ data: { name: "cus Shop A", code: "CUS-A", type: "STORE" } })).id;
  shops.b = (await prisma.location.create({ data: { name: "cus Shop B", code: "CUS-B", type: "STORE" } })).id;
  await prisma.staffLocation.create({ data: { userId: staffId, locationId: shops.a } });

  ids.web = await customer(1, "Web Only");
  ids.account = await customer(2, "Account Only", { email: "cus-account@boonbaby.test", emailVerifiedAt: new Date() });
  ids.shop = await customer(3, "Shop Only");
  ids.both = await customer(4, "Both");
  ids.otherShop = await customer(5, "Other Shop");
  ids.walkIn = (await prisma.customer.upsert({ where: { phone: WALK_IN_PHONE }, create: { phone: WALK_IN_PHONE, name: "Walk-in" }, update: {} })).id;

  await order(ids.web, "ONLINE", 10000);
  await order(ids.shop, "POS", 20000);
  await order(ids.both, "ONLINE", 30000);
  await order(ids.both, "POS", 40000);
  await order(ids.otherShop, "POS", 50000, shops.b);
  await order(ids.walkIn, "POS", 60000);
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

const listed = (body: { customers: { id: number }[] }) => body.customers.map((c) => c.id);

describe("customers scoped by channel", () => {
  it("website admin lists website customers only, with online totals", async () => {
    const agent = await login(owner);
    const res = await agent.get("/api/admin/customers").query({ q: "cus-", pageSize: 100 }).expect(200);
    expect(listed(res.body).sort()).toEqual([ids.web, ids.account, ids.both].sort());
    expect(res.body.customers.find((c: { id: number }) => c.id === ids.both)).toMatchObject({ orderCount: 1, totalSpent: 30000 });
    await agent.get(`/api/admin/customers/${ids.shop}`).expect(404);
    const detail = await agent.get(`/api/admin/customers/${ids.both}`).expect(200);
    expect(detail.body.orders.map((o: { total: number }) => o.total)).toEqual([30000]);
  });

  it("POS lists shop customers only, with shop bills only", async () => {
    const agent = await login(owner);
    const res = await agent.get("/api/admin/pos/customers/list").query({ q: "cus-", pageSize: 100 }).expect(200);
    expect(listed(res.body).sort()).toEqual([ids.shop, ids.both, ids.otherShop].sort());
    await agent.get(`/api/admin/pos/customers/${ids.web}`).expect(404);
    const detail = await agent.get(`/api/admin/pos/customers/${ids.both}`).expect(200);
    expect(detail.body.orders).toEqual([expect.objectContaining({ total: 40000, shop: "cus Shop A" })]);
  });

  it("POS staff see only customers billed at their shops", async () => {
    const agent = await login(staff);
    const res = await agent.get("/api/admin/pos/customers/list").query({ q: "cus-", pageSize: 100 }).expect(200);
    expect(listed(res.body).sort()).toEqual([ids.shop, ids.both].sort());
    await agent.get(`/api/admin/pos/customers/${ids.otherShop}`).expect(404);
    await agent.get("/api/admin/customers").expect(403);
  });

  it("ops lists everyone with channel badges and filters", async () => {
    const agent = await login(owner);
    const all = await agent.get("/api/admin/ops/customers").query({ q: "cus-", pageSize: 100 }).expect(200);
    expect(listed(all.body).sort()).toEqual(Object.values(ids).filter((id) => id !== ids.walkIn).sort());
    expect(all.body.customers.find((c: { id: number }) => c.id === ids.both)).toMatchObject({ website: true, shop: true });
    expect(all.body.customers.find((c: { id: number }) => c.id === ids.shop)).toMatchObject({ website: false, shop: true });
    const both = await agent.get("/api/admin/ops/customers").query({ q: "cus-", audience: "both" }).expect(200);
    expect(listed(both.body)).toEqual([ids.both]);
    const web = await agent.get("/api/admin/ops/customers").query({ q: "cus-", audience: "website", pageSize: 100 }).expect(200);
    expect(listed(web.body).sort()).toEqual([ids.web, ids.account, ids.both].sort());
  });

  it("a website sign-in alone makes a website customer", async () => {
    const phone = testPhone(GROUP, 90);
    await loginCustomer(app, phone, "cus-signin");
    const customer = await prisma.customer.findUniqueOrThrow({ where: { phone } });
    expect(customer.websiteLoginAt).toBeInstanceOf(Date);
    const agent = await login(owner);
    const res = await agent.get("/api/admin/customers").query({ q: "cus-signin" }).expect(200);
    expect(listed(res.body)).toEqual([customer.id]);
  });

  it("never lists the walk-in customer", async () => {
    const agent = await login(owner);
    const q = { q: WALK_IN_PHONE.slice(-10), pageSize: 100 };
    for (const path of ["/api/admin/ops/customers", "/api/admin/pos/customers/list", "/api/admin/customers"]) {
      const res = await agent.get(path).query(q).expect(200);
      expect(listed(res.body)).not.toContain(ids.walkIn);
    }
    await agent.get(`/api/admin/pos/customers/${ids.walkIn}`).expect(404);
  });
});

describe("Boon Credits ledger by scope", () => {
  it("shows order numbers and lots only for the scope's own orders, with the whole balance", async () => {
    const id = await customer(9, "credits-scope");
    const since = new Date(Date.now() - 86_400_000);
    const online = await order(id, "ONLINE", 100_000);
    const atA = await order(id, "POS", 100_000, shops.a);
    const atB = await order(id, "POS", 100_000, shops.b);
    const oldA = await order(id, "POS", 100_000, shops.a);
    await prisma.order.update({ where: { id: oldA.id }, data: { createdAt: new Date(since.getTime() - 86_400_000) } });
    const expiresAt = new Date(Date.now() + 30 * 86_400_000);
    for (const o of [online, atA, atB, oldA]) {
      const lot = await prisma.creditLot.create({ data: { customerId: id, orderId: o.id, earned: 2, remaining: 2, earnedAt: new Date(), expiresAt } });
      await prisma.creditEntry.create({ data: { customerId: id, type: "EARN", credits: 2, orderId: o.id, lotId: lot.id } });
    }

    const shop = (await getScopedCustomer({ kind: "shop", locationIds: [shops.a], since }, id)).credits;
    expect(shop.balance).toBe(8);
    expect(shop.lots.map((l) => l.orderNo)).toEqual([atA.orderNo]);
    const byOrder = (no: string | null) => shop.entries.filter((e) => e.orderNo === no);
    expect(byOrder(atA.orderNo)).toEqual([expect.objectContaining({ credits: 2, lotId: expect.any(Number) })]);
    // Online, the other shop and the bill from before `since`: shown, but with no order number or lot.
    const hidden = byOrder(null);
    expect(hidden).toHaveLength(3);
    expect(hidden.every((e) => e.lotId === null)).toBe(true);
    expect(hidden.map((e) => e.channel).sort()).toEqual(["ONLINE", "POS", "POS"]);

    const web = (await getScopedCustomer({ kind: "website" }, id)).credits;
    expect(web.balance).toBe(8);
    expect(web.lots.map((l) => l.orderNo)).toEqual([online.orderNo]);
    expect(web.entries.filter((e) => e.orderNo !== null).map((e) => e.orderNo)).toEqual([online.orderNo]);
  });
});
