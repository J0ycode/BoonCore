import { readFileSync } from "node:fs";
import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { syncWebsiteStock } from "../../lib/stock.js";
import { cleanupTestCustomers, loginCustomer, testPhone } from "../../test/helpers.js";
import { otpIpLimiter, otpPhoneLimiter, verifyIpLimiter } from "../auth/routes.js";
import { checkoutLimiter } from "../orders/routes.js";
import { releaseOrder } from "../orders/service.js";
import { cashfreeApi } from "../payments/cashfree.js";

const app = createApp();
const PREFIX = "pipe-";
const PHONE_GROUP = 9;
const password = "correct-horse-battery-staple";
const users = { owner: `${PREFIX}owner@boonbaby.test`, store: `${PREFIX}store@boonbaby.test`, staff: `${PREFIX}staff@boonbaby.test` };
const agents = {} as Record<keyof typeof users, ReturnType<typeof request.agent>>;
let categoryId: number;
let webMainId: number;
let mainId: number;
let webId: number;
const shops = { a: 0, b: 0 };

async function cleanup() {
  await cleanupTestCustomers(PHONE_GROUP);
  const variantFilter = { product: { slug: { startsWith: PREFIX } } };
  await prisma.stockTransfer.deleteMany({ where: { items: { some: { variant: variantFilter } } } });
  await prisma.stockMovement.deleteMany({ where: { variant: variantFilter } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: PREFIX } } });
  await prisma.category.deleteMany({ where: { slug: { startsWith: PREFIX } } });
  await prisma.webCategory.deleteMany({ where: { slug: { startsWith: PREFIX } } });
  await prisma.inventoryLevel.deleteMany({ where: { location: { code: { startsWith: "PIPE-" } } } });
  await prisma.location.deleteMany({ where: { code: { startsWith: "PIPE-" } } });
  const ids = (await prisma.user.findMany({ where: { username: { in: Object.values(users) } }, select: { id: true } })).map((u) => u.id);
  await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.activityLog.deleteMany({ where: { actorType: "STAFF", actorId: { in: ids } } });
  await prisma.user.deleteMany({ where: { username: { in: Object.values(users) } } });
}

/** Creates a product in the store system and puts stock at the given locations. */
async function createProduct(name: string, stock: Record<number, number> = {}, websiteReserve?: number) {
  const res = await agents.store.post("/api/admin/store-products").send({
    name: `${PREFIX}${name}`,
    categoryId,
    websiteReserve,
    variants: [{ sku: `PIPE-${name.replace(/\W/g, "").toUpperCase()}`, label: "S", mrp: 50_000, price: 40_000 }],
  });
  expect(res.status).toBe(201);
  const product = res.body.product as { id: number; slug: string; variants: { id: number }[] };
  const variantId = product.variants[0].id;
  for (const [locationId, delta] of Object.entries(stock)) {
    await agents.store.post("/api/admin/inventory/adjust").send({ locationId: Number(locationId), variantId, delta, reason: "RECEIVE" }).expect(200);
  }
  return { ...product, variantId };
}

const qty = async (variantId: number, locationId: number) =>
  (await prisma.inventoryLevel.findUnique({ where: { variantId_locationId: { variantId, locationId } } }))?.quantity ?? 0;
