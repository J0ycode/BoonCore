import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { clearPublicCache } from "../../lib/publicCache.js";
import { prisma } from "../../lib/prisma.js";
import { backfillShopSlugs, mapLinks, resolveLocationSlug, shopSlug, townOf } from "./service.js";

// Integration tests against the dev database. Every location here has a code starting "stz-".
const PREFIX = "stz-";
const SHOP = "https://www.boonbaby.test";
const dir = mkdtempSync(path.join(tmpdir(), "stores-shell-"));
const template = path.join(dir, "index.html");
const app = createApp();
const saved = { SHOP_INDEX_HTML: process.env.SHOP_INDEX_HTML, PUBLIC_SHOP_URL: process.env.PUBLIC_SHOP_URL, BRAND_OPENING_HOURS: process.env.BRAND_OPENING_HOURS };

const cleanup = () => prisma.location.deleteMany({ where: { code: { startsWith: PREFIX } } });
const jsonLd = (html: string): Record<string, unknown>[] =>
  [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
const title = (html: string) => /<title>([^<]*)<\/title>/.exec(html)?.[1];

beforeAll(async () => {
  writeFileSync(template, '<!doctype html><html lang="en-IN"><head><title>Boon Baby</title></head><body><div id="root"></div></body></html>');
  process.env.SHOP_INDEX_HTML = template;
  process.env.PUBLIC_SHOP_URL = SHOP;
  process.env.BRAND_OPENING_HOURS = "Mo-Sa 09:30-20:30; Su 10:00-14:00";
  await cleanup();
  await prisma.location.createMany({
    data: [
      { name: "Stz Nenmara", code: `${PREFIX}nen`, type: "STORE", address: "Main Road, Stzpuram, Palakkad, Kerala 678508", phone: "9876500001" },
      { name: "Boon Baby Stz Kochi", code: `${PREFIX}koc`, type: "STORE", address: "12 MG Road, Stzkochi 682016" },
      { name: "Stz Closed", code: `${PREFIX}closed`, type: "STORE", address: "1 Road, Stzclosed, Kerala 600001", active: false },
      { name: "Stz No Address", code: `${PREFIX}noaddr`, type: "STORE" },
      { name: "Stz Warehouse", code: `${PREFIX}wh`, type: "WAREHOUSE", address: "Plot 4, Stzaluva, Kerala 683101" },
    ],
  });
  await backfillShopSlugs();
});

beforeEach(() => clearPublicCache());

afterAll(async () => {
  await cleanup();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(dir, { recursive: true, force: true });
  await prisma.$disconnect();
});

describe("shop slugs", () => {
  it("makes slugs from name and town, without repeating the town", () => {
    expect(shopSlug("Boon Baby", "Nenmara")).toBe("boon-baby-nenmara");
    expect(shopSlug("Boon Baby Nenmara", "Nenmara")).toBe("boon-baby-nenmara");
    expect(shopSlug("Café  Mall!", null)).toBe("cafe-mall");
    expect(townOf("Main Road, Nenmara, Palakkad, Kerala 678508")).toBe("Nenmara");
  });

  it("backfills only shops, and keeps typed slugs unique", async () => {
    const rows = await prisma.location.findMany({ where: { code: { startsWith: PREFIX } }, select: { code: true, slug: true } });
    const by = Object.fromEntries(rows.map((r) => [r.code, r.slug]));
    expect(by[`${PREFIX}nen`]).toBe("stz-nenmara-stzpuram");
    expect(by[`${PREFIX}koc`]).toBe("boon-baby-stz-kochi-stzkochi");
    expect(by[`${PREFIX}wh`]).toBeNull();
    await expect(resolveLocationSlug({ slug: "stz-nenmara-stzpuram", name: "x", type: "STORE" })).rejects.toMatchObject({ status: 409 });
    // A second shop in the same town gets its first address part; a full clash falls back to a number.
    expect(await resolveLocationSlug({ slug: null, name: "Stz Nenmara", address: "Main Road, Stzpuram, Palakkad, Kerala 678508", type: "STORE" })).toBe(
      "stz-nenmara-stzpuram-main-road",
    );
  });
});

describe("/stores pages", () => {
  it("lists only real, active shops with an address", async () => {
    const res = await request(app).get("/api/stores").expect(200);
    const slugs = (res.body.stores as { slug: string }[]).map((s) => s.slug).filter((s) => s.startsWith("stz-") || s.startsWith("boon-baby-stz"));
    expect(slugs.sort()).toEqual(["boon-baby-stz-kochi-stzkochi", "stz-nenmara-stzpuram"]);
    expect(res.body.hours[0]).toEqual({ dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], opens: "09:30", closes: "20:30" });
    await request(app).get("/api/stores/stz-closed-stzclosed").expect(404);
    await request(app).get("/api/stores/..%2Fx").expect(404);
  });

  it("renders a shop page with a unique title, Store JSON-LD and breadcrumbs", async () => {
    const res = await request(app).get("/__shop/stores/stz-nenmara-stzpuram").expect(200);
    expect(title(res.text)).toBe("Boon Baby, Stzpuram, Palakkad | Baby Shop");
    expect(res.text).toContain(`<link rel="canonical" href="${SHOP}/stores/stz-nenmara-stzpuram"`);
    const blocks = jsonLd(res.text);
    const store = blocks.find((b) => Array.isArray(b["@type"]) && (b["@type"] as string[]).includes("Store"))!;
    expect(store).toMatchObject({
      name: "Boon Baby Stz Nenmara",
      url: `${SHOP}/stores/stz-nenmara-stzpuram`,
      telephone: "+919876500001",
      address: { "@type": "PostalAddress", streetAddress: "Main Road", addressLocality: "Stzpuram", addressRegion: "Kerala", postalCode: "678508", addressCountry: "IN" },
      hasMap: mapLinks("Boon Baby Stz Nenmara", "Main Road, Stzpuram, Palakkad, Kerala 678508").mapsUrl,
    });
    expect((store.openingHoursSpecification as unknown[]).length).toBe(2);
    const crumbs = blocks.find((b) => b["@type"] === "BreadcrumbList")!;
    expect((crumbs.itemListElement as { item: string }[]).map((i) => i.item)).toEqual([`${SHOP}/`, `${SHOP}/stores`, `${SHOP}/stores/stz-nenmara-stzpuram`]);

    const other = await request(app).get("/__shop/stores/boon-baby-stz-kochi-stzkochi").expect(200);
    expect(title(other.text)).toBe("Boon Baby, Stzkochi | Baby Shop");
    // No phone on the location: no telephone in its JSON-LD.
    expect(jsonLd(other.text).find((b) => Array.isArray(b["@type"]))).not.toHaveProperty("telephone");
  });

  it("answers 404 for unknown, inactive or warehouse slugs, and lists shops on /stores", async () => {
    await request(app).get("/__shop/stores/stz-nope").expect(404);
    await request(app).get("/__shop/stores/stz-closed-stzclosed").expect(404);
    const index = await request(app).get("/__shop/stores").expect(200);
    expect(index.text).toContain('href="/stores/stz-nenmara-stzpuram"');
    expect(jsonLd(index.text).some((b) => b["@type"] === "BreadcrumbList")).toBe(true);
  });

  it("adds /stores and every shop page to the sitemap, and links them from the home page", async () => {
    const sitemap = await request(app).get("/sitemap.xml").expect(200);
    expect(sitemap.text).toContain(`<loc>${SHOP}/stores</loc>`);
    expect(sitemap.text).toContain(`<loc>${SHOP}/stores/stz-nenmara-stzpuram</loc>`);
    expect(sitemap.text).not.toContain("stzclosed");
    const home = await request(app).get("/__shop/").expect(200);
    expect(home.text).toContain('href="/stores"');
  });
});

