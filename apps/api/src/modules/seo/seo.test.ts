import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { clearPublicCache } from "../../lib/publicCache.js";

// Integration tests: run against the seeded dev database. Every row this file creates has the "seo-" prefix.
const PREFIX = "seo-";
const SHOP = "https://www.boonbaby.test";
const dir = mkdtempSync(path.join(tmpdir(), "seo-shell-"));
const template = path.join(dir, "index.html");
const app = createApp();
const SEO_ENV = ["SEO_GOOGLE_SITE_VERIFICATION", "SEO_BING_SITE_VERIFICATION", "SOCIAL_INSTAGRAM", "SOCIAL_FACEBOOK"];
const env: Record<string, string | undefined> = {
  SHOP_INDEX_HTML: process.env.SHOP_INDEX_HTML,
  PUBLIC_SHOP_URL: process.env.PUBLIC_SHOP_URL,
  ...Object.fromEntries(SEO_ENV.map((key) => [key, process.env[key]])),
};

const cleanup = async () => {
  await prisma.product.deleteMany({ where: { slug: { startsWith: PREFIX } } });
  await prisma.location.deleteMany({ where: { code: { startsWith: PREFIX } } });
  await prisma.cmsBanner.deleteMany({ where: { heading: { startsWith: PREFIX } } });
};