const websiteQty = async (variantId: number) => (await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock;
const statusOf = async (id: number) => (await prisma.product.findUniqueOrThrow({ where: { id } })).websiteStatus;

const submit = (productIds: number[], note?: string) => agents.store.post("/api/admin/store-products/send-to-website").send({ productIds, note });
const pendingFor = async (productId: number) =>
  (await agents.store.get("/api/admin/products/from-store").expect(200)).body.submissions.find(
    (s: { product: { id: number } }) => s.product.id === productId,
  ) as { id: number; note: string | null; product: { variants: { stock: number }[] } } | undefined;

async function customerWithAddress(n: number) {
  const customer = await loginCustomer(app, testPhone(PHONE_GROUP, n));
  const address = await customer
    .post("/api/addresses")
    .send({ name: "Pipe Parent", phone: "9876543210", line1: "1 MG Road", city: "Kochi", state: "Kerala", pincode: "682001" })
    .expect(201);
  return { customer, addressId: address.body.address.id as number };
}

beforeAll(async () => {
  for (const l of [otpIpLimiter, otpPhoneLimiter, verifyIpLimiter]) l.reset();
  await cleanup();
  const roles = { owner: "OWNER", store: "STORE_STAFF", staff: "STAFF" } as const;
  for (const key of Object.keys(users) as (keyof typeof users)[]) {
    await prisma.user.create({ data: { username: users[key], name: `Pipe ${key}`, role: roles[key], passwordHash: await argon2.hash(password) } });
    agents[key] = request.agent(app);
    await agents[key].post("/api/admin/auth/login").send({ username: users[key], password }).expect(200);
  }
  categoryId = (await prisma.category.findFirstOrThrow({ where: { parentId: null }, select: { id: true } })).id;
  webMainId = (await prisma.webCategory.findUniqueOrThrow({ where: { slug: "baby-clothing" } })).id;
  mainId = (await prisma.location.findUniqueOrThrow({ where: { code: "MAIN" } })).id;
  webId = (await prisma.location.findUniqueOrThrow({ where: { code: "WEB" } })).id;
  shops.a = (await prisma.location.create({ data: { name: "Pipe Shop A", code: "PIPE-A", type: "STORE" } })).id;
  shops.b = (await prisma.location.create({ data: { name: "Pipe Shop B", code: "PIPE-B", type: "STORE" } })).id;
  vi.spyOn(cashfreeApi, "createOrder").mockImplementation(async (input) => ({
    order_id: input.orderId,
    order_status: "ACTIVE",
    order_amount: input.amountPaise / 100,
    payment_session_id: `session_${input.orderId}`,
  }));
  process.env.CASHFREE_APP_ID ??= "test-app-id";
  process.env.CASHFREE_SECRET_KEY ??= "test-secret";
  process.env.CASHFREE_ENV ??= "sandbox";
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("store products and access", () => {
  it("creates products only through the store system", async () => {
    const admin = await agents.owner.post("/api/admin/products").send({ name: `${PREFIX}Nope`, categoryId, variants: [] });
    expect(admin.status).toBe(403);
    expect(admin.body.error).toMatch(/store system/);
    const p = await createProduct("Create Only");
    expect(await statusOf(p.id)).toBe("NOT_LISTED");
  });

  it("keeps sizes, prices and the reserve out of the website admin", async () => {
    const p = await createProduct("Locked Prices");
    for (const extra of [{ variants: [] }, { price: 1 }, { name: "Other" }, { websiteReserve: 0 }]) {
      const res = await agents.owner.put(`/api/admin/products/${p.id}`).send({ description: "x", websiteCategoryId: webMainId, websiteStatus: "DRAFT", ...extra });
      expect(res.status).toBe(403);
      expect(res.body.error).toBe("Edit sizes and prices in the store system");
    }
    const ok = await agents.store.put(`/api/admin/products/${p.id}`).send({ description: "Soft cotton", websiteCategoryId: webMainId, websiteStatus: "DRAFT" });
    expect(ok.status).toBe(200);
    expect(ok.body.product).toMatchObject({ description: "Soft cotton", websiteStatus: "DRAFT", price: 40_000, websiteReserve: 2 });
  });

  it("blocks STAFF from the store product master and the website inbox", async () => {
    await agents.staff.get("/api/admin/store-products").expect(403);
    await agents.staff.post("/api/admin/store-products/send-to-website").send({ productIds: [1] }).expect(403);
    await agents.staff.get("/api/admin/products/from-store").expect(403);
  });
});

describe("pooled website stock", () => {
  it("sells every active physical location minus the reserve; a reserve of 0 sells everything", async () => {
    const p = await createProduct("Pooled", { [mainId]: 10, [shops.a]: 4 });
    expect(await websiteQty(p.variantId)).toBe(12);

    const body = (websiteReserve: number) => ({
      name: `${PREFIX}Pooled`,
      categoryId,
      websiteReserve,
      variants: [{ id: p.variantId, sku: "PIPE-POOLED", label: "S", mrp: 50_000, price: 40_000 }],
    });
    await agents.store.put(`/api/admin/store-products/${p.id}`).send(body(0)).expect(200);
    expect(await websiteQty(p.variantId)).toBe(14);
    await agents.store.put(`/api/admin/store-products/${p.id}`).send(body(20)).expect(200);
    expect(await websiteQty(p.variantId)).toBe(0);
    await agents.store.put(`/api/admin/store-products/${p.id}`).send(body(2)).expect(200);

    // A shop switched off stops counting.
    await prisma.$transaction(async (tx) => {
      await tx.location.update({ where: { id: shops.a }, data: { active: false } });
      await syncWebsiteStock(tx, [p.variantId]);
    });
    expect(await websiteQty(p.variantId)).toBe(8);
    await prisma.$transaction(async (tx) => {
      await tx.location.update({ where: { id: shops.a }, data: { active: true } });
      await syncWebsiteStock(tx, [p.variantId]);
    });
    expect(await websiteQty(p.variantId)).toBe(12);
  });

  it("takes an online order from MAIN first, then the shop with the most, and returns it to the same places", async () => {
    const p = await createProduct("Allocation", { [mainId]: 1, [shops.a]: 2, [shops.b]: 5 }, 0);
    await agents.store.patch(`/api/admin/products/${p.id}/status`).send({ websiteStatus: "LIVE", websiteCategoryId: webMainId }).expect(200);
    checkoutLimiter.reset();
    const { customer, addressId } = await customerWithAddress(2);
    await customer.put(`/api/cart/items/${p.variantId}`).send({ qty: 4 }).expect(200);
    const res = await customer.post("/api/checkout").send({ addressId }).expect(201);

    expect([await qty(p.variantId, mainId), await qty(p.variantId, shops.a), await qty(p.variantId, shops.b)]).toEqual([0, 2, 2]);
    expect(await websiteQty(p.variantId)).toBe(4);
    const order = await prisma.order.findUniqueOrThrow({ where: { orderNo: res.body.orderNo }, include: { items: true } });
    expect(order.items[0].pickFrom).toEqual([
      { locationId: mainId, name: "Main Store Room", qty: 1 },
      { locationId: shops.b, name: "Pipe Shop B", qty: 3 },
    ]);

    await releaseOrder(order.id, "CANCELLED");
    expect([await qty(p.variantId, mainId), await qty(p.variantId, shops.a), await qty(p.variantId, shops.b)]).toEqual([1, 2, 5]);
    expect(await websiteQty(p.variantId)).toBe(8);
    expect(await qty(p.variantId, webId)).toBe(0);
  });

  it("does not oversell when two customers check out the last website piece at once", async () => {
    const p = await createProduct("Last Piece", { [mainId]: 3 });
    expect(await websiteQty(p.variantId)).toBe(1);
    await agents.store.patch(`/api/admin/products/${p.id}/status`).send({ websiteStatus: "LIVE", websiteCategoryId: webMainId }).expect(200);
    checkoutLimiter.reset();
    const buyers = [await customerWithAddress(3), await customerWithAddress(4)];
    for (const b of buyers) await b.customer.put(`/api/cart/items/${p.variantId}`).send({ qty: 1 }).expect(200);
    const results = await Promise.all(buyers.map((b) => b.customer.post("/api/checkout").send({ addressId: b.addressId })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await qty(p.variantId, mainId)).toBe(2);
    expect(await websiteQty(p.variantId)).toBe(0);
  });
});

describe("website inbox", () => {
  it("submits without moving stock, then accept puts the product in To be processed (hidden)", async () => {
    const p = await createProduct("Draft Romper", { [mainId]: 6 });
    const sent = await submit([p.id], "New arrival");
    expect(sent.status).toBe(201);
    expect(sent.body).toEqual({ submitted: [p.id], skipped: [] });
    expect((await submit([p.id])).body).toEqual({ submitted: [], skipped: [p.id] });
    expect(await qty(p.variantId, mainId)).toBe(6);

    const pending = await pendingFor(p.id);
    expect(pending).toMatchObject({ note: "New arrival", product: { variants: [{ stock: 4 }] } });
    expect((await agents.store.get("/api/admin/products/pipeline/counts").expect(200)).body.counts.pending).toBeGreaterThan(0);

    await agents.store.post(`/api/admin/products/from-store/${pending!.id}/accept`).send({ publish: false }).expect(200);
    await agents.store.post(`/api/admin/products/from-store/${pending!.id}/accept`).send({ publish: true, websiteCategoryId: webMainId }).expect(409);
    expect(await statusOf(p.id)).toBe("DRAFT");
    expect(await prisma.auditLog.findFirst({ where: { action: "website.accept_draft", targetId: String(p.id) } })).not.toBeNull();

    await request(app).get(`/api/products/${p.slug}`).expect(404);
    expect((await request(app).get("/sitemap.xml")).text).not.toContain(p.slug);
    const { customer } = await customerWithAddress(1);
    expect((await customer.put(`/api/cart/items/${p.variantId}`).send({ qty: 1 })).status).toBeGreaterThanOrEqual(400);
  });

  it("publish makes the product live on the shop", async () => {
    const p = await createProduct("Live Romper", { [mainId]: 5 });
    await submit([p.id]).expect(201);
    const pending = await pendingFor(p.id);
    await agents.owner.post(`/api/admin/products/from-store/${pending!.id}/accept`).send({ publish: true, websiteCategoryId: webMainId }).expect(200);
    expect(await statusOf(p.id)).toBe("LIVE");
    const detail = await request(app).get(`/api/products/${p.slug}`).expect(200);
    expect(detail.body.variants[0]).toMatchObject({ inStock: true });
    expect((await request(app).get("/sitemap.xml")).text).toContain(p.slug);
  });

  it("publishing from the inbox needs a website category", async () => {
    const p = await createProduct("No Category Cap", { [mainId]: 5 });
    await submit([p.id]).expect(201);
    const pending = await pendingFor(p.id);
    await agents.owner.post(`/api/admin/products/from-store/${pending!.id}/accept`).send({ publish: true }).expect(400);
    await agents.owner.post(`/api/admin/products/from-store/${pending!.id}/accept`).send({ publish: true, websiteCategoryId: 999_999 }).expect(400);
    expect(await statusOf(p.id)).toBe("NOT_LISTED");
  });

  it("files the product under its website category on the shop, leaving the store category alone", async () => {
    const webSub = await prisma.webCategory.create({ data: { name: "Pipe Web Sub", slug: `${PREFIX}web-sub`, parentId: webMainId } });
    const laterSub = await prisma.webCategory.create({ data: { name: "Pipe Later Sub", slug: `${PREFIX}later-sub`, parentId: webMainId } });
    const p = await createProduct("Web Filed Romper", { [mainId]: 5 });
    await submit([p.id]).expect(201);
    const pending = await pendingFor(p.id);
    await agents.owner.post(`/api/admin/products/from-store/${pending!.id}/accept`).send({ publish: true, websiteCategoryId: webSub.id }).expect(200);
    expect(await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ categoryId, websiteCategoryId: webSub.id });

    const listed = await request(app).get(`/api/products?category=${webSub.slug}`).expect(200);
    expect(listed.body.items.map((i: { slug: string }) => i.slug)).toEqual([p.slug]);

    // Edited later from the product page: only the website category moves.
    await agents.owner
      .put(`/api/admin/products/${p.id}`)
      .send({ description: "Soft", websiteCategoryId: laterSub.id, websiteStatus: "LIVE" })
      .expect(200);
    expect(await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ categoryId, websiteCategoryId: laterSub.id });
    const detail = await request(app).get(`/api/products/${p.slug}`).expect(200);
    expect(detail.body.category).toMatchObject({ slug: laterSub.slug, parent: { slug: expect.any(String) } });
    expect(detail.body.category).not.toHaveProperty("id");
    const page = (await request(app).get(`/__shop/p/${p.slug}`)).text;
    expect(page).toContain(`/c/${laterSub.slug}`);
  });

  it("files a product by its own website category only, never through a store category mapping", async () => {
    const webSub = await prisma.webCategory.create({ data: { name: "Pipe Mapped Sub", slug: `${PREFIX}mapped-sub`, parentId: webMainId } });
    // A legacy store→website mapping must be ignored.
    const storeSub = await prisma.category.create({ data: { name: "Pipe Store Sub", slug: `${PREFIX}store-sub`, parentId: categoryId, webCategoryId: webSub.id } });
    const p = await createProduct("Fallback Bib", { [mainId]: 5 });
    await prisma.product.update({ where: { id: p.id }, data: { categoryId: storeSub.id, websiteStatus: "LIVE" } });
    const slugs = async (c: string) => (await request(app).get(`/api/products?category=${c}&limit=48`).expect(200)).body.items.map((i: { slug: string }) => i.slug);

    // No website category: on no category page, still on its own URL and in the "no website category" list.
    expect(await slugs(webSub.slug)).not.toContain(p.slug);
    expect((await request(app).get(`/api/products/${p.slug}`).expect(200)).body.category).toBeNull();
    const unplaced = (await agents.owner.get("/api/admin/web-categories/unplaced").query({ q: "Fallback Bib" }).expect(200)).body;
    expect(unplaced.products.map((u: { id: number }) => u.id)).toContain(p.id);
    expect(unplaced.count).toBeGreaterThanOrEqual(1);
    expect((await agents.owner.get("/api/admin/web-categories/unplaced/count").expect(200)).body.count).toBe(unplaced.count);

    await agents.owner.post("/api/admin/web-categories/assign").send({ productIds: [p.id], websiteCategoryId: 999_999 }).expect(400);
    await agents.owner.post("/api/admin/web-categories/assign").send({ productIds: [p.id], websiteCategoryId: webSub.id }).expect(200);
    expect(await slugs(webSub.slug)).toEqual([p.slug]);
    expect(await slugs("baby-clothing")).toContain(p.slug);
    expect((await request(app).get(`/api/products/${p.slug}`).expect(200)).body.category).toMatchObject({ slug: webSub.slug, parent: { slug: "baby-clothing" } });
    // Old store category URLs are not redirected any more.
    expect((await request(app).get(`/__shop/c/${storeSub.slug}?page=2`)).status).toBe(404);
    await request(app).get(`/api/products?category=${storeSub.slug}`).expect(404);
  });

  it("will not go live through the status toggle without a website category", async () => {
    const p = await createProduct("Uncategorised Bib", { [mainId]: 5 });
    await agents.owner.patch(`/api/admin/products/${p.id}/status`).send({ websiteStatus: "LIVE" }).expect(400);
    const live = await agents.owner.patch(`/api/admin/products/${p.id}/status`).send({ websiteStatus: "LIVE", websiteCategoryId: webMainId }).expect(200);
    expect(live.body.product.websiteStatus).toBe("LIVE");
  });

  it("reject sends the product back to Not listed with the reason", async () => {
    const p = await createProduct("Rejected Bib", { [mainId]: 5 });
    await agents.store.patch(`/api/admin/products/${p.id}/status`).send({ websiteStatus: "DRAFT" }).expect(200);
    await submit([p.id]).expect(201);
    const pending = await pendingFor(p.id);
    await agents.store.post(`/api/admin/products/from-store/${pending!.id}/reject`).send({ reason: "" }).expect(400);
    await agents.store.post(`/api/admin/products/from-store/${pending!.id}/reject`).send({ reason: "Wrong colour" }).expect(200);
    expect(await statusOf(p.id)).toBe("NOT_LISTED");
    expect(await prisma.websiteSubmission.findUniqueOrThrow({ where: { id: pending!.id } })).toMatchObject({
      status: "REJECTED",
      decisionNote: "Wrong colour",
    });
    expect(await qty(p.variantId, mainId)).toBe(5);
  });
});

describe("pooled stock migration", () => {
  it("moves WEB stock to MAIN, returns sent website transfers and turns them into submissions (rolled back)", async () => {
    const p = await createProduct("Backfill", { [mainId]: 10 });
    const owner = await prisma.user.findUniqueOrThrow({ where: { username: users.owner } });
    const sql = readFileSync(new URL("../../../prisma/migrations/20261115180000_pooled_website_stock/migration.sql", import.meta.url), "utf8");
    const backfill = sql.slice(sql.indexOf("-- BACKFILL START"), sql.indexOf("-- BACKFILL END"));
    const statements = backfill
      .replace(/--.*$/gm, "")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    expect(statements.length).toBeGreaterThan(5);

    const ROLLBACK = new Error("rollback");
    let seen: Record<string, unknown> = {};
    await prisma
      .$transaction(async (tx) => {
        // The state before the migration: 4 pieces at WEB and a SENT website transfer of 3 out of MAIN.
        await tx.inventoryLevel.create({ data: { variantId: p.variantId, locationId: webId, quantity: 4 } });
        await tx.inventoryLevel.update({ where: { variantId_locationId: { variantId: p.variantId, locationId: mainId } }, data: { quantity: 7 } });
        const transfer = await tx.stockTransfer.create({
          data: {
            number: `TR-PIPE-${Date.now()}`,
            fromLocationId: mainId,
            toLocationId: webId,
            status: "SENT",
            createdById: owner.id,
            note: "old send",
            items: { create: { variantId: p.variantId, qty: 3 } },
          },
        });
        for (const statement of statements) await tx.$executeRawUnsafe(statement);
        seen = {
          main: (await tx.inventoryLevel.findUniqueOrThrow({ where: { variantId_locationId: { variantId: p.variantId, locationId: mainId } } })).quantity,
          web: (await tx.inventoryLevel.findUniqueOrThrow({ where: { variantId_locationId: { variantId: p.variantId, locationId: webId } } })).quantity,
          transfer: (await tx.stockTransfer.findUniqueOrThrow({ where: { id: transfer.id } })).status,
          submission: (await tx.websiteSubmission.findFirst({ where: { productId: p.id, status: "PENDING" } }))?.note,
          websiteQty: (await tx.productVariant.findUniqueOrThrow({ where: { id: p.variantId } })).stock,
          logged: await tx.stockMovement.count({ where: { variantId: p.variantId, note: { startsWith: "pooled website stock migration" } } }),
        };
        throw ROLLBACK;
      })
      .catch((err: unknown) => {
        if (err !== ROLLBACK) throw err;
      });
    expect(seen).toEqual({ main: 14, web: 0, transfer: "CANCELLED", submission: "old send", websiteQty: 12, logged: 3 });
    expect(await qty(p.variantId, mainId)).toBe(10);
  });
});
