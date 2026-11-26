import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";

// Integration tests against the dev database. Every row created here is prefixed pos-asst- / POS-ASST and removed again.
const app = createApp();
const password = "pos-asst-correct-horse";
const SLUG = "pos-asst-product";
const SHOP_CODE = "POS-ASST-SHOP";
const users = {
  cashier: { username: "pos-asst-cashier", name: "Asst Cashier", role: "STAFF" as const, active: true },
  helper: { username: "pos-asst-helper", name: "Asst Helper", role: "STORE_STAFF" as const, active: true },
  tester: { username: "pos-asst-tester", name: "Asst Tester", role: "TEST" as const, active: true },
  sandbox: { username: "test-sandbox-pos-asst", name: "Asst Sandbox", role: "STAFF" as const, active: true },
  gone: { username: "pos-asst-gone", name: "Asst Gone", role: "STAFF" as const, active: false },
};
const usernames = Object.values(users).map((u) => u.username);
const ids: Record<keyof typeof users, number> = { cashier: 0, helper: 0, tester: 0, sandbox: 0, gone: 0 };
let agent: ReturnType<typeof request.agent>;
let shopId = 0;
let variantId = 0;

const sale = (assistedById?: number) =>
  agent.post("/api/admin/pos/sales").send({
    locationId: shopId,
    lines: [{ variantId, qty: 1 }],
    payments: [{ method: "CARD", amount: 30_000 }],
    ...(assistedById !== undefined && { assistedById }),
  });

async function cleanup() {
  const shop = await prisma.location.findUnique({ where: { code: SHOP_CODE } });
  if (shop) {
    const orders = await prisma.posSale.findMany({ where: { locationId: shop.id }, select: { orderId: true } });
    await prisma.order.deleteMany({ where: { id: { in: orders.map((o) => o.orderId) } } });
  }
  await prisma.stockMovement.deleteMany({ where: { variant: { product: { slug: SLUG } } } });
  await prisma.product.deleteMany({ where: { slug: SLUG } });
  await prisma.location.deleteMany({ where: { code: SHOP_CODE } });
  await prisma.auditLog.deleteMany({ where: { actor: { username: { in: usernames } } } });
  await prisma.user.deleteMany({ where: { username: { in: usernames } } });
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  const passwordHash = await argon2.hash(password);
  for (const [key, u] of Object.entries(users) as [keyof typeof users, (typeof users)[keyof typeof users]][]) {
    ids[key] = (await prisma.user.create({ data: { ...u, passwordHash } })).id;
  }
  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "pos-asst Romper",
      slug: SLUG,
      description: "test",
      price: 30_000,
      mrp: 30_000,
      categoryId: category.id,
      variants: { create: [{ sku: "pos-asst-a", label: "A", price: 30_000, mrp: 30_000, sortOrder: 0 }] },
    },
    include: { variants: true },
  });
  variantId = product.variants[0]!.id;
  shopId = (await prisma.location.create({ data: { name: "pos-asst Shop", code: SHOP_CODE, billPrefix: `T${SHOP_CODE}`, type: "STORE", phone: "9876500001" } })).id;
  await prisma.staffLocation.create({ data: { userId: ids.cashier, locationId: shopId } });
  await prisma.inventoryLevel.create({ data: { variantId, locationId: shopId, quantity: 10 } });
  agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username: users.cashier.username, password }).expect(200);
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("pos assisted by", () => {
  it("lists active staff for the till, without TEST, sandbox or inactive logins", async () => {
    const res = await agent.get("/api/admin/pos/staff-options").expect(200);
    const listed = res.body.items.map((u: { id: number }) => u.id);
    expect(res.body.items).toContainEqual({ id: ids.helper, name: "Asst Helper", role: "STORE_STAFF", staffCode: null });
    expect(listed).toContain(ids.cashier);
    expect(listed).not.toContain(ids.tester);
    expect(listed).not.toContain(ids.sandbox);
    expect(listed).not.toContain(ids.gone);
  });

  it("stores the helper's id and name with the sale and shows both names on the receipt and list", async () => {
    const res = await sale(ids.helper).expect(201);
    const stored = await prisma.posSale.findFirstOrThrow({ where: { order: { orderNo: res.body.orderNo } } });
    expect(stored).toMatchObject({ assistedById: ids.helper, assistedByName: "Asst Helper", cashierName: "Asst Cashier" });
    const receipt = await agent.get(`/api/admin/pos/sales/${res.body.orderNo}/receipt`).expect(200);
    expect(receipt.body).toMatchObject({ cashierName: "Asst Cashier", assistedByName: "Asst Helper" });
    const list = await agent.get("/api/admin/pos/sales").query({ locationId: shopId }).expect(200);
    expect(list.body.items.find((s: { orderNo: string }) => s.orderNo === res.body.orderNo)).toMatchObject({
      cashierName: "Asst Cashier",
      assistedByName: "Asst Helper",
    });
  });

  it("leaves assisted by empty when no one is picked", async () => {
    const res = await sale().expect(201);
    const stored = await prisma.posSale.findFirstOrThrow({ where: { order: { orderNo: res.body.orderNo } } });
    expect(stored).toMatchObject({ assistedById: null, assistedByName: null });
  });

  it("refuses a TEST, sandbox, inactive or unknown helper with 400 and saves nothing", async () => {
    const before = await prisma.posSale.count({ where: { locationId: shopId } });
    for (const id of [ids.tester, ids.sandbox, ids.gone, 2_000_000_000]) {
      expect((await sale(id)).status).toBe(400);
    }
    expect(await prisma.posSale.count({ where: { locationId: shopId } })).toBe(before);
  });
});
