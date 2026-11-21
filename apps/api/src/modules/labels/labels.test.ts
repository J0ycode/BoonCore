import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { backfillBarcodes, isValidEan13 } from "../../lib/barcode.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";
import { DEFAULT_LABEL_LAYOUT, LABEL_LAYOUT_KEY } from "./schema.js";

// Integration tests against the dev database. Rows are prefixed p8lb- / P8LB- and are removed again.
const app = createApp();
const password = "p8lb-correct-horse-battery";
const users = { owner: "p8lb-owner", storeStaff: "p8lb-store", staff: "p8lb-staff" } as const;
type Agent = ReturnType<typeof request.agent>;
const agents = {} as Record<keyof typeof users, Agent>;
let categoryId = 0;
let savedLayout: { value: string } | null = null;

const size = (sku: string, extra: Record<string, unknown> = {}) => ({ sku, label: sku.slice(-2), mrp: 129_900, price: 99_900, ...extra });
const body = (name: string, variants: ReturnType<typeof size>[]) => ({ name, categoryId, gender: "UNISEX", variants });

async function cleanup() {
  await prisma.stockMovement.deleteMany({ where: { variant: { sku: { startsWith: "p8lb-" } } } });
  await prisma.inventoryLevel.deleteMany({ where: { variant: { sku: { startsWith: "p8lb-" } } } });
  await prisma.product.deleteMany({ where: { name: { startsWith: "p8lb" } } });
  await prisma.location.deleteMany({ where: { code: "P8LB-A" } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "p8lb-" } } });
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  savedLayout = await prisma.setting.findUnique({ where: { key: LABEL_LAYOUT_KEY }, select: { value: true } });
  const passwordHash = await argon2.hash(password);
  const roles = { owner: "OWNER", storeStaff: "STORE_STAFF", staff: "STAFF" } as const;
  for (const key of Object.keys(users) as (keyof typeof users)[]) {
    await prisma.user.create({ data: { username: users[key], name: `p8lb ${key}`, role: roles[key], passwordHash } });
    agents[key] = request.agent(app);
    await agents[key].post("/api/admin/auth/login").send({ username: users[key], password }).expect(200);
  }
  categoryId = (await prisma.category.findFirstOrThrow({ where: { parentId: { not: null } } })).id;
});

afterAll(async () => {
  await cleanup();
  if (savedLayout) await prisma.setting.update({ where: { key: LABEL_LAYOUT_KEY }, data: { value: savedLayout.value } });
  else await prisma.setting.deleteMany({ where: { key: LABEL_LAYOUT_KEY } });
  await prisma.$disconnect();
});

describe("automatic size barcodes", () => {
  it("gives new sizes a valid in-store EAN-13 and keeps a supplier barcode", async () => {
    const res = await agents.storeStaff
      .post("/api/admin/store-products")
      .send(body("p8lb Muslin Wrap", [size("p8lb-wrap-s1"), size("p8lb-wrap-s2", { barcode: "SUP-P8LB-77" })]))
      .expect(201);
    const [a, b] = res.body.product.variants as { barcode: string }[];
    expect(a.barcode).toMatch(/^20\d{11}$/);
    expect(isValidEan13(a.barcode)).toBe(true);
    expect(b.barcode).toBe("SUP-P8LB-77");
  });

  it("never overwrites a barcode when an edit sends it empty, and fills new sizes", async () => {
    const product = await prisma.product.findFirstOrThrow({ where: { name: "p8lb Muslin Wrap" }, include: { variants: { orderBy: { sortOrder: "asc" } } } });
    const variants = product.variants.map((v) => ({ id: v.id, sku: v.sku, label: v.label, mrp: v.mrp, price: v.price, barcode: "" }));
    await agents.storeStaff
      .put(`/api/admin/store-products/${product.id}`)
      .send(body("p8lb Muslin Wrap", [...variants, size("p8lb-wrap-s3")] as ReturnType<typeof size>[]))
      .expect(200);
    const after = await prisma.productVariant.findMany({ where: { productId: product.id }, orderBy: { id: "asc" } });
    expect(after[0].barcode).toBe(product.variants[0].barcode);
    expect(after[1].barcode).toBe("SUP-P8LB-77");
    expect(isValidEan13(after[2].barcode!)).toBe(true);
  });

  it("rejects a typed EAN-13 with a wrong check digit", async () => {
    const res = await agents.storeStaff.post("/api/admin/store-products").send(body("p8lb Bad Code", [size("p8lb-bad-s1", { barcode: "4006381333932" })]));
    expect(res.status).toBe(400);
  });

  it("never hands out the same barcode to concurrent creates", async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => agents.storeStaff.post("/api/admin/store-products").send(body(`p8lb Burst ${i}`, [size(`p8lb-burst-${i}a`), size(`p8lb-burst-${i}b`)]))),
    );
    for (const r of results) expect(r.status).toBe(201);
    const codes = results.flatMap((r) => (r.body.product.variants as { barcode: string }[]).map((v) => v.barcode));
    expect(codes).toHaveLength(16);
    expect(new Set(codes).size).toBe(16);
    expect(codes.every(isValidEan13)).toBe(true);
  });

  it("backfills sizes without a barcode and leaves the others alone", async () => {
    const p = await prisma.product.create({
      data: {
        name: "p8lb Backfill",
        slug: "p8lb-backfill",
        description: "",
        price: 10_000,
        mrp: 10_000,
        categoryId,
        variants: { create: [{ sku: "p8lb-bf-1", label: "A", mrp: 10_000, price: 10_000 }, { sku: "p8lb-bf-2", label: "B", mrp: 10_000, price: 10_000, barcode: "P8LB-KEEP" }] },
      },
      include: { variants: { orderBy: { sku: "asc" } } },
    });
    expect(p.variants[0].barcode).toBeNull();
    expect(await backfillBarcodes(prisma)).toBeGreaterThanOrEqual(1);
    const after = await prisma.productVariant.findMany({ where: { productId: p.id }, orderBy: { sku: "asc" } });
    expect(isValidEan13(after[0].barcode!)).toBe(true);
    expect(after[1].barcode).toBe("P8LB-KEEP");
  });

  it("is found by a POS barcode scan", async () => {
    const shopId = (await prisma.location.create({ data: { name: "p8lb Shop", code: "P8LB-A", type: "STORE" } })).id;
    const v = await prisma.productVariant.findUniqueOrThrow({ where: { sku: "p8lb-wrap-s1" } });
    const res = await agents.owner.get("/api/admin/pos/products").query({ locationId: shopId, q: v.barcode }).expect(200);
    expect(res.body.exactVariantId).toBe(v.id);
  });

  it("regenerates an unsold size's barcode for catalog roles only", async () => {
    const v = await prisma.productVariant.findUniqueOrThrow({ where: { sku: "p8lb-wrap-s1" } });
    expect((await agents.staff.post(`/api/admin/labels/variants/${v.id}/barcode`)).status).toBe(403);
    const res = await agents.storeStaff.post(`/api/admin/labels/variants/${v.id}/barcode`).expect(200);
    expect(res.body.barcode).not.toBe(v.barcode);
    expect(isValidEan13(res.body.barcode)).toBe(true);
  });
});

