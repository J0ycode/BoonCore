import argon2 from "argon2";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { isValidEan13 } from "../../lib/barcode.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";
import { batchRows } from "./commit.js";
import type { ImportRow } from "./schema.js";
import { DEFAULT_CATEGORY, sizeLabel, toPaise, toQty } from "./service.js";

// Integration tests against the dev database. Rows are prefixed p9si / P9SI and are removed again.
const app = createApp();
const password = "p9si-correct-horse-battery";
const users = { owner: "p9si-owner", storeStaff: "p9si-store", staff: "p9si-staff" } as const;
type Agent = ReturnType<typeof request.agent>;
const agents = {} as Record<keyof typeof users, Agent>;
let locationId = 0;
let categoryId = 0;
let dealerA = 0;
let dealerB = 0;
let existing: { id: number; s: number; m: number };
let uncategorisedBefore = 0;

const PREVIEW = "/api/admin/stock-imports/preview";
const IMPORT = "/api/admin/stock-imports";

async function cleanup() {
  const where = { variant: { product: { name: { startsWith: "p9si", mode: "insensitive" as const } } } };
  await prisma.stockMovement.deleteMany({ where });
  await prisma.inventoryLevel.deleteMany({ where });
  await prisma.product.deleteMany({ where: { name: { startsWith: "p9si", mode: "insensitive" } } });
  await prisma.stockImport.deleteMany({ where: { fileName: { startsWith: "p9si" } } });
  await prisma.category.deleteMany({ where: { name: { startsWith: "p9si", mode: "insensitive" } } });
  await prisma.supplier.deleteMany({ where: { name: { startsWith: "p9si", mode: "insensitive" } } });
  await prisma.location.deleteMany({ where: { code: "P9SI-A" } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "p9si-" } } });
}

const level = async (variantId: number) =>
  (await prisma.inventoryLevel.findUnique({ where: { variantId_locationId: { variantId, locationId } } }))?.quantity ?? 0;

/** Rows without a category would create the shared "Uncategorised" category, so test rows get a test one. */
const withCategory = (rows: ImportRow[]) => rows.map((r) => ({ category: "p9si Cat Old", ...r }));
const commit = (agent: Agent, rows: ImportRow[], extra: Record<string, unknown> = {}) =>
  agent.post(IMPORT).send({ importId: randomUUID(), fileName: "p9si-sheet.csv", locationId, rows: withCategory(rows), ...extra });

beforeAll(async () => {
  await cleanup();
  uncategorisedBefore = await prisma.category.count({ where: { name: DEFAULT_CATEGORY } });
  loginIpLimiter.reset();
  const passwordHash = await argon2.hash(password);
  const roles = { owner: "OWNER", storeStaff: "STORE_STAFF", staff: "STAFF" } as const;
  for (const key of Object.keys(users) as (keyof typeof users)[]) {
    await prisma.user.create({ data: { username: users[key], name: `p9si ${key}`, role: roles[key], passwordHash } });
    agents[key] = request.agent(app);
    await agents[key].post("/api/admin/auth/login").send({ username: users[key], password }).expect(200);
  }
  locationId = (await prisma.location.create({ data: { name: "p9si Shop", code: "P9SI-A", type: "STORE" } })).id;
  categoryId = (await prisma.category.create({ data: { name: "p9si Cat Old", slug: "p9si-cat-old" } })).id;
  dealerA = (await prisma.supplier.create({ data: { name: "P9SI Dealer One" } })).id;
  dealerB = (await prisma.supplier.create({ data: { name: "p9si Dealer Two" } })).id;
  const product = await prisma.product.create({
    data: {
      name: "p9si Existing Vest",
      slug: "p9si-existing-vest",
      description: "",
      price: 19_900,
      mrp: 29_900,
      categoryId,
      supplierId: dealerB,
      variants: {
        create: [
          { sku: "p9si-ex-s", label: "S", mrp: 29_900, price: 19_900, barcode: "SUP-P9SI-1" },
          { sku: "p9si-ex-m", label: "M", mrp: 29_900, price: 19_900, barcode: "SUP-P9SI-2", sortOrder: 1 },
        ],
      },
    },
    include: { variants: { orderBy: { sortOrder: "asc" } } },
  });
  existing = { id: product.id, s: product.variants[0].id, m: product.variants[1].id };
  await prisma.inventoryLevel.create({ data: { variantId: existing.s, locationId, quantity: 5 } });
});

