import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";

const app = createApp();
const username = "srch-admin@boonbaby.test";
const password = "correct-horse-battery-staple";
let categoryId: number;

async function cleanup() {
  await prisma.stockMovement.deleteMany({ where: { variant: { product: { slug: { startsWith: "srch-" } } } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: "srch-" } } });
  await prisma.user.deleteMany({ where: { username } });
}

async function product(slug: string, name: string, sku: string, isActive = true) {
  return prisma.product.create({
    data: {
      slug,
      name,
      description: "Search fixture",
      websiteStatus: "LIVE",
      price: 49_900,
      mrp: 49_900,
      isActive,
      categoryId,
      variants: { create: [{ sku, label: "One", price: 49_900, mrp: 49_900, stock: 5 }] },
    },
    select: { id: true, variants: { select: { id: true } } },
  });
}

const slugs = (body: { products: { slug: string }[] }) => body.products.map((p) => p.slug);

beforeAll(async () => {
  await cleanup();
  categoryId = (await prisma.category.findFirstOrThrow({ where: { parentId: null }, select: { id: true } })).id;
  await product("srch-prefix", "Zqxwomble Blanket", "SRCH-ZQX-0010");
  await product("srch-word", "Soft Zqxwomble Wrap", "SRCH-ZQX-002");
  await product("srch-infix", "Bigzqxwomble Toy", "SRCH-ZQX-003");
  await product("srch-sku", "Plain Cot Sheet", "SRCH-ZQX-001");
  await product("srch-lookalike", "SRCH-ZQX-001 Lookalike Bib", "SRCH-ZQX-004");
  await product("srch-hidden", "Zqxwomble Hidden", "SRCH-ZQX-005", false);
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("GET /api/search/suggest", () => {
  it("ranks prefix before word prefix before infix and excludes inactive products", async () => {
    const res = await request(app).get("/api/search/suggest?q=zqxwomble");
    expect(res.status).toBe(200);
    expect(slugs(res.body)).toEqual(["srch-prefix", "srch-word", "srch-infix"]);
    expect(res.body.products[0]).toMatchObject({ name: "Zqxwomble Blanket", price: 49_900 });
    expect(res.body.products[0]).toHaveProperty("image");
  });

  it("puts an exact SKU match first", async () => {
    const res = await request(app).get("/api/search/suggest?q=srch-zqx-001");
    expect(res.status).toBe(200);
    expect(slugs(res.body)[0]).toBe("srch-sku");
    expect(slugs(res.body)).toContain("srch-lookalike");
  });

  it("returns at most 8 products and 4 categories", async () => {
    const res = await request(app).get("/api/search/suggest?q=srch-zqx");
    expect(res.status).toBe(200);
    expect(res.body.products.length).toBeLessThanOrEqual(8);
    expect(res.body.categories.length).toBeLessThanOrEqual(4);
    expect(slugs(res.body)).not.toContain("srch-hidden");
  });

  it("rejects queries shorter than 2 characters without caching the error", async () => {
    const res = await request(app).get("/api/search/suggest?q=%20z%20");
    expect(res.status).toBe(400);
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("sets public cache headers", async () => {
    const res = await request(app).get("/api/search/suggest?q=zqxwomble");
    expect(res.headers["cache-control"]).toBe("public, max-age=60, stale-while-revalidate=120");
  });

  it("treats LIKE wildcards literally", async () => {
    const res = await request(app).get("/api/search/suggest?q=%25%25");
    expect(res.status).toBe(200);
    expect(res.body.products).toEqual([]);
  });
});

describe("listing search", () => {
  it("uses the same relevance order for the default sort", async () => {
    const res = await request(app).get("/api/products?q=zqxwomble");
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    expect(res.body.items.map((p: { slug: string }) => p.slug)).toEqual(["srch-prefix", "srch-word", "srch-infix"]);
  });

  it("still honours an explicit sort", async () => {
    const res = await request(app).get("/api/products?q=zqxwomble&sort=newest");
    expect(res.body.items.map((p: { slug: string }) => p.slug)).toEqual(["srch-infix", "srch-word", "srch-prefix"]);
  });
});

describe("public cache invalidation", () => {
  it("serves cached product detail until an admin write clears it", async () => {
    // Name maps to the same slug, so the admin save below keeps the URL (and cache key) stable.
    const p = await product("srch-cache", "Srch Cache", "SRCH-ZQX-006");
    const first = await request(app).get("/api/products/srch-cache").expect(200);
    expect(first.body.price).toBe(49_900);
    expect(first.headers["cache-control"]).toContain("public");

    // A direct DB write bypasses invalidation, so the cached copy is still served.
    await prisma.product.update({ where: { id: p.id }, data: { price: 100 } });
    expect((await request(app).get("/api/products/srch-cache")).body.price).toBe(49_900);

    await prisma.user.create({ data: { username, name: "Srch Admin", role: "OWNER", passwordHash: await argon2.hash(password) } });
    const agent = request.agent(app);
    await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
    await agent
      .put(`/api/admin/store-products/${p.id}`)
      .send({
        name: "Srch Cache",
        categoryId,
        variants: [{ id: p.variants[0].id, sku: "SRCH-ZQX-006", label: "One", mrp: 49_900, price: 39_900 }],
      })
      .expect(200);
    expect((await request(app).get("/api/products/srch-cache")).body.price).toBe(39_900);
  });
});
