import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";

// Integration tests: run against the seeded dev database (`npm run db:seed -w @boon/api`).
const app = createApp();

afterAll(() => prisma.$disconnect());

describe("catalog API", () => {
  it("GET /api/categories returns the 4 top-level categories with children", async () => {
    const res = await request(app).get("/api/categories");
    expect(res.status).toBe(200);
    expect(res.body.map((c: { slug: string }) => c.slug)).toEqual([
      "baby-clothing",
      "baby-accessories",
      "maternity-wear-and-accessories",
      "daily-essentials",
    ]);
    expect(res.body[0].children.length).toBeGreaterThan(0);
  });

  it("category filter includes products from subcategories", async () => {
    const res = await request(app).get("/api/products?category=baby-clothing&limit=48");
    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThan(0);
    expect(res.body.category).toMatchObject({ slug: "baby-clothing", parent: null });
  });

  it("unknown category returns 404", async () => {
    const res = await request(app).get("/api/products?category=nope");
    expect(res.status).toBe(404);
  });

  it("price filter and sort are applied", async () => {
    const res = await request(app).get("/api/products?price=500-999&sort=price-asc&limit=48");
    expect(res.status).toBe(200);
    const prices: number[] = res.body.items.map((p: { price: number }) => p.price);
    expect(prices.length).toBeGreaterThan(0);
    expect(prices.every((p) => p >= 50000 && p <= 99999)).toBe(true);
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
  });

  it("gender filter matches exactly", async () => {
    const res = await request(app).get("/api/products?gender=BOY&limit=48");
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.items.every((p: { gender: string }) => p.gender === "BOY")).toBe(true);
  });

  it("gender facet only appears where boy/girl items exist", async () => {
    const clothing = await request(app).get("/api/products?category=baby-clothing");
    expect(clothing.body.facets.gender.map((g: { value: string }) => g.value)).toContain("GIRL");
    const essentials = await request(app).get("/api/products?category=daily-essentials");
    expect(essentials.body.facets.gender).toEqual([]);
  });

  it("facet counts ignore their own filter but apply the others", async () => {
    const all = await request(app).get("/api/products?category=baby-clothing");
    const girl = await request(app).get("/api/products?category=baby-clothing&gender=GIRL");
    // Selecting a gender does not shrink the gender options themselves.
    expect(girl.body.facets.gender).toEqual(all.body.facets.gender);
    const girlPriceTotal = girl.body.facets.price.reduce((n: number, b: { count: number }) => n + b.count, 0);
    expect(girlPriceTotal).toBe(girl.body.total);
    expect(all.body.facets.age.some((a: { value: string }) => a.value === "MOM")).toBe(false);
  });

  it("hides subcategories with no active products", async () => {
    const res = await request(app).get("/api/categories");
    const children = res.body.flatMap((c: { children: unknown[] }) => c.children);
    expect(children.length).toBeGreaterThan(0);
    for (const child of children as { slug: string }[]) {
      const list = await request(app).get(`/api/products?category=${child.slug}&limit=1`);
      expect(list.body.total).toBeGreaterThan(0);
    }
  });

  it("search matches product names case-insensitively", async () => {
    const res = await request(app).get("/api/products?q=SWADDLE");
    expect(res.body.items.some((p: { slug: string }) => p.slug.includes("swaddle"))).toBe(true);
    for (const p of res.body.items) {
      expect(typeof p.reviewCount).toBe("number");
      expect(p.avgRating === null || typeof p.avgRating === "number").toBe(true);
    }
  });

  it("invalid query is rejected with 400", async () => {
    const res = await request(app).get("/api/products?age=TEEN&limit=999");
    expect(res.status).toBe(400);
  });

  it("product detail hides exact stock and includes related items", async () => {
    const list = await request(app).get("/api/products?limit=1");
    const slug = list.body.items[0].slug;
    const res = await request(app).get(`/api/products/${slug}`);
    expect(res.status).toBe(200);
    expect(res.body.variants.length).toBeGreaterThan(0);
    expect(res.body.variants[0]).not.toHaveProperty("stock");
    expect(res.body.variants[0]).toHaveProperty("inStock");
    expect(Array.isArray(res.body.related)).toBe(true);
  });

  it("missing product returns 404", async () => {
    const res = await request(app).get("/api/products/does-not-exist");
    expect(res.status).toBe(404);
  });
});