afterAll(async () => {
  await cleanup();
  // Every new-product row names a test category, so the shared default category is never created here.
  expect(await prisma.category.count({ where: { name: DEFAULT_CATEGORY } })).toBe(uncategorisedBefore);
  await prisma.$disconnect();
});

const sheet: ImportRow[] = [
  { row: 2, name: "anything", barcode: "SUP-P9SI-1", mrp: "299", qty: "3" },
  { row: 3, name: "p9si existing vest", sku: "P9SI-EX-M", mrp: "299", price: "199", qty: "7" },
  { row: 4, name: "p9si Existing Vest", category: "p9si Cat Old", size: "L", mrp: "349", price: "249", qty: "2" },
  { row: 5, name: "P9SI  Existing  Vest", category: "p9si cat old", size: "s", mrp: "299", qty: "1" },
  { row: 6, name: "p9si Romper", category: "p9si Cat New", size: "0-3 M", mrp: "₹ 499", qty: "4", supplier: "p9si  dealer one" },
  { row: 7, name: "P9SI romper", category: "p9si cat new", size: "3-6 M", mrp: "1,099.50", price: "999", qty: "0", supplier: "p9si New Dealer" },
  { row: 8, name: "", mrp: "100", qty: "1" },
  { row: 9, name: "p9si Bib", mrp: "100", price: "150", qty: "1" },
  { row: 10, name: "p9si Cap", mrp: "100", qty: "-2" },
  { row: 11, name: "p9si Sock", barcode: "SUP-P9SI-1", mrp: "100", qty: "1" },
  { row: 12, name: "p9si Mitt", mrp: "abc", qty: "1" },
];

describe("access", () => {
  it("refuses shop STAFF and allows store staff", async () => {
    await agents.staff.post(PREVIEW).send({ locationId, rows: sheet }).expect(403);
    await agents.staff.post(IMPORT).send({ importId: randomUUID(), fileName: "p9si-x.csv", locationId, rows: sheet }).expect(403);
    await agents.staff.get(IMPORT).expect(403);
    await agents.storeStaff.post(PREVIEW).send({ locationId, rows: sheet }).expect(200);
  });

  it("refuses the website stock location", async () => {
    const web = await prisma.location.findFirstOrThrow({ where: { type: "ONLINE" } });
    const res = await agents.owner.post(PREVIEW).send({ locationId: web.id, rows: sheet }).expect(400);
    expect(res.body.error).toMatch(/active shop/);
  });
});

