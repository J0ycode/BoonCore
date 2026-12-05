import argon2 from "argon2";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { baseSku } from "../../lib/autoSku.js";
import { prisma } from "../../lib/prisma.js";

const app = createApp();
const email = "p4prod-test-admin@boonbaby.test";
const password = "correct-horse-battery-staple";
let agent: ReturnType<typeof request.agent>;
let topCategoryId: number;

const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000970485973000003e8000003e801b57b526b0000000d494441540899636060606000000005000187a14ed40000000049454e44ae426082",
  "hex",
);

async function cleanup() {
  await prisma.stockMovement.deleteMany({ where: { variant: { product: { slug: { startsWith: "p4prod-" } } } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: "p4prod-" } } });
  await prisma.category.deleteMany({ where: { slug: { startsWith: "p4prod-" } } });
  await prisma.user.deleteMany({ where: { username: email } });
}

const variant = (sku: string, price: number, mrp: number, extra: Record<string, unknown> = {}) => ({
  sku,
  label: sku.slice(-3),
  mrp,
  price,
  ...extra,
});

beforeAll(async () => {
  await cleanup();
  await prisma.user.create({ data: { username: email, name: "P4 Admin", role: "OWNER", passwordHash: await argon2.hash(password) } });
  agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username: email, password }).expect(200);
  topCategoryId = (await prisma.category.findFirstOrThrow({ where: { parentId: null }, select: { id: true } })).id;
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("admin products", () => {
  it("returns 401 without a staff cookie", async () => {
    expect((await request(app).get("/api/admin/products")).status).toBe(401);
    expect((await request(app).post("/api/admin/products").send({})).status).toBe(401);
  });

  it("generates SKUs for sizes left empty, keeps typed ones and skips taken ones", async () => {
    const res = await agent.post("/api/admin/store-products").send({
      name: "p4prod-Auto Sku Frock",
      categoryId: topCategoryId,
      variants: [variant("", 49_900, 69_900, { label: "S1" }), variant("P4PROD-TYPED", 49_900, 69_900), variant("", 49_900, 69_900, { label: "S2" })],
    });
    expect(res.status).toBe(201);
    const p = res.body.product;
    const base = baseSku(p.id, new Date(p.createdAt));
    expect(base).toMatch(/^B(0[1-9]|1[0-2])\d{4,}$/);
    expect(p.variants.map((v: { sku: string }) => v.sku)).toEqual([base, "P4PROD-TYPED", `${base}-2`]);

    // Someone typed the next suffix on another product: a size added later skips it.
    const other = await agent.post("/api/admin/store-products").send({
      name: "p4prod-Auto Sku Other",
      categoryId: topCategoryId,
      variants: [variant(`${base.toLowerCase()}-3`, 49_900, 69_900)],
    });
    expect(other.status).toBe(201);
    const update = await agent.put(`/api/admin/store-products/${p.id}`).send({
      name: "p4prod-Auto Sku Frock",
      categoryId: topCategoryId,
      variants: [
        ...p.variants.map((v: { id: number; sku: string }) => ({ ...variant("", 49_900, 69_900, { label: `L${v.id}` }), id: v.id })),
        variant("", 49_900, 69_900, { label: "S4" }),
      ],
    });
    expect(update.status).toBe(200);
    expect(update.body.product.variants.map((v: { sku: string }) => v.sku)).toEqual([base, "P4PROD-TYPED", `${base}-2`, `${base}-4`]);
  });

  it("creates a product with an inline subcategory, zero stock and the cheapest active price", async () => {
    const res = await agent.post("/api/admin/store-products").send({
      name: "p4prod-Cotton Romper",
      newSubcategory: { name: "p4prod-Rompers", parentId: topCategoryId },
      variants: [
        variant("P4PROD-ROM-03", 59_900, 79_900),
        variant("P4PROD-ROM-06", 49_900, 69_900),
        variant("P4PROD-ROM-12", 29_900, 39_900, { isActive: false }),
      ],
    });
    expect(res.status).toBe(201);
    const p = res.body.product;
    expect(p).toMatchObject({ slug: "p4prod-cotton-romper", gender: "UNISEX", price: 49_900, mrp: 69_900, websiteStatus: "NOT_LISTED" });
    expect(p.category).toMatchObject({ parentId: topCategoryId });
    expect(p.variants.every((v: { stock: number }) => v.stock === 0)).toBe(true);

    const update = await agent.put(`/api/admin/store-products/${p.id}`).send({
      name: "p4prod-Cotton Romper",
      categoryId: p.category.id,
      variants: [
        { ...variant("P4PROD-ROM-03", 39_900, 79_900), id: p.variants[0].id },
        { ...variant("P4PROD-ROM-06", 49_900, 69_900), id: p.variants[1].id },
      ],
    });
    expect(update.status).toBe(200);
    expect(update.body.product).toMatchObject({ price: 39_900, mrp: 79_900 });
    expect(update.body.product.variants).toHaveLength(2);
  });

  it("keeps slugs unique", async () => {
    const body = { name: "p4prod-Twin Bib", categoryId: topCategoryId };
    const a = await agent.post("/api/admin/store-products").send({ ...body, variants: [variant("P4PROD-BIB-A", 100, 100)] });
    const b = await agent.post("/api/admin/store-products").send({ ...body, variants: [variant("P4PROD-BIB-B", 100, 100)] });
    expect(a.body.product.slug).toBe("p4prod-twin-bib");
    expect(b.body.product.slug).toBe("p4prod-twin-bib-2");
  });

  it("rejects a subcategory whose parent is not top-level", async () => {
    const sub = await prisma.category.create({ data: { name: "p4prod-Sub", slug: "p4prod-sub", parentId: topCategoryId } });
    const res = await agent.post("/api/admin/store-products").send({
      name: "p4prod-Bad Parent",
      newSubcategory: { name: "p4prod-Nested", parentId: sub.id },
      variants: [variant("P4PROD-BAD-1", 100, 100)],
    });
    expect(res.status).toBe(400);
    expect(await prisma.category.count({ where: { slug: { startsWith: "p4prod-nested" } } })).toBe(0);
  });

  it("rejects an image whose bytes are not an image, accepts a real PNG and deletes it", async () => {
    const created = await agent
      .post("/api/admin/store-products")
      .send({ name: "p4prod-Image Test", categoryId: topCategoryId, variants: [variant("P4PROD-IMG-1", 100, 100)] });
    const id = created.body.product.id;

    const bad = await agent
      .post(`/api/admin/products/${id}/images`)
      .attach("images", Buffer.from("<script>alert(1)</script>"), { filename: "x.png", contentType: "image/png" });
    expect(bad.status).toBe(400);

    const good = await agent.post(`/api/admin/products/${id}/images`).attach("images", PNG, { filename: "a.png", contentType: "image/png" });
    expect(good.status).toBe(201);
    const [image] = good.body.product.images;
    // A transparent PNG is re-encoded as a WebP master; a 1px image gets no renditions.
    expect(image.url).toMatch(/^\/uploads\/[0-9a-f-]+\.webp$/);
    expect(image).toMatchObject({ width: 1, height: 1, variants: [] });
    await request(app).get(image.url).expect(200);

    const del = await agent.delete(`/api/admin/products/${id}/images/${image.id}`);
    expect(del.status).toBe(200);
    expect(del.body.product.images).toHaveLength(0);
  });

  it("stores renditions, exposes them in the catalog and deletes them with the image", async () => {
    const created = await agent
      .post("/api/admin/store-products")
      .send({ name: "p4prod-Rendition Test", categoryId: topCategoryId, variants: [variant("P4PROD-REN-1", 100, 100)] });
    const { id, slug } = created.body.product;
    const { id: websiteCategoryId } = await prisma.webCategory.findFirstOrThrow({ where: { parentId: null }, select: { id: true } });
    await agent.patch(`/api/admin/products/${id}/status`).send({ websiteStatus: "LIVE", websiteCategoryId }).expect(200);
    const jpeg = await sharp({ create: { width: 1000, height: 800, channels: 3, background: "#e8c4b8" } }).jpeg().toBuffer();

    const res = await agent.post(`/api/admin/products/${id}/images`).attach("images", jpeg, { filename: "a.jpg", contentType: "image/jpeg" });
    expect(res.status).toBe(201);
    const [image] = res.body.product.images;
    expect(image).toMatchObject({ width: 1000, height: 800 });
    expect(image.variants.map((v: { w: number }) => v.w)).toEqual([320, 640, 960]);
    const file = await request(app).get(image.variants[0].url).buffer(true).expect(200);
    expect(file.headers["cache-control"]).toContain("immutable");
    expect(Buffer.from(file.body).toString("latin1", 8, 12)).toBe("WEBP");

    const detail = await request(app).get(`/api/products/${slug}`).expect(200);
    expect(JSON.stringify(detail.body)).toContain(image.variants[2].url);

    await agent.delete(`/api/admin/products/${id}/images/${image.id}`).expect(200);
    for (const v of image.variants) await request(app).get(v.url).expect(404);
    await request(app).get(image.url).expect(404);
  });

  it("lists with search and total stock", async () => {
    const res = await agent.get("/api/admin/products").query({ q: "p4prod-twin", pageSize: 10 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 2, page: 1, pageSize: 10 });
    expect(res.body.items[0]).toMatchObject({ totalStock: 0, thumbnail: null });
  });

  it("total stock and the low-stock filter use the pooled website stock (all physical locations minus the reserve)", async () => {
    const created = await agent
      .post("/api/admin/store-products")
      .send({ name: "p4prod web stock", categoryId: topCategoryId, variants: [variant("p4prod-web-001", 10_000, 10_000)] })
      .expect(201);
    const variantId = created.body.product.variants[0].id;
    const main = await prisma.location.findUniqueOrThrow({ where: { code: "MAIN" }, select: { id: true } });
    await agent.post("/api/admin/inventory/adjust").send({ locationId: main.id, variantId, delta: 9, reason: "RECEIVE" }).expect(200);
    const list = await agent.get("/api/admin/products").query({ q: "p4prod-web" }).expect(200);
    expect(list.body.items[0]).toMatchObject({ totalStock: 7, websiteReserve: 2, webLowStock: false });
    const low = await agent.get("/api/admin/products").query({ q: "p4prod-web", lowStock: "true" }).expect(200);
    expect(low.body.total).toBe(0);
  });
});
