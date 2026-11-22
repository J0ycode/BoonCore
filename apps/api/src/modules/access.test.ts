import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import type { StaffRole } from "../generated/prisma/enums.js";
import { prisma } from "../lib/prisma.js";
import { cleanupTestCustomers, testPhone } from "../test/helpers.js";
import { loginIpLimiter } from "./admin/routes.js";
import { assertFullAccessRemains } from "./ops/staff.js";

const app = createApp();
const GROUP = 8;
const password = "acl-test-password";
const users = {
  developer: "acl-developer",
  owner: "acl-owner",
  storeStaff: "acl-store-staff",
  storeOtp: "acl-store-otp",
  staff: "acl-staff",
  staffAny: "acl-staff-any",
} as const;
const ids: Record<keyof typeof users, number> = { developer: 0, owner: 0, storeStaff: 0, storeOtp: 0, staff: 0, staffAny: 0 };
let shopA = 0;
let shopB = 0;
const saleB = "acl-T-B1";

async function cleanup() {
  await prisma.order.deleteMany({ where: { orderNo: { startsWith: "acl-" } } });
  await cleanupTestCustomers(GROUP);
  await prisma.user.deleteMany({ where: { username: { startsWith: "acl-" } } });
  await prisma.location.deleteMany({ where: { code: { startsWith: "ACL-" } } });
}

async function login(username: string) {
  // Tests log in more often than the real limits allow.
  loginIpLimiter.reset();
  const agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
  return agent;
}