/** The HTML inside #root of a rendered page. */
const rootContent = (html: string) => /<div id="root">([\s\S]*)<\/div><\/body>/.exec(html)?.[1] ?? "";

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
  for (const key of SEO_ENV) delete process.env[key];
  await cleanup();
  await prisma.location.createMany({
    data: [
      { name: "Seo <script>alert(1)</script> Mall", code: `${PREFIX}store`, type: "STORE", address: "12 MG Road, Kochi 682016", phone: "9876543210" },
      { name: "Seo Warehouse", code: `${PREFIX}wh`, type: "WAREHOUSE", address: "Plot 4, Aluva" },
      { name: "Seo No Address", code: `${PREFIX}noaddr`, type: "STORE" },
    ],
  });
  const category = await prisma.category.findFirstOrThrow({ where: { parentId: null } });
  await prisma.product.create({
    data: {
      name: "Seo Muslin Swaddle",
      slug: `${PREFIX}swaddle`,
      websiteStatus: "LIVE",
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
      websiteStatus: "LIVE",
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
  beforeEach(() => clearPublicCache());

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

  it("home page has Organization, WebSite with a SearchAction, and a Store per STORE location with an address", async () => {
    const res = await request(app).get("/__shop/");
    expect(res.status).toBe(200);
    expect(res.text).toContain("<title>Baby Shop in Kerala — Baby Clothes &amp; Essentials | Boon Baby</title>");
    const description = /<meta name="description" content="([^"]+)"/.exec(res.text)?.[1] ?? "";
    expect(description).toContain("Boon Baby");
    expect(description).toContain("baby shop in Kerala");
    expect(description.length).toBeGreaterThanOrEqual(140);
    expect(description.length).toBeLessThanOrEqual(160);

    const blocks = jsonLd(res.text);
    expect(blocks.slice(0, 2).map((b) => b["@type"])).toEqual(["Organization", "WebSite"]);
    expect(blocks[0]).toMatchObject({ "@id": `${SHOP}/#organization`, name: "Boon Baby", url: `${SHOP}/`, logo: `${SHOP}/brand/logo-square.png` });
    expect(blocks[0]).not.toHaveProperty("sameAs");
    expect(blocks[1]).toMatchObject({ alternateName: ["Boonbaby", "Boon Baby India"] });
    expect(JSON.stringify(blocks[1])).toContain(`${SHOP}/search?q={search_term_string}`);

    const ours = blocks.filter((b) => [b["@type"]].flat().includes("Store") && String(b.name).includes("Seo"));
    expect(ours).toHaveLength(1);
    expect(ours[0]).toMatchObject({
      name: "Boon Baby Seo <script>alert(1)</script> Mall",
      telephone: "+919876543210",
      address: { "@type": "PostalAddress", streetAddress: "12 MG Road", addressLocality: "Kochi", postalCode: "682016", addressCountry: "IN" },
      parentOrganization: { "@id": `${SHOP}/#organization` },
    });
    expect(res.text).not.toContain("<script>alert(1)");
  });

  it("home page preloads the first hero banner, with the phone image below 768px", async () => {
    await prisma.cmsBanner.create({
      data: { heading: `${PREFIX}hero`, imageUrl: "/brand/seo-hero.jpg", mobileImageUrl: "/brand/seo-hero-mobile.jpg", sortOrder: -100000 },
    });
    const res = await request(app).get("/__shop/");
    const head = res.text.slice(0, res.text.indexOf("</head>"));
    expect(head).toContain('<link rel="preload" as="image" href="/brand/seo-hero-mobile.jpg" media="(max-width: 767px)" fetchpriority="high" />');
    expect(head).toContain('<link rel="preload" as="image" href="/brand/seo-hero.jpg" media="(min-width: 768px)" fetchpriority="high" />');
  });

  it("home page renders crawlable content inside #root", async () => {
    const res = await request(app).get("/__shop/");
    const root = rootContent(res.text);
    expect(root).toContain("Boon Baby — baby shop in Kerala for baby clothing, care and essentials</h1>");
    const categories = await prisma.webCategory.findMany({ where: { parentId: null }, select: { slug: true } });
    expect(categories.length).toBeGreaterThan(0);
    for (const c of categories) expect(root).toContain(`href="/c/${c.slug}"`);
    expect(root).toContain("Seo &lt;script&gt;alert(1)&lt;/script&gt; Mall");
    expect(root).not.toContain("Seo Warehouse");
  });

  it("emits site verification meta on the home page only when set, and never twice", async () => {
    let res = await request(app).get("/__shop/");
    expect(res.text).not.toContain("google-site-verification");
    expect(res.text).not.toContain("msvalidate.01");

    process.env.SEO_GOOGLE_SITE_VERIFICATION = "abcDEF123_-token";
    process.env.SEO_BING_SITE_VERIFICATION = "0123456789ABCDEF0123456789ABCDEF";
    process.env.SOCIAL_INSTAGRAM = "https://www.instagram.com/boonbaby";
    process.env.SOCIAL_FACEBOOK = "http://facebook.com/boonbaby";
    clearPublicCache();
    res = await request(app).get("/__shop/");
    expect(res.text).toContain('<meta name="google-site-verification" content="abcDEF123_-token" />');
    expect(res.text).toContain('<meta name="msvalidate.01" content="0123456789ABCDEF0123456789ABCDEF" />');
    // The http:// env value is ignored.
    expect(jsonLd(res.text)[0].sameAs).toEqual(["https://www.instagram.com/boonbaby"]);
    const product = await request(app).get(`/__shop/p/${PREFIX}swaddle`);
    expect(product.text).not.toContain("google-site-verification");

    // The shop's index.html hardcodes the owner's tag; the renderer keeps it and adds no second one.
    const tagged = path.join(dir, "tagged.html");
    writeFileSync(
      tagged,
      '<!doctype html><html><head><meta name="google-site-verification" content="HARDCODED" /><title>Boon Baby</title></head><body><div id="root"></div></body></html>',
    );
    process.env.SHOP_INDEX_HTML = tagged;
    clearPublicCache();
    res = await request(app).get("/__shop/");
    expect(res.text.match(/google-site-verification/g)).toHaveLength(1);
    expect(res.text).toContain('<meta name="google-site-verification" content="HARDCODED" />');
    expect(res.text).toContain('<meta name="msvalidate.01"');

    process.env.SHOP_INDEX_HTML = template;
    for (const key of SEO_ENV) delete process.env[key];
  });

  it("product page body carries the name, price, MRP, availability and breadcrumb", async () => {
    const root = rootContent((await request(app).get(`/__shop/p/${PREFIX}swaddle`)).text);
    expect(root).toContain("Seo Muslin Swaddle</h1>");
    expect(root).toContain("Price: ₹499 (MRP ₹599)");
    expect(root).toContain("In stock");
    expect(root).toContain("Breathable organic cotton muslin swaddle");
    expect(root).toContain('<nav aria-label="Breadcrumb"><a href="/">Home</a>');

    const evil = rootContent((await request(app).get(`/__shop/p/${PREFIX}evil`)).text);
    expect(evil).toContain("Evil &lt;/script&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; Bib</h1>");
    expect(evil).toContain("Out of stock");
    expect(evil).toContain("bold&lt;/b &amp; more");
    expect(evil).not.toContain("<b");
  });

  it("category listings keep ?page in the canonical and emit CollectionPage", async () => {
    const category = await prisma.category.findFirstOrThrow({ where: { parentId: null } });
    const res = await request(app).get(`/__shop/c/${category.slug}?page=2&sort=newest`);
    expect(res.status).toBe(200);
    expect(res.text).toContain(`<link rel="canonical" href="${SHOP}/c/${category.slug}?page=2" />`);
    expect(jsonLd(res.text).map((b) => b["@type"])).toEqual(["CollectionPage", "BreadcrumbList"]);
    expect(rootContent(res.text)).toContain(`<a href="/c/${category.slug}" rel="prev">`);

    const first = rootContent((await request(app).get(`/__shop/c/${category.slug}`)).text);
    expect(first).toContain(`${category.name}</h1>`);
    expect(first).toMatch(/href="\/p\/[^"]+">[^<]+<\/a> – ₹/);
    expect(first).not.toContain('rel="prev"');
  });

  it("serves robots.txt", async () => {
    const res = await request(app).get("/robots.txt");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/plain/);
    for (const line of ["Allow: /", "Disallow: /cart", "Disallow: /checkout", "Disallow: /account", "Disallow: /wishlist", "Disallow: /api/", `Sitemap: ${SHOP}/sitemap.xml`]) {
      expect(res.text).toContain(line);
    }
  });

  it("serves llms.txt as Markdown with the shop's public sections", async () => {
    const res = await request(app).get("/llms.txt");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/markdown/);
    expect(res.text.startsWith("# Boon Baby\n\n> ")).toBe(true);
    expect(res.text).toContain(`[Sitemap](${SHOP}/sitemap.xml)`);
    expect(res.text).not.toMatch(/\/(cart|checkout|account|wishlist)/);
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

describe("shop postal addresses", () => {
  it("splits town, state and PIN so Google can match local searches", async () => {
    const { postalAddress } = await import("./service.js");
    expect(postalAddress("Myalil Complex, near Vallanghy Village Office, Nenmara, Palakkad, Kerala 678508")).toEqual({
      "@type": "PostalAddress",
      streetAddress: "Myalil Complex, near Vallanghy Village Office",
      addressLocality: "Nenmara",
      addressRegion: "Kerala",
      postalCode: "678508",
      addressCountry: "IN",
    });
    expect(postalAddress("Near Nenmara Bus Stand, Nenmara, Kerala 678508")).toMatchObject({
      streetAddress: "Near Nenmara Bus Stand",
      addressLocality: "Nenmara",
      addressRegion: "Kerala",
    });
    expect(postalAddress("Somewhere without a PIN")).toEqual({ "@type": "PostalAddress", streetAddress: "Somewhere without a PIN", addressCountry: "IN" });
  });
});

describe("shop opening hours", () => {
  it("turns ops text into OpeningHoursSpecification and skips groups that do not parse", async () => {
    const { openingHoursSpec } = await import("./service.js");
    expect(openingHoursSpec("Mo-Su 09:00-20:00")).toEqual([
      {
        "@type": "OpeningHoursSpecification",
        dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
        opens: "09:00",
        closes: "20:00",
      },
    ]);
    expect(openingHoursSpec("Mo-Sa 09:00-20:00; Su 10:00-14:00").map((h) => [h.dayOfWeek.length, h.opens, h.closes])).toEqual([
      [6, "09:00", "20:00"],
      [1, "10:00", "14:00"],
    ]);
    expect(openingHoursSpec("all day; Sa-Mo 09:00-20:00; Mo 25:00-26:00")).toEqual([]);
  });
});