describe("preview", () => {
  it("classifies rows, matches barcode then SKU then name + size, and reports errors", async () => {
    const res = await agents.storeStaff.post(PREVIEW).send({ locationId, rows: sheet }).expect(200);
    const by = new Map((res.body.rows as { row: number; kind: string; matchedBy: string | null; errors: string[]; warnings: string[]; newCategory: boolean; newSupplier: boolean; delta: number }[]).map((r) => [r.row, r]));
    expect(by.get(2)).toMatchObject({ kind: "MATCH", matchedBy: "barcode", delta: -2 });
    expect(by.get(2)!.warnings.join()).toMatch(/Matched by barcode/);
    expect(by.get(3)).toMatchObject({ kind: "MATCH", matchedBy: "sku", delta: 7 });
    expect(by.get(4)).toMatchObject({ kind: "NEW_SIZE" });
    expect(by.get(5)!.errors.join()).toMatch(/Same product and size as row 2/);
    expect(by.get(6)).toMatchObject({ kind: "NEW_PRODUCT", newCategory: true, newSupplier: false });
    expect(by.get(7)).toMatchObject({ kind: "NEW_SIZE", newSupplier: false });
    expect(by.get(7)!.warnings.join()).toMatch(/Supplier differs from row 6/);
    expect(by.get(8)!.errors).toContain("Name is missing");
    expect(by.get(9)!.errors).toContain("Selling price is above MRP");
    expect(by.get(10)!.errors).toContain("Quantity cannot be negative");
    expect(by.get(11)!.errors.join()).toMatch(/Barcode also on row 2/);
    expect(by.get(12)!.errors).toContain("MRP is not a valid price");
    expect(res.body.summary).toMatchObject({ rows: 11, newProducts: 1, newSizes: 3, matched: 2, pieces: 3 + 7 + 2 + 4 + 0, errorRows: 6 });
    expect(res.body.summary.newCategories).toEqual(["p9si Cat New"]);
    expect(res.body.summary.newSuppliers).toEqual([]);
    // Nothing written.
    expect(await level(existing.s)).toBe(5);
    expect(await prisma.product.count({ where: { name: { equals: "p9si Romper", mode: "insensitive" } } })).toBe(0);
  });

  it("warns when a product's existing supplier differs, and when sheet prices differ from saved ones", async () => {
    const res = await agents.owner
      .post(PREVIEW)
      .send({ locationId, rows: [{ row: 2, name: "p9si Existing Vest", size: "M", mrp: "399", qty: "1", supplier: "p9si dealer one" }] })
      .expect(200);
    expect(res.body.rows[0].warnings.join()).toMatch(/already has supplier "p9si Dealer Two"/);
    expect(res.body.rows[0].warnings.join()).toMatch(/Saved prices kept/);
  });
});

