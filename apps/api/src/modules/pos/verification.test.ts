import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";

// Integration tests against the dev database. Every row created here is prefixed pos-verify- / POS-VERIFY and removed again.
const app = createApp();
const password = "pos-verify-correct-horse";
const SLUG = "pos-verify-product";
const SHOP_CODE = "POS-VERIFY-SHOP";
const users = {
  cashier: { username: "pos-verify-cashier", name: "Verify Cashier", role: "STAFF" as const, active: true },
  outsider: { username: "pos-verify-outsider", name: "Verify Outsider", role: "STAFF" as const, active: true },
  owner: { username: "pos-verify-owner", name: "Verify Owner", role: "OWNER" as const, active: true },
};
const usernames = Object.values(users).map((u) => u.username);
const ids: Record<keyof typeof users, number> = { cashier: 0, outsider: 0, owner: 0 };
const agents = {} as Record<keyof typeof users, ReturnType<typeof request.agent>>;
let shopId = 0;
let variantId = 0;

const level = async () =>
  (await prisma.inventoryLevel.findUnique({ where: { variantId_locationId: { variantId, locationId: shopId } } }))?.quantity;

async function cleanup() {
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
      name: "pos-verify Romper",
      slug: SLUG,
      description: "test",
      price: 30_000,
      mrp: 30_000,
      categoryId: category.id,
      variants: { create: [{ sku: "pos-verify-a", label: "A", price: 30_000, mrp: 30_000, sortOrder: 0 }] },
    },
    include: { variants: true },
  });
  variantId = product.variants[0]!.id;
  shopId = (await prisma.location.create({ data: { name: "pos-verify Shop", code: SHOP_CODE, billPrefix: `T${SHOP_CODE}`, type: "STORE", phone: "9876500002" } })).id;
  await prisma.staffLocation.create({ data: { userId: ids.cashier, locationId: shopId } });
  await prisma.inventoryLevel.create({ data: { variantId, locationId: shopId, quantity: 10 } });
  for (const key of Object.keys(users) as (keyof typeof users)[]) {
    agents[key] = request.agent(app);
    await agents[key].post("/api/admin/auth/login").send({ username: users[key].username, password }).expect(200);
  }
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("pos stock verification", () => {
  it("sets the shop level to the counted number and records the difference", async () => {
    const res = await agents.cashier.post("/api/admin/pos/stock-verifications").send({ locationId: shopId, variantId, counted: 7 }).expect(201);
    expect(res.body).toMatchObject({ system: 10, counted: 7, delta: -3 });
    expect(await level()).toBe(7);
    const m = await prisma.stockMovement.findUniqueOrThrow({ where: { id: res.body.movement.id } });
    expect(m).toMatchObject({ reason: "STOCK_VERIFICATION", delta: -3, userId: ids.cashier, locationId: shopId });
  });

  it("takes the difference from the current stock, not an earlier read", async () => {
    await prisma.inventoryLevel.update({ where: { variantId_locationId: { variantId, locationId: shopId } }, data: { quantity: 5 } });
    const res = await agents.owner.post("/api/admin/pos/stock-verifications").send({ locationId: shopId, variantId, counted: 9 }).expect(201);
    expect(res.body).toMatchObject({ system: 5, delta: 4 });
    expect(await level()).toBe(9);
  });

  it("records a matching count as a zero movement", async () => {
    const res = await agents.cashier.post("/api/admin/pos/stock-verifications").send({ locationId: shopId, variantId, counted: 9 }).expect(201);
    expect(res.body.delta).toBe(0);
    expect(await level()).toBe(9);
    expect(await prisma.stockMovement.count({ where: { id: res.body.movement.id, delta: 0, reason: "STOCK_VERIFICATION" } })).toBe(1);
  });

  it("lists today's verifications at the shop", async () => {
    const res = await agents.cashier.get(`/api/admin/pos/stock-verifications?locationId=${shopId}`).expect(200);
    expect(res.body.items.map((m: { delta: number }) => m.delta)).toEqual([0, 4, -3]);
    expect(res.body.items[0].user.name).toBe("Verify Cashier");
  });

  it("refuses staff without access to the shop", async () => {
    await agents.outsider.post("/api/admin/pos/stock-verifications").send({ locationId: shopId, variantId, counted: 1 }).expect(403);
    await agents.outsider.get(`/api/admin/pos/stock-verifications?locationId=${shopId}`).expect(403);
    expect(await level()).toBe(9);
  });

  it("rejects a negative or missing count", async () => {
    await agents.cashier.post("/api/admin/pos/stock-verifications").send({ locationId: shopId, variantId, counted: -1 }).expect(400);
    await agents.cashier.post("/api/admin/pos/stock-verifications").send({ locationId: shopId, variantId }).expect(400);
  });
});

describe("pos stock verification item list", () => {
  const url = (extra = "") => `/api/admin/pos/stock-verifications/items?locationId=${shopId}&q=pos-verify${extra}`;

  beforeAll(async () => {
    const productId = (await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).productId;
    const b = await prisma.productVariant.create({ data: { productId, sku: "pos-verify-b", label: "B", price: 30_000, mrp: 30_000, sortOrder: 1 } });
    await prisma.inventoryLevel.create({ data: { variantId: b.id, locationId: shopId, quantity: 0 } });
  });

  it("marks sizes verified since today with the latest count", async () => {
    const res = await agents.cashier.get(url()).expect(200);
    expect(res.body.total).toBe(2);
    expect(res.body.items.map((i: { sku: string }) => i.sku)).toEqual(["pos-verify-a", "pos-verify-b"]);
    expect(res.body.items[0]).toMatchObject({ variantId, quantity: 9, delta: 0, verifiedBy: "Verify Cashier", mrp: 30_000, price: 30_000 });
    expect(res.body.items[1]).toMatchObject({ verifiedAt: null, delta: null });
    expect(res.body.summary.verified).toBeGreaterThanOrEqual(1);
  });

  it("filters by status, difference and stock level", async () => {
    const skus = async (extra: string) => (await agents.cashier.get(url(extra)).expect(200)).body.items.map((i: { sku: string }) => i.sku);
    expect(await skus("&status=verified")).toEqual(["pos-verify-a"]);
    expect(await skus("&status=unverified")).toEqual(["pos-verify-b"]);
    expect(await skus("&status=matching")).toEqual(["pos-verify-a"]);
    expect(await skus("&status=difference")).toEqual([]);
    expect(await skus("&stock=zero")).toEqual(["pos-verify-b"]);
  });

  it("counts nothing as verified when since is in the future", async () => {
    const res = await agents.cashier.get(url("&since=2099-01-01&status=verified")).expect(200);
    expect(res.body.total).toBe(0);
    const old = await agents.cashier.get(url("&since=2000-01-01&status=verified")).expect(200);
    expect(old.body.total).toBe(1);
  });

  it("paginates", async () => {
    const res = await agents.cashier.get(url("&page=2")).expect(200);
    expect(res.body).toMatchObject({ page: 2, pageSize: 50, items: [] });
    await agents.cashier.get(url("&page=0")).expect(400);
    await agents.cashier.get(url("&since=bad")).expect(400);
  });

  it("refuses staff without access to the shop", async () => {
    await agents.outsider.get(url()).expect(403);
  });
});