beforeAll(async () => {
  await cleanup();
  const passwordHash = await argon2.hash(password);
  shopA = (await prisma.location.create({ data: { name: "acl Shop A", code: "ACL-A", billPrefix: "TACL-A", type: "STORE" } })).id;
  shopB = (await prisma.location.create({ data: { name: "acl Shop B", code: "ACL-B", billPrefix: "TACL-B", type: "STORE" } })).id;
  const make = async (key: keyof typeof users, role: StaffRole, extra: { canSendOtp?: boolean; shops?: number[] } = {}) => {
    const user = await prisma.user.create({
      data: {
        username: users[key],
        name: `acl ${key}`,
        role,
        passwordHash,
        canSendOtp: extra.canSendOtp ?? false,
        locations: { create: (extra.shops ?? []).map((locationId) => ({ locationId })) },
      },
    });
    ids[key] = user.id;
  };
  await make("developer", "DEVELOPER");
  await make("owner", "OWNER");
  await make("storeStaff", "STORE_STAFF");
  await make("storeOtp", "STORE_STAFF", { canSendOtp: true });
  await make("staff", "STAFF", { shops: [shopA] });
  await make("staffAny", "STAFF");
  const customer = await prisma.customer.create({ data: { name: "acl Customer", phone: testPhone(GROUP, 1) } });
  await prisma.order.create({
    data: {
      orderNo: saleB,
      customerId: customer.id,
      channel: "POS",
      status: "DELIVERED",
      shipName: "acl",
      shipPhone: customer.phone,
      shipLine1: "Shop B",
      shipCity: "Kochi",
      shipState: "Kerala",
      shipPincode: "682001",
      subtotal: 1000,
      total: 1000,
      paidAt: new Date(),
      items: { create: [{ productName: "acl Bib", variantLabel: "Free", sku: "acl-sku", price: 1000, mrp: 1000, qty: 1 }] },
      posSale: { create: { locationId: shopB, cashierId: ids.owner, cashierName: "acl owner" } },
    },
  });
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

const endpoints = {
  orders: "/api/admin/orders",
  settings: "/api/admin/settings",
  dashboard: "/api/admin/dashboard/summary",
  cms: "/api/admin/cms/banners",
  ops: "/api/admin/ops/customers",
  staff: "/api/admin/ops/staff",
  opsSettings: "/api/admin/ops/settings",
  vault: "/api/admin/ops/vault",
  audit: "/api/admin/ops/audit",
  dev: "/api/admin/dev/summary",
  products: "/api/admin/products",
  movements: "/api/admin/inventory/movements",
  levels: "/api/admin/inventory/levels",
  posShops: "/api/admin/pos/shops",
  otp: "/api/admin/otp-requests",
  me: "/api/admin/auth/me",
} as const;
type Endpoint = keyof typeof endpoints;

const everything = Object.keys(endpoints) as Endpoint[];
/** Roles, ops settings & security and the developer dashboard are DEVELOPER only. */
const developerOnly: Endpoint[] = ["staff", "opsSettings", "vault", "audit", "dev"];
const matrix: Record<keyof typeof users, Endpoint[]> = {
  developer: everything,
  owner: everything.filter((e) => !developerOnly.includes(e)),
  // STORE_STAFF may open the POS (their shop list is limited to assigned shops, here none).
  storeStaff: ["products", "movements", "levels", "posShops", "me"],
  storeOtp: ["products", "movements", "levels", "posShops", "otp", "me"],
  staff: ["levels", "posShops", "me"],
  staffAny: ["levels", "posShops", "me"],
};

describe("access matrix", () => {
  for (const [key, allowed] of Object.entries(matrix) as [keyof typeof users, Endpoint[]][]) {
    it(`${key}: allowed endpoints answer 200, the rest 403`, async () => {
      const agent = await login(users[key]);
      for (const name of everything) {
        const res = await agent.get(endpoints[name]);
        expect({ name, status: res.status }).toEqual({ name, status: allowed.includes(name) ? 200 : 403 });
      }
    });
  }

  it("STORE_STAFF can write inventory, STAFF cannot", async () => {
    const store = await login(users.storeStaff);
    expect((await store.get("/api/admin/inventory/transfers")).status).toBe(200);
    const staff = await login(users.staff);
    expect((await staff.get("/api/admin/inventory/transfers")).status).toBe(403);
    expect((await staff.get("/api/admin/inventory/variants").query({ q: "a" })).status).toBe(403);
    expect((await staff.post("/api/admin/inventory/adjust").send({})).status).toBe(403);
    expect((await staff.put(`/api/admin/inventory/locations/${shopA}`).send({})).status).toBe(403);
  });
});

describe("STAFF shop restriction", () => {
  it("me returns allowedLocationIds", async () => {
    const me = async (u: string) => (await (await login(u)).get(endpoints.me)).body.user;
    expect(await me(users.staff)).toMatchObject({ role: "STAFF", canSendOtp: false, allowedLocationIds: [shopA] });
    // No assignment means no POS shop (until an owner approves a shop access request).
    expect((await me(users.staffAny)).allowedLocationIds).toEqual([]);
    expect(await me(users.owner)).toMatchObject({ role: "OWNER", allowedLocationIds: null });
    expect(await me(users.storeOtp)).toMatchObject({ canSendOtp: true, allowedLocationIds: [] });
  });

  it("pos lists only allowed shops and rejects other shops on every endpoint", async () => {
    const agent = await login(users.staff);
    const shops = (await agent.get("/api/admin/pos/shops")).body.items.map((s: { id: number }) => s.id);
    expect(shops).toEqual([shopA]);
    expect((await agent.get("/api/admin/pos/day").query({ locationId: shopA })).status).toBe(200);
    expect((await agent.get("/api/admin/pos/sales").query({ locationId: shopA })).status).toBe(200);

    const sale = { locationId: shopB, lines: [{ variantId: 1, qty: 1 }], payments: [] };
    expect((await agent.post("/api/admin/pos/sales").send(sale)).status).toBe(403);
    expect((await agent.get("/api/admin/pos/sales").query({ locationId: shopB })).status).toBe(403);
    expect((await agent.get("/api/admin/pos/products").query({ locationId: shopB, q: "a" })).status).toBe(403);
    expect((await agent.get("/api/admin/pos/day").query({ locationId: shopB })).status).toBe(403);
    expect((await agent.post("/api/admin/pos/day/tally").send({ locationId: shopB })).status).toBe(403);
    expect((await agent.get(`/api/admin/pos/sales/${saleB}/receipt`)).status).toBe(403);
    const ret = { lines: [{ orderItemId: 1, qty: 1 }], refundMethod: "CASH" };
    expect((await agent.post(`/api/admin/pos/sales/${saleB}/returns`).send(ret)).status).toBe(403);

    const any = await login(users.staffAny);
    expect((await any.get("/api/admin/pos/shops")).body.items).toEqual([]);
    expect((await any.get(`/api/admin/pos/sales/${saleB}/receipt`)).status).toBe(403);
  });

  it("inventory filters lists to allowed shops and rejects other shops", async () => {
    const agent = await login(users.staff);
    const locations = (await agent.get("/api/admin/inventory/locations")).body.items.map((l: { id: number }) => l.id);
    expect(locations).toEqual([shopA]);
    expect((await agent.get("/api/admin/inventory/levels").query({ locationId: shopB })).status).toBe(403);
    expect((await agent.get("/api/admin/inventory/low-stock").query({ locationId: shopB })).status).toBe(403);
    const levels = await agent.get("/api/admin/inventory/levels").query({ pageSize: 100 });
    expect(levels.body.items.every((l: { location: { id: number } }) => l.location.id === shopA)).toBe(true);
    const low = await agent.get("/api/admin/inventory/low-stock").query({ locationId: shopA });
    expect(low.status).toBe(200);
  });
});

describe("staff management rules", () => {
  it("only a DEVELOPER can manage accounts, including owners and other developers", async () => {
    const owner = await login(users.owner);
    expect((await owner.patch(`/api/admin/ops/staff/${ids.developer}`).send({ name: "acl renamed" })).status).toBe(403);
    expect((await owner.patch(`/api/admin/ops/staff/${ids.storeStaff}`).send({ name: "acl Store" })).status).toBe(403);
    expect((await owner.post(`/api/admin/ops/staff/${ids.storeStaff}/password`).send({ password: "another1" })).status).toBe(403);
    expect((await owner.post(`/api/admin/ops/staff/${ids.storeStaff}/sign-out`)).status).toBe(403);
    const created = await owner
      .post("/api/admin/ops/staff")
      .send({ name: "acl New", username: "acl-new-staff", role: "STAFF", password: "secret1", currentPassword: password });
    expect(created.status).toBe(403);

    const developer = await login(users.developer);
    expect((await developer.patch(`/api/admin/ops/staff/${ids.owner}`).send({ name: "acl Owner" })).status).toBe(200);
    expect((await developer.patch(`/api/admin/ops/staff/${ids.storeStaff}`).send({ name: "acl Store" })).status).toBe(200);
    expect((await developer.patch(`/api/admin/ops/staff/${ids.developer}`).send({ role: "OWNER", currentPassword: password })).status).toBe(
      400,
    );
    expect((await developer.patch(`/api/admin/ops/staff/${ids.developer}`).send({ active: false, currentPassword: password })).status).toBe(
      400,
    );
  });

  it("keeps at least one active DEVELOPER or OWNER", async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        // Rolled back by the guard: leaves the test developer as the only active full-access account.
        await tx.user.updateMany({
          where: { role: { in: ["DEVELOPER", "OWNER"] }, id: { not: ids.developer } },
          data: { active: false },
        });
        await assertFullAccessRemains(tx, ids.developer);
      }),
    ).rejects.toThrow("At least one active developer or owner must remain");
    expect(await prisma.user.findUniqueOrThrow({ where: { id: ids.owner } })).toMatchObject({ active: true });
  });
});