describe("import", () => {
  let importId = "";
  let body: ReturnType<typeof JSON.parse>;

  it("sets existing sizes to the count, creates products and sizes, and keeps errors out", async () => {
    importId = randomUUID();
    const before = await prisma.stockMovement.count({ where: { locationId } });
    const res = await agents.storeStaff.post(IMPORT).send({ importId, fileName: "p9si-sheet.csv", locationId, mode: "SET", rows: sheet }).expect(201);
    body = res.body;
    expect(res.body.import).toMatchObject({ newProducts: 1, newSizes: 3, matched: 2, skipped: 6, pieces: 16, status: "DONE" });
    expect(res.body.summary).toBe("Imported 1 product, 3 sizes, 16 pieces into p9si Shop");

    expect(await level(existing.s)).toBe(3);
    expect(await level(existing.m)).toBe(7);
    const moves = await prisma.stockMovement.findMany({ where: { refType: "STOCK_IMPORT", refId: res.body.import.id }, orderBy: { id: "asc" } });
    expect(moves.find((m) => m.variantId === existing.s)).toMatchObject({ delta: -2, reason: "ADJUST", note: "Stock count (import)" });
    expect(moves.find((m) => m.variantId === existing.m)).toMatchObject({ delta: 7, note: "Stock count (import)" });
    // Five valid rows, one with qty 0 (no movement).
    expect(await prisma.stockMovement.count({ where: { locationId } })).toBe(before + 4);

    const romper = await prisma.product.findFirstOrThrow({
      where: { name: "p9si Romper" },
      include: { variants: { orderBy: { sortOrder: "asc" } }, category: true, websiteSubmissions: true },
    });
    expect(romper.variants.map((v) => v.label)).toEqual(["0-3 M", "3-6 M"]);
    expect(romper.category.name).toBe("p9si Cat New");
    expect(romper.websiteStatus).toBe("NOT_LISTED");
    expect(romper.websiteSubmissions).toHaveLength(0);
    expect(romper.supplierId).toBe(dealerA);
    expect(romper.price).toBe(49_900);
    for (const v of romper.variants) {
      expect(isValidEan13(v.barcode!)).toBe(true);
      expect(v.sku).toMatch(/^BB\d{6}$/);
    }
    expect(romper.variants[1]).toMatchObject({ mrp: 109_950, price: 99_900 });
    expect(await level(romper.variants[0].id)).toBe(4);
    expect(await level(romper.variants[1].id)).toBe(0);
    const opening = moves.find((m) => m.variantId === romper.variants[0].id);
    expect(opening).toMatchObject({ delta: 4, note: "Opening stock (import)" });

    // New size L on the existing product; its supplier (Dealer Two) is not overwritten.
    const vest = await prisma.product.findUniqueOrThrow({ where: { id: existing.id }, include: { variants: true } });
    expect(vest.variants.map((v) => v.label).sort()).toEqual(["L", "M", "S"]);
    expect(vest.supplierId).toBe(dealerB);
    // The romper's second supplier name is not used, so it is not created either.
    expect(await prisma.supplier.count({ where: { name: { equals: "p9si New Dealer", mode: "insensitive" } } })).toBe(0);
    expect(await prisma.supplier.count({ where: { name: { equals: "p9si dealer one", mode: "insensitive" } } })).toBe(1);
  });

  it("does not add the stock twice on a retry or double click", async () => {
    const levels = [await level(existing.s), await level(existing.m)];
    const moves = await prisma.stockMovement.count({ where: { locationId } });
    const again = await agents.storeStaff.post(IMPORT).send({ importId, fileName: "p9si-sheet.csv", locationId, mode: "SET", rows: sheet }).expect(200);
    expect(again.body.replayed).toBe(true);
    expect(again.body.import.id).toBe(body.import.id);
    expect([await level(existing.s), await level(existing.m)]).toEqual(levels);
    expect(await prisma.stockMovement.count({ where: { locationId } })).toBe(moves);
    expect(await prisma.product.count({ where: { name: "p9si Romper" } })).toBe(1);
  });

  it("runs concurrent copies of one import only once", async () => {
    const id = randomUUID();
    const rows: ImportRow[] = [{ row: 2, name: "p9si Twin", category: "p9si Cat Old", mrp: "100", qty: "5" }];
    const send = () => agents.storeStaff.post(IMPORT).send({ importId: id, fileName: "p9si-twin.csv", locationId, rows });
    const [a, b] = await Promise.all([send(), send()]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    const twin = await prisma.product.findMany({ where: { name: "p9si Twin" }, include: { variants: true } });
    expect(twin).toHaveLength(1);
    expect(await level(twin[0].variants[0].id)).toBe(5);
  });

  it("adds to current stock when asked", async () => {
    const res = await commit(agents.owner, [{ row: 2, name: "Vest", barcode: "SUP-P9SI-1", mrp: "299", qty: "2" }], { mode: "ADD" }).expect(201);
    expect(await level(existing.s)).toBe(5);
    const move = await prisma.stockMovement.findFirstOrThrow({ where: { refType: "STOCK_IMPORT", refId: res.body.import.id } });
    expect(move).toMatchObject({ delta: 2, note: "Opening stock (import)" });
  });

  it("refuses a reused import id with a different sheet", async () => {
    const res = await agents.owner.post(IMPORT).send({ importId, fileName: "p9si-sheet.csv", locationId, mode: "ADD", rows: sheet }).expect(409);
    expect(res.body.error).toMatch(/different sheet/);
  });

  it("matches suppliers ignoring case and spaces, creates missing ones, and keeps a product's first supplier", async () => {
    const rows: ImportRow[] = [
      { row: 2, name: "p9si Blanket", mrp: "800", qty: "1", supplier: " P9SI   NEW dealer " },
      { row: 3, name: "p9si Blanket", size: "Big", mrp: "900", qty: "1", supplier: "p9si Dealer Two" },
      { row: 4, name: "p9si Pillow", mrp: "300", qty: "1", supplier: "p9si dealer TWO" },
    ];
    const preview = await agents.storeStaff.post(PREVIEW).send({ locationId, rows: withCategory(rows) }).expect(200);
    expect(preview.body.rows.map((r: { newSupplier: boolean }) => r.newSupplier)).toEqual([true, false, false]);
    expect(preview.body.summary.newSuppliers).toEqual(["P9SI NEW dealer"]);
    await commit(agents.storeStaff, rows).expect(201);
    const created = await prisma.supplier.findMany({ where: { name: { equals: "P9SI NEW dealer", mode: "insensitive" } } });
    expect(created).toHaveLength(1);
    const blanket = await prisma.product.findFirstOrThrow({ where: { name: "p9si Blanket" } });
    expect(blanket.supplierId).toBe(created[0].id);
    const pillow = await prisma.product.findFirstOrThrow({ where: { name: "p9si Pillow" } });
    expect(pillow.supplierId).toBe(dealerB);

    // A later import naming another supplier never overwrites the one already set.
    await commit(agents.storeStaff, [{ row: 2, name: "p9si Pillow", size: "Free size", mrp: "300", qty: "4", supplier: "p9si Dealer One" }]).expect(201);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: pillow.id } })).supplierId).toBe(dealerB);
    expect(await prisma.supplier.count({ where: { name: { startsWith: "p9si", mode: "insensitive" } } })).toBe(3);
  });

  it("lists the import, downloads the result CSV, and prefills labels", async () => {
    const list = await agents.storeStaff.get(IMPORT).expect(200);
    expect(list.body.items.some((i: { id: number }) => i.id === body.import.id)).toBe(true);
    const csv = await agents.storeStaff.get(`${IMPORT}/${body.import.id}/result.csv`).expect(200);
    const lines = csv.text.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toBe("row,name,size,supplier,outcome,message,product_id,size_id,sku,barcode,qty,before,after,change");
    expect(lines).toHaveLength(12);
    expect(lines.find((l) => l.startsWith("6,"))).toMatch(/NEW_PRODUCT/);
    expect(lines.find((l) => l.startsWith("8,"))).toMatch(/SKIPPED,Name is missing/);
    const labels = await agents.storeStaff.get(`/api/admin/labels/stock-imports/${body.import.id}`).expect(200);
    const qty = Object.fromEntries((labels.body.items as { label: string; productName: string; quantity: number }[]).map((i) => [`${i.productName} ${i.label}`, i.quantity]));
    expect(qty).toEqual({ "p9si Existing Vest M": 7, "p9si Existing Vest L": 2, "p9si Romper 0-3 M": 4 });
  });

  it("shows the supplier on the store product and filters the list by it", async () => {
    const detail = await agents.storeStaff.get(`/api/admin/store-products/${existing.id}`).expect(200);
    expect(detail.body.product.supplier).toEqual({ id: dealerB, name: "p9si Dealer Two" });
    const list = await agents.storeStaff.get(`/api/admin/store-products?supplierId=${dealerB}&q=p9si`).expect(200);
    expect(list.body.items.map((p: { name: string }) => p.name).sort()).toEqual(["p9si Existing Vest", "p9si Pillow"]);
    const suppliers = await agents.storeStaff.get("/api/admin/store-products/suppliers").expect(200);
    expect(suppliers.body.suppliers.some((s: { id: number }) => s.id === dealerB)).toBe(true);
  });
});

