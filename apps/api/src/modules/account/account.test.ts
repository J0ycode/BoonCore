import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { cleanupTestCustomers, loginCustomer, testPhone } from "../../test/helpers.js";

// Integration tests: need the seeded dev database (`npm run db:seed -w @boon/api`).
const app = createApp();
const SLUG = "phase2-test-inactive-product";
let agent: Awaited<ReturnType<typeof loginCustomer>>;
let variant: { id: number; stock: number; productId: number };
let inactiveVariantId: number;

beforeAll(async () => {
  await cleanupTestCustomers(3);
  await prisma.product.deleteMany({ where: { slug: SLUG } });
  variant = await prisma.productVariant.findFirstOrThrow({
    where: { stock: { gte: 3, lte: 90 }, product: { isActive: true } },
    select: { id: true, stock: true, productId: true },
  });
  const category = await prisma.category.findFirstOrThrow();
  const inactive = await prisma.product.create({
    data: {
      name: "Inactive test product",
      slug: SLUG,
      description: "test",
      isActive: false,
      price: 10000,
      mrp: 10000,
      categoryId: category.id,
      variants: { create: { sku: `${SLUG}-v`, label: "One size", price: 10000, mrp: 10000, stock: 10 } },
    },
    include: { variants: true },
  });
  inactiveVariantId = inactive.variants[0].id;
  agent = await loginCustomer(app, testPhone(3, 201));
});
afterAll(async () => {
  await cleanupTestCustomers(3);
  await prisma.product.deleteMany({ where: { slug: SLUG } });
  await prisma.$disconnect();
});

describe("cart", () => {
  it("requires a customer session", async () => {
    expect((await request(app).get("/api/cart")).status).toBe(401);
    expect((await request(app).post("/api/cart/merge").send({ items: [] })).status).toBe(401);
  });

  it("merge sums quantities, clamps to stock and ignores missing or inactive variants", async () => {
    await agent.put(`/api/cart/items/${variant.id}`).send({ qty: 1 }).expect(200);
    const merged = await agent.post("/api/cart/merge").send({
      items: [
        { variantId: variant.id, qty: 1 },
        { variantId: 999_999_999, qty: 1 },
        { variantId: inactiveVariantId, qty: 2 },
      ],
    });
    expect(merged.status).toBe(200);
    expect(merged.body.items).toHaveLength(1);
    expect(merged.body.items[0]).toMatchObject({ variantId: variant.id, qty: 2 });
    expect(merged.body.items[0].variant).toMatchObject({ id: variant.id, stock: variant.stock });
    expect(merged.body.items[0].variant.product).toMatchObject({ id: variant.productId });
    expect(typeof merged.body.items[0].variant.size).toBe("string");

    const clamped = await agent
      .post("/api/cart/merge")
      .send({ items: [{ variantId: variant.id, qty: variant.stock }] });
    expect(clamped.body.items[0].qty).toBe(variant.stock);
  });

  it("PUT rejects quantity above stock and inactive variants", async () => {
    expect((await agent.put(`/api/cart/items/${variant.id}`).send({ qty: variant.stock + 1 })).status).toBe(409);
    expect((await agent.put(`/api/cart/items/${inactiveVariantId}`).send({ qty: 1 })).status).toBe(404);
    expect((await agent.put(`/api/cart/items/${variant.id}`).send({ qty: 0 })).status).toBe(400);
  });

  it("DELETE removes the item and returns the cart", async () => {
    const res = await agent.delete(`/api/cart/items/${variant.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [] });
  });
});

describe("wishlist", () => {
  it("adds idempotently, lists and removes", async () => {
    await agent.post("/api/wishlist").send({ productId: variant.productId }).expect(201);
    await agent.post("/api/wishlist").send({ productId: variant.productId }).expect(201);
    const list = await agent.get("/api/wishlist");
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].product).toMatchObject({ id: variant.productId });
    await agent.delete(`/api/wishlist/${variant.productId}`).expect(204);
    expect((await agent.get("/api/wishlist")).body.items).toEqual([]);
  });
});

describe("addresses", () => {
  const base = { name: "Asha", phone: "98765 43210", line1: "12 MG Road", city: "Bengaluru", state: "Karnataka" };

  it.each(["012345", "12345", "1234567", "56000a"])("rejects pincode %s", async (pincode) => {
    expect((await agent.post("/api/addresses").send({ ...base, pincode })).status).toBe(400);
  });

  it("keeps exactly one default address", async () => {
    const first = await agent.post("/api/addresses").send({ ...base, pincode: "560001" });
    expect(first.status).toBe(201);
    expect(first.body.address).toMatchObject({ pincode: "560001", phone: "+919876543210", isDefault: true, line2: null });

    const second = await agent.post("/api/addresses").send({ ...base, pincode: "110001", isDefault: true });
    expect(second.body.address.isDefault).toBe(true);
    let list = (await agent.get("/api/addresses")).body.addresses;
    expect(list.filter((a: { isDefault: boolean }) => a.isDefault).map((a: { id: number }) => a.id)).toEqual([
      second.body.address.id,
    ]);

    const patched = await agent.patch(`/api/addresses/${first.body.address.id}`).send({ city: "Mysuru" });
    expect(patched.body.address).toMatchObject({ city: "Mysuru", isDefault: false });
    expect((await agent.patch(`/api/addresses/${first.body.address.id}`).send({ pincode: "000000" })).status).toBe(400);

    await agent.delete(`/api/addresses/${second.body.address.id}`).expect(204);
    list = (await agent.get("/api/addresses")).body.addresses;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: first.body.address.id, isDefault: true });
  });
});

describe("newsletter", () => {
  it("subscribes idempotently and validates email", async () => {
    const email = "phase2-test@boonbaby.test";
    await request(app).post("/api/newsletter").send({ email }).expect(204);
    await request(app).post("/api/newsletter").send({ email: email.toUpperCase() }).expect(204);
    expect(await prisma.newsletterSubscriber.count({ where: { email } })).toBe(1);
    expect((await request(app).post("/api/newsletter").send({ email: "nope" })).status).toBe(400);
    await prisma.newsletterSubscriber.deleteMany({ where: { email } });
  });
});