describe("two shops in one town", () => {
  beforeAll(async () => {
    await prisma.location.createMany({
      data: [
        { name: "Boon Baby Stzmara", code: `${PREFIX}twin1`, type: "STORE", address: "Myalil Complex, near Vallanghy Village Office, Stzmara, Palakkad, Kerala 678508" },
        { name: "Boon Baby Stzmara", code: `${PREFIX}twin2`, type: "STORE", address: "Near Stzmara Bus Stand, Vadakkencherry Road, Stzmara, Palakkad, Kerala 678508" },
      ],
    });
    await backfillShopSlugs();
  });

  it("gives each a readable, unique slug and its own title, heading and description", async () => {
    const rows = await prisma.location.findMany({ where: { code: { in: [`${PREFIX}twin1`, `${PREFIX}twin2`] } }, orderBy: { code: "asc" }, select: { slug: true } });
    expect(rows.map((r) => r.slug)).toEqual(["boon-baby-stzmara-myalil-complex", "boon-baby-stzmara-near-stzmara-bus-stand"]);

    const one = await request(app).get("/__shop/stores/boon-baby-stzmara-myalil-complex").expect(200);
    const two = await request(app).get("/__shop/stores/boon-baby-stzmara-near-stzmara-bus-stand").expect(200);
    expect(title(one.text)).toBe("Boon Baby, Myalil Complex, Stzmara | Baby Shop");
    expect(title(two.text)).toBe("Boon Baby, Near Stzmara Bus Stand, Stzmara | Baby Shop");
    expect(one.text).toContain(">Boon Baby Stzmara, Myalil Complex</h1>");
    const description = (html: string) => /<meta name="description" content="([^"]*)"/.exec(html)?.[1];
    expect(description(one.text)).toContain("Boon Baby Stzmara at Myalil Complex is a Boon Baby baby shop in Stzmara, Palakkad");
    expect(description(one.text)).not.toBe(description(two.text));

    const api = await request(app).get("/api/stores/boon-baby-stzmara-near-stzmara-bus-stand").expect(200);
    expect(api.body.store.name).toBe("Boon Baby Stzmara, Near Stzmara Bus Stand");
    // A shop alone in its town keeps the plain labels.
    const solo = await request(app).get("/api/stores/stz-nenmara-stzpuram").expect(200);
    expect(solo.body.store.name).toBe("Boon Baby Stz Nenmara");
  });
});