describe("owner SKU codes (no barcodes)", () => {
  it("keeps the SKU as typed (trimmed), gives every size a generated EAN-13, and matches the SKU in any case", async () => {
    const res = await commit(agents.storeStaff, [
      { row: 2, name: "p9si Frock", size: "1Y", sku: "  BB/fr-01a ", mrp: "650", qty: "3" },
      { row: 3, name: "p9si Frock", size: "2Y", sku: "BB/FR-02A", mrp: "650", qty: "2" },
    ]).expect(201);
    const frock = await prisma.product.findFirstOrThrow({ where: { name: "p9si Frock" }, include: { variants: { orderBy: { sortOrder: "asc" } } } });
    expect(frock.variants.map((v) => v.sku)).toEqual(["BB/fr-01a", "BB/FR-02A"]);
    for (const v of frock.variants) expect(isValidEan13(v.barcode!)).toBe(true);
    expect(res.body.import.newSizes).toBe(2);

    const again = await agents.storeStaff.post(PREVIEW).send({ locationId, rows: [{ row: 2, name: "Frock", sku: "bb/FR-01A", mrp: "650", qty: "5" }] }).expect(200);
    expect(again.body.rows[0]).toMatchObject({ kind: "MATCH", matchedBy: "sku", variantId: frock.variants[0].id, delta: 2 });
  });

  it("rejects a SKU repeated in the sheet in another case, or one that belongs to a different size", async () => {
    const res = await agents.storeStaff
      .post(PREVIEW)
      .send({
        locationId,
        rows: [
          { row: 2, name: "p9si Hat", sku: "P9SI-HAT", mrp: "100", qty: "1" },
          { row: 3, name: "p9si Hat", size: "L", sku: "p9si-hat", mrp: "100", qty: "1" },
          { row: 4, name: "p9si Vest", barcode: "SUP-P9SI-1", sku: "p9si-ex-m", mrp: "299", qty: "1" },
        ],
      })
      .expect(200);
    expect(res.body.rows[1].errors.join()).toMatch(/SKU also on row 2/);
    expect(res.body.rows[2].errors.join()).toMatch(/SKU p9si-ex-m belongs to another size/);
  });
});

