import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";

// Integration tests: run against the seeded dev database. Every row this file creates has the "seo-" prefix.
const PREFIX = "seo-";
const SHOP = "https://www.boonbaby.test";
const dir = mkdtempSync(path.join(tmpdir(), "seo-shell-"));
const template = path.join(dir, "index.html");
const app = createApp();
const env = { SHOP_INDEX_HTML: process.env.SHOP_INDEX_HTML, PUBLIC_SHOP_URL: process.env.PUBLIC_SHOP_URL };

const cleanup = () => prisma.product.deleteMany({ where: { slug: { startsWith: PREFIX } } });

/** Parsed JSON-LD blocks from a rendered page. */
const jsonLd = (html: string): Record<string, unknown>[] =>
  [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

beforeAll(async () => {
  writeFileSync(
    template,
    '<!doctype html><html lang="en-IN"><head><meta charset="UTF-8" /><title>Boon Baby</title><script type="module" src="/assets/app.js"></script></head><body><div id="root"></div></body></html>',
  );
  process.env.SHOP_INDEX_HTML = template;
  process.env.PUBLIC_SHOP_URL = SHOP;
  await cleanup();
  const category = await prisma.category.findFirstOrThrow({ where: { parentId: null } });
  await prisma.product.create({
    data: {
      name: "Seo Muslin Swaddle",
      slug: `${PREFIX}swaddle`,
      description: "Breathable organic cotton muslin swaddle that keeps newborns snug and cool through the night.",
      price: 49_900,
      mrp: 59_900,
      categoryId: category.id,
      images: { create: [{ url: "/uploads/seo-swaddle.jpg", alt: "Swaddle" }] },
      variants: { create: [{ sku: `${PREFIX}swaddle-1`, label: "Free size", price: 49_900, mrp: 59_900, stock: 4 }] },
    },
  });
  await prisma.product.create({
    data: {
      name: 'Evil </script><script>alert("x")</script> Bib',
      slug: `${PREFIX}evil`,
      description: "<b>bold</b> & more",
      price: 10_000,
      mrp: 10_000,
      categoryId: category.id,
      variants: { create: [{ sku: `${PREFIX}evil-1`, label: "One", price: 10_000, mrp: 10_000, stock: 0 }] },
    },
  });
});

afterAll(async () => {
  await cleanup();
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(dir, { recursive: true, force: true });
  await prisma.$disconnect();
});

describe("SEO renderer", () => {
  it("product page carries title, description, canonical, og:image and Product JSON-LD", async () => {
    const res = await request(app).get(`/__shop/p/${PREFIX}swaddle?utm_source=x`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/html/);
    expect(res.headers["cache-control"]).toBe("public, max-age=60");
    const html = res.text;
    expect(html).toContain("<title>Seo Muslin Swaddle | Boon Baby</title>");
    expect(html.match(/<title>/g)).toHaveLength(1);
    const description = /<meta name="description" content="([^"]+)"/.exec(html)?.[1] ?? "";
    expect(description.length).toBeGreaterThanOrEqual(120);
    expect(description.length).toBeLessThanOrEqual(160);
    expect(html).toContain(`<link rel="canonical" href="${SHOP}/p/${PREFIX}swaddle" />`);
    expect(html).toContain(`<meta property="og:image" content="${SHOP}/uploads/seo-swaddle.jpg" />`);
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html).not.toContain('name="robots"');
    expect(html).toContain('<script type="module" src="/assets/app.js"></script>');

    const blocks = jsonLd(html);
    const product = blocks.find((b) => b["@type"] === "Product")!;
    expect(product).toMatchObject({
      name: "Seo Muslin Swaddle",
      sku: `${PREFIX}swaddle-1`,
      brand: { name: "Boon Baby" },
      image: [`${SHOP}/uploads/seo-swaddle.jpg`],
      offers: { priceCurrency: "INR", price: "499.00", availability: "https://schema.org/InStock" },
    });
    expect(product).not.toHaveProperty("aggregateRating");
    expect(blocks.some((b) => b["@type"] === "BreadcrumbList")).toBe(true);
  });

  it("escapes a product name containing markup", async () => {
    const res = await request(app).get(`/__shop/p/${PREFIX}evil`);
    expect(res.status).toBe(200);
    expect(res.text).not.toContain("<script>alert");
    expect(res.text).toContain("<title>Evil &lt;/script&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; Bib | Boon Baby</title>");
    const product = jsonLd(res.text).find((b) => b["@type"] === "Product")!;
    expect(product.name).toBe('Evil </script><script>alert("x")</script> Bib');
    expect(product.offers).toMatchObject({ availability: "https://schema.org/OutOfStock" });
  });

  it("unknown slugs and routes return 404 with noindex and the app shell", async () => {
    for (const url of [`/__shop/p/${PREFIX}missing`, "/__shop/c/seo-nope", "/__shop/pages/seo-nope", "/__shop/blog/seo-nope", "/__shop/no/such/page"]) {
      const res = await request(app).get(url);
      expect(res.status, url).toBe(404);
      expect(res.headers["cache-control"]).toBe("no-cache");
      expect(res.text).toContain('<meta name="robots" content="noindex" />');
      expect(res.text).toContain('<div id="root"></div>');
      expect(res.text).not.toContain('rel="canonical"');
    }
  });

  it("private pages are noindex, follow", async () => {
    for (const url of ["/__shop/cart", "/__shop/account/orders/BB123", "/__shop/search?q=bib"]) {
      const res = await request(app).get(url);
      expect(res.status, url).toBe(200);
      expect(res.text).toContain('<meta name="robots" content="noindex, follow" />');
    }
    const search = await request(app).get("/__shop/search?q=bib");
    expect(search.text).toContain(`<link rel="canonical" href="${SHOP}/search" />`);
  });

  it("home page has Organization and WebSite with a SearchAction", async () => {
    const res = await request(app).get("/__shop/");
    expect(res.status).toBe(200);
    const blocks = jsonLd(res.text);
    expect(blocks.map((b) => b["@type"])).toEqual(["Organization", "WebSite"]);
    expect(JSON.stringify(blocks[1])).toContain(`${SHOP}/search?q={search_term_string}`);
  });

  it("category listings keep ?page in the canonical and emit CollectionPage", async () => {
    const category = await prisma.category.findFirstOrThrow({ where: { parentId: null } });
    const res = await request(app).get(`/__shop/c/${category.slug}?page=2&sort=newest`);
    expect(res.status).toBe(200);
    expect(res.text).toContain(`<link rel="canonical" href="${SHOP}/c/${category.slug}?page=2" />`);
    expect(jsonLd(res.text).map((b) => b["@type"])).toEqual(["CollectionPage", "BreadcrumbList"]);
  });

  it("serves robots.txt", async () => {
    const res = await request(app).get("/robots.txt");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/plain/);
    for (const line of ["Allow: /", "Disallow: /cart", "Disallow: /checkout", "Disallow: /account", "Disallow: /wishlist", "Disallow: /api/", `Sitemap: ${SHOP}/sitemap.xml`]) {
      expect(res.text).toContain(line);
    }
  });

  it("serves sitemap.xml with active products and their lastmod", async () => {
    const res = await request(app).get("/sitemap.xml");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^application\/xml/);
    expect(res.text).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>/);
    expect(res.text).toContain(`<loc>${SHOP}/</loc>`);
    expect(res.text).toContain(`<loc>${SHOP}/blog</loc>`);
    expect(res.text).toMatch(new RegExp(`<loc>${SHOP}/p/${PREFIX}swaddle</loc><lastmod>\\d{4}-\\d{2}-\\d{2}T`));
    const category = await prisma.category.findFirstOrThrow({ where: { parentId: null } });
    expect(res.text).toContain(`<loc>${SHOP}/c/${category.slug}</loc>`);
  });
});