describe("label layout and print data", () => {
  it("serves the 65-up defaults until a layout is saved", async () => {
    await prisma.setting.deleteMany({ where: { key: LABEL_LAYOUT_KEY } });
    const res = await agents.storeStaff.get("/api/admin/labels/layout").expect(200);
    expect(res.body).toEqual({ layout: DEFAULT_LABEL_LAYOUT, isDefault: true });
    expect(res.body.layout.columns * res.body.layout.rows).toBe(65);
  });

  it("lets OWNER save a layout, refuses STORE_STAFF and STAFF, and validates the sheet fits", async () => {
    const layout = { ...DEFAULT_LABEL_LAYOUT, labelHeight: 21, dpi: 300 };
    expect((await agents.storeStaff.put("/api/admin/labels/layout").send(layout)).status).toBe(403);
    expect((await agents.staff.put("/api/admin/labels/layout").send(layout)).status).toBe(403);
    expect((await agents.owner.put("/api/admin/labels/layout").send({ ...layout, columns: 6 })).status).toBe(400);
    expect((await agents.owner.put("/api/admin/labels/layout").send({ ...layout, extra: 1 })).status).toBe(400);
    // Every line needs its own position.
    expect((await agents.owner.put("/api/admin/labels/layout").send({ ...layout, lineOrder: ["brand", "brand", "barcode", "name", "mrp"] })).status).toBe(400);
    await agents.owner.put("/api/admin/labels/layout").send(layout).expect(200);
    const res = await agents.storeStaff.get("/api/admin/labels/layout").expect(200);
    expect(res.body).toEqual({ layout, isDefault: false });
  });

  it("lets OWNER reset the layout to the defaults and refuses STORE_STAFF", async () => {
    await agents.owner.put("/api/admin/labels/layout").send({ ...DEFAULT_LABEL_LAYOUT, marginTop: 15 }).expect(200);
    expect((await agents.storeStaff.delete("/api/admin/labels/layout")).status).toBe(403);
    const res = await agents.owner.delete("/api/admin/labels/layout").expect(200);
    expect(res.body).toEqual({ layout: DEFAULT_LABEL_LAYOUT, isDefault: true });
    expect((await agents.storeStaff.get("/api/admin/labels/layout").expect(200)).body).toEqual({ layout: DEFAULT_LABEL_LAYOUT, isDefault: true });
  });

  it("refuses STAFF on every label route", async () => {
    for (const path of ["/api/admin/labels/layout", "/api/admin/labels/search?q=p8lb", "/api/admin/labels/items?variantIds=1", "/api/admin/labels/purchase-bills/1"]) {
      expect((await agents.staff.get(path)).status).toBe(403);
    }
  });

  it("returns sizes with name, MRP, barcode and stock at a location", async () => {
    const v = await prisma.productVariant.findUniqueOrThrow({ where: { sku: "p8lb-wrap-s1" } });
    const shop = await prisma.location.findUniqueOrThrow({ where: { code: "P8LB-A" } });
    await prisma.inventoryLevel.create({ data: { variantId: v.id, locationId: shop.id, quantity: 4 } });
    const res = await agents.storeStaff.get("/api/admin/labels/items").query({ variantIds: String(v.id), locationId: shop.id }).expect(200);
    expect(res.body.items).toEqual([expect.objectContaining({ variantId: v.id, productName: "p8lb Muslin Wrap", mrp: 129_900, barcode: v.barcode, stock: 4 })]);
    const found = await agents.storeStaff.get("/api/admin/labels/search").query({ q: v.barcode }).expect(200);
    expect(found.body.exactVariantId).toBe(v.id);
  });

  it("gives the total stock across locations when no location is given", async () => {
    const v = await prisma.productVariant.findUniqueOrThrow({ where: { sku: "p8lb-wrap-s1" } });
    const total = await prisma.inventoryLevel.aggregate({ where: { variantId: v.id }, _sum: { quantity: true } });
    expect(total._sum.quantity).toBeGreaterThanOrEqual(4);
    const res = await agents.storeStaff.get("/api/admin/labels/items").query({ variantIds: String(v.id) }).expect(200);
    expect(res.body.items[0].stock).toBe(total._sum.quantity);
  });

  it("lists every size of the most recently added products, newest first", async () => {
    await agents.storeStaff.post("/api/admin/store-products").send(body("p8lb Recent Older", [size("p8lb-old-s1")])).expect(201);
    await agents.storeStaff.post("/api/admin/store-products").send(body("p8lb Recent Newer", [size("p8lb-new-s1"), size("p8lb-new-s2")])).expect(201);
    const shop = await prisma.location.findUniqueOrThrow({ where: { code: "P8LB-A" } });
    const s2 = await prisma.productVariant.findUniqueOrThrow({ where: { sku: "p8lb-new-s2" } });
    await prisma.inventoryLevel.create({ data: { variantId: s2.id, locationId: shop.id, quantity: 7 } });

    const res = await agents.storeStaff.get("/api/admin/labels/search").query({ recent: 200, locationId: shop.id }).expect(200);
    const skus = (res.body.items as { sku: string }[]).map((i) => i.sku);
    // Other test files add products on the shared dev DB at the same time, so check order, not position.
    expect(skus.indexOf("p8lb-new-s1")).toBeGreaterThanOrEqual(0);
    expect(skus.indexOf("p8lb-new-s1")).toBeLessThan(skus.indexOf("p8lb-new-s2"));
    expect(skus.indexOf("p8lb-new-s2")).toBeLessThan(skus.indexOf("p8lb-old-s1"));
    expect(res.body.items.find((i: { sku: string }) => i.sku === "p8lb-new-s2")).toMatchObject({ productName: "p8lb Recent Newer", stock: 7 });
    expect(res.body.exactVariantId).toBeNull();

    const one = await agents.storeStaff.get("/api/admin/labels/search").query({ recent: 1 }).expect(200);
    expect(new Set((one.body.items as { productId: number }[]).map((i) => i.productId)).size).toBeLessThanOrEqual(1);
  });

  it("refuses a recent count outside 1-200, or a search and a count together", async () => {
    for (const query of [{ recent: 0 }, { recent: 201 }, { recent: "ten" }, { recent: 10, q: "p8lb" }, {}]) {
      expect((await agents.storeStaff.get("/api/admin/labels/search").query(query)).status).toBe(400);
    }
  });

  it("prefills from a purchase bill only for OWNER/DEVELOPER", async () => {
    expect((await agents.storeStaff.get("/api/admin/labels/purchase-bills/1")).status).toBe(403);
    expect((await agents.owner.get("/api/admin/labels/purchase-bills/999999999")).status).toBe(404);
  });
});