describe("limits", () => {
  it("refuses more than 5,000 rows", async () => {
    const rows = Array.from({ length: 5001 }, (_, i) => ({ row: i + 2, name: "p9si Many", mrp: "1", qty: "1" }));
    const res = await agents.owner.post(PREVIEW).send({ locationId, rows }).expect(400);
    expect(res.body.issues[0].message).toMatch(/At most 5,000 rows/);
  });

  it("refuses an oversized body", async () => {
    const res = await agents.owner.post(PREVIEW).set("Content-Type", "application/json").send(`{"rows":"${"x".repeat(9 * 1024 * 1024)}"}`);
    expect(res.status).toBe(413);
    expect(res.body.error).toBe("Request too large");
  });
});

describe("parsing helpers", () => {
  it("reads rupees, quantities and size labels", () => {
    expect(toPaise("1,299")).toBe(129_900);
    expect(toPaise("₹ 499.5")).toBe(49_950);
    expect(toPaise("Rs. 99")).toBe(9_900);
    expect(toPaise("abc")).toBeNull();
    expect(toPaise("-5")).toBeNull();
    expect(toQty("12.0")).toEqual({ qty: 12, error: null });
    expect(toQty("1.5").error).toMatch(/whole/);
    expect(toQty("").error).toMatch(/missing/);
    expect(sizeLabel("", "")).toBe("Free size");
    expect(sizeLabel(" 0-3 M ", "Red")).toBe("0-3 M / Red");
  });

  it("batches whole products together", () => {
    const rows: ImportRow[] = [];
    for (let p = 0; p < 90; p++) for (let s = 0; s < 5; s++) rows.push({ row: rows.length + 2, name: `Item ${p}`, size: String(s) });
    const batches = batchRows(rows);
    expect(batches.flat()).toHaveLength(450);
    for (const b of batches) {
      expect(b.length).toBeLessThanOrEqual(200);
      const names = new Set(b.map((r) => r.name));
      for (const n of names) expect(b.filter((r) => r.name === n)).toHaveLength(5);
    }
    expect(batches).toHaveLength(3);
  });
});
