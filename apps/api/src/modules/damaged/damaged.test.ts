import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";

// Integration tests against the dev database. Every row created here is prefixed dmg-test- / DMG-TEST and removed again.
const app = createApp();
const password = "dmg-test-correct-horse";
const SLUG = "dmg-test-product";
const SHOP_CODE = "DMG-TEST-SHOP";
const users = {
  cashier: { username: "dmg-test-cashier", name: "Verify Cashier", role: "STAFF" as const, active: true },
  outsider: { username: "dmg-test-outsider", name: "Verify Outsider", role: "STAFF" as const, active: true },
  owner: { username: "dmg-test-owner", name: "Verify Owner", role: "OWNER" as const, active: true },
};
const usernames = Object.values(users).map((u) => u.username);
const ids: Record<keyof typeof users, number> = { cashier: 0, outsider: 0, owner: 0 };
const agents = {} as Record<keyof typeof users, ReturnType<typeof request.agent>>;
let shopId = 0;
let variantId = 0;

const level = async () =>
  (await prisma.inventoryLevel.findUnique({ where: { variantId_locationId: { variantId, locationId: shopId } } }))?.quantity;

async function cleanup() {
  await prisma.damagedEntry.deleteMany({ where: { variant: { product: { slug: SLUG } } } });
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
      name: "dmg-test Romper",
      slug: SLUG,
      description: "test",
      price: 30_000,
      mrp: 30_000,
      categoryId: category.id,
      variants: { create: [{ sku: "dmg-test-a", label: "A", price: 30_000, mrp: 30_000, sortOrder: 0, costPrice: 10_000 }] },
    },
    include: { variants: true },
  });
  variantId = product.variants[0]!.id;
  shopId = (await prisma.location.create({ data: { name: "dmg-test Shop", code: SHOP_CODE, billPrefix: `T${SHOP_CODE}`, type: "STORE", phone: "9876500002" } })).id;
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

const url = "/api/admin/damaged";
const record = (who: keyof typeof users, extra: object = {}) =>
  agents[who].post(url).send({ variantId, locationId: shopId, qty: 2, type: "TORN", note: "seam", ...extra });

describe("damaged products", () => {
  it("any staff role at its own shop records damage: stock decreases, DAMAGED movement written", async () => {
    const res = await record("cashier").expect(201);
    expect(await level()).toBe(8);
    const m = await prisma.stockMovement.findFirstOrThrow({ where: { refType: "DAMAGED", refId: res.body.id } });
    expect(m).toMatchObject({ reason: "DAMAGED", delta: -2, userId: ids.cashier, locationId: shopId });
    expect(res.body.variant.costPrice).toBeUndefined();
  });

  it("403 at a shop the staff member may not use", async () => {
    await record("outsider").expect(403);
    expect(await level()).toBe(8);
  });

  it("409 when there is not enough stock, nothing recorded", async () => {
    const before = await prisma.damagedEntry.count({ where: { variantId } });
    await record("cashier", { qty: 99 }).expect(409);
    expect(await prisma.damagedEntry.count({ where: { variantId } })).toBe(before);
    expect(await level()).toBe(8);
  });

  it("lists with filters and totals; cost value only for owners", async () => {
    await record("owner", { qty: 1, type: "BROKEN" }).expect(201);
    const all = await agents.owner.get(`${url}?locationId=${shopId}`).expect(200);
    expect(all.body.totals).toMatchObject({ count: 2, qty: 3, costValue: 3 * 10_000 });
    const broken = await agents.owner.get(`${url}?locationId=${shopId}&type=BROKEN`).expect(200);
    expect(broken.body.items).toHaveLength(1);
    const mine = await agents.owner.get(`${url}?locationId=${shopId}&userId=${ids.cashier}&q=dmg-test`).expect(200);
    expect(mine.body.totals.qty).toBe(2);
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const dated = await agents.owner.get(`${url}?locationId=${shopId}&from=${today}&to=${today}`).expect(200);
    expect(dated.body.totals.count).toBe(2);
    const old = await agents.owner.get(`${url}?locationId=${shopId}&to=2020-01-01`).expect(200);
    expect(old.body.totals.count).toBe(0);
    const staff = await agents.cashier.get(url).expect(200);
    expect(staff.body.totals.costValue).toBeUndefined();
    expect(staff.body.items.every((e: { location: { id: number } }) => e.location.id === shopId)).toBe(true);
    await agents.outsider.get(`${url}?locationId=${shopId}`).expect(403);
  });

  it("creator deletes within an hour (stock back); others cannot; owner any time", async () => {
    const entry = (await record("cashier", { qty: 1 }).expect(201)).body;
    expect(await level()).toBe(6);
    await agents.outsider.delete(`${url}/${entry.id}`).expect(403);
    await agents.cashier.delete(`${url}/${entry.id}`).expect(204);
    expect(await level()).toBe(7);
    const old = (await record("cashier", { qty: 1 }).expect(201)).body;
    await prisma.damagedEntry.update({ where: { id: old.id }, data: { createdAt: new Date(Date.now() - 2 * 3600_000) } });
    await agents.cashier.delete(`${url}/${old.id}`).expect(403);
    await agents.owner.delete(`${url}/${old.id}`).expect(204);
    expect(await level()).toBe(7);
  });
});