describe("stock added summary", () => {
  it("counts receipts and positive adjustments but not transfers in", async () => {
    const v = await prisma.productVariant.findUniqueOrThrow({ where: { sku: "p8lb-wrap-s2" } });
    const shop = await prisma.location.findUniqueOrThrow({ where: { code: "P8LB-A" } });
    await prisma.stockMovement.createMany({
      data: [
        { variantId: v.id, locationId: shop.id, delta: 10, reason: "RECEIVE", refType: "adjustment" },
        { variantId: v.id, locationId: shop.id, delta: 2, reason: "ADJUST", refType: "adjustment" },
        { variantId: v.id, locationId: shop.id, delta: -1, reason: "ADJUST", refType: "adjustment" },
        { variantId: v.id, locationId: shop.id, delta: 5, reason: "TRANSFER_IN", refType: "transfer" },
        { variantId: v.id, locationId: shop.id, delta: -3, reason: "POS_SALE", refType: "ORDER" },
      ],
    });
    const res = await agents.storeStaff.get(`/api/admin/store-products/${v.productId}/stock-summary`).expect(200);
    expect(res.body.totalAdded).toBe(12);
    expect(res.body.totalSold).toBe(3);
    expect(res.body.recent).toHaveLength(2);
    const list = await agents.storeStaff.get("/api/admin/store-products").query({ q: "p8lb Muslin" }).expect(200);
    expect(list.body.items[0].stockAdded).toBe(12);
  });
});
