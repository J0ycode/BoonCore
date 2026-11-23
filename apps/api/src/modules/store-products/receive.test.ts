import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";

// Integration tests against the dev database. Rows are prefixed p9rc- / P9RC- and are removed again.
const app = createApp();
const password = "p9rc-correct-horse-battery";
const users = { owner: "p9rc-owner", storeStaff: "p9rc-store", staff: "p9rc-staff" } as const;
type Agent = ReturnType<typeof request.agent>;
const agents = {} as Record<keyof typeof users, Agent>;
let mainId = 0;
let shopId = 0;
let webId = 0;
let categoryId = 0;
let ownerId = 0;
const v = { small: 0, large: 0 };
let productId = 0;

const levelOf = async (variantId: number, locationId: number) =>
  (await prisma.inventoryLevel.findUnique({ where: { variantId_locationId: { variantId, locationId } } }))?.quantity ?? 0;
const receive = (who: keyof typeof users, body: object) => agents[who].post("/api/admin/store-products/receive").send(body);
const undo = (who: keyof typeof users, movementId: number) => agents[who].post(`/api/admin/store-products/receive/${movementId}/undo`);

async function cleanup() {
  const products = { product: { slug: { startsWith: "p9rc" } } };
  await prisma.stockMovement.deleteMany({ where: { variant: products } });
  await prisma.inventoryLevel.deleteMany({ where: { variant: products } });
  await prisma.purchaseBill.deleteMany({ where: { uploadedBy: { username: { startsWith: "p9rc-" } } } });
  await prisma.supplier.deleteMany({ where: { name: { startsWith: "p9rc" } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: "p9rc" } } });
  await prisma.category.deleteMany({ where: { slug: { startsWith: "p9rc" } } });
  await prisma.location.deleteMany({ where: { code: "P9RC-SHOP" } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "p9rc-" } } });
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  const passwordHash = await argon2.hash(password);
  const roles = { owner: "OWNER", storeStaff: "STORE_STAFF", staff: "STAFF" } as const;
  for (const key of Object.keys(users) as (keyof typeof users)[]) {
    const user = await prisma.user.create({ data: { username: users[key], name: `p9rc ${key}`, role: roles[key], passwordHash } });
    if (key === "owner") ownerId = user.id;
    agents[key] = request.agent(app);
    await agents[key].post("/api/admin/auth/login").send({ username: users[key], password }).expect(200);
  }
  categoryId = (await prisma.category.findFirstOrThrow({ where: { parentId: null } })).id;
  mainId = (await prisma.location.findUniqueOrThrow({ where: { code: "MAIN" } })).id;
  webId = (await prisma.location.findUniqueOrThrow({ where: { code: "WEB" } })).id;
  shopId = (await prisma.location.create({ data: { name: "p9rc Shop", code: "P9RC-SHOP", type: "STORE" } })).id;
  const product = await prisma.product.create({
    data: {
      name: "p9rc Muslin Swaddle",
      slug: "p9rc-muslin-swaddle",
      description: "test",
      price: 50_000,
      mrp: 59_900,
      categoryId,
      variants: {
        create: [
          { sku: "p9rc-small", label: "Small", price: 50_000, mrp: 59_900, costPrice: 20_000, sortOrder: 0 },
          { sku: "p9rc-large", label: "Large", price: 60_000, mrp: 69_900, costPrice: 25_000, sortOrder: 1 },
        ],
      },
    },
    include: { variants: { orderBy: { sortOrder: "asc" } } },
  });
  productId = product.id;
  [v.small, v.large] = product.variants.map((x) => x.id);
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("add product: access", () => {
  it("refuses shop STAFF, and lets only the owner link a purchase bill", async () => {
    const body = { locationId: mainId, productId, sizes: [{ variantId: v.small, qty: 1 }] };
    expect((await receive("staff", body)).status).toBe(403);
    expect((await undo("staff", 1)).status).toBe(403);
    const linked = await receive("storeStaff", { ...body, billId: 1 });
    expect(linked.status).toBe(403);
    expect(linked.body.error).toMatch(/owner can link/);
  });

  it("refuses the website location", async () => {
    const res = await receive("owner", { locationId: webId, productId, sizes: [{ variantId: v.small, qty: 1 }] });
    expect(res.status).toBe(400);
  });
});

describe("add product: without a bill", () => {
  it("creates a product straight into a shop, with automatic barcodes and the unit cost as purchase price", async () => {
    const res = await receive("owner", {
      locationId: shopId,
      product: {
        name: "p9rc Hooded Towel",
        categoryId,
        variants: [
          { sku: "p9rc-towel-s", label: "S", mrp: 49_900, price: 44_900 },
          { sku: "p9rc-towel-m", label: "M", mrp: 54_900, price: 49_900 },
        ],
      },
      newSizes: [
        { sku: "p9rc-towel-s", qty: 6, unitCost: 18_000 },
        { sku: "p9rc-towel-m", qty: 2 },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.result).toMatchObject({ created: true, units: 8, billId: null, location: { id: shopId } });
    const product = await prisma.product.findUniqueOrThrow({ where: { id: res.body.result.productId }, include: { variants: { orderBy: { sku: "asc" } } } });
    expect(product.variants.every((x) => x.barcode)).toBe(true);
    expect(product.variants.map((x) => x.costPrice)).toEqual([null, 18_000]);
    const [m, s] = product.variants.map((x) => x.id);
    expect([await levelOf(s, shopId), await levelOf(m, shopId), await levelOf(s, mainId)]).toEqual([6, 2, 0]);
    const moves = await prisma.stockMovement.findMany({ where: { id: { in: res.body.result.entries.map((e: { movementId: number }) => e.movementId) } } });
    expect(moves.every((x) => x.reason === "RECEIVE" && x.refType === "STOCK_RECEIPT" && x.locationId === shopId)).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: "stock.received", targetId: String(product.id) } })).toBe(1);

    const first = res.body.result.entries[0].movementId;
    await undo("owner", first).expect(200);
    expect(await levelOf(s, shopId)).toBe(0);
    expect((await undo("owner", first)).status).toBe(409);
    expect(await prisma.product.count({ where: { id: product.id } })).toBe(1);
  });

  it("lets store staff restock and update prices, but ignores their costs", async () => {
    const before = await levelOf(v.small, mainId);
    const res = await receive("storeStaff", {
      locationId: mainId,
      productId,
      sizes: [
        { variantId: v.small, qty: 3, unitCost: 1, mrp: 64_900, sellingPrice: 55_000, updateMrp: true, updatePrice: true },
        { newSize: { sku: "p9rc-xl", label: "XL", mrp: 79_900, price: 70_000, costPrice: 1 }, qty: 2 },
      ],
    });
    expect(res.status).toBe(201);
    expect(await levelOf(v.small, mainId)).toBe(before + 3);
    const small = await prisma.productVariant.findUniqueOrThrow({ where: { id: v.small } });
    expect(small).toMatchObject({ mrp: 64_900, price: 55_000, costPrice: 20_000 });
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { sku: "p9rc-xl" } })).costPrice).toBeNull();
    expect((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).price).toBe(55_000);
    await undo("storeStaff", res.body.result.entries[0].movementId).expect(200);
    expect(await levelOf(v.small, mainId)).toBe(before);
  });

  it("refuses to undo once the pieces were sold or moved, and refuses other movements", async () => {
    const res = await receive("owner", { locationId: mainId, productId, sizes: [{ variantId: v.large, qty: 2 }] });
    await prisma.inventoryLevel.update({ where: { variantId_locationId: { variantId: v.large, locationId: mainId } }, data: { quantity: { decrement: 1 } } });
    const refused = await undo("owner", res.body.result.entries[0].movementId);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/already sold or moved/);
    const other = await prisma.stockMovement.create({ data: { variantId: v.large, locationId: mainId, delta: 1, reason: "ADJUST", refType: "adjustment" } });
    expect((await undo("owner", other.id)).status).toBe(404);
  });
});

describe("add product: with a bill linked", () => {
  it("records each entry on the bill with its own location, learns the dealer, and undo removes the line", async () => {
    const bill = (await agents.owner.post("/api/admin/purchase-bills/manual").expect(201)).body.bill.id;
    await agents.owner.put(`/api/admin/purchase-bills/${bill}`).send({ newSupplier: { name: "p9rc Dealer" }, billNumber: "P9RC-1", billDate: "2026-11-19" }).expect(200);
    const [main, shop] = [await levelOf(v.large, mainId), await levelOf(v.small, shopId)];
    const a = await receive("owner", { locationId: mainId, billId: bill, productId, sizes: [{ variantId: v.large, qty: 4, unitCost: 26_000 }] });
    const b = await receive("owner", { locationId: shopId, billId: bill, productId, sizes: [{ variantId: v.small, qty: 5, unitCost: 21_000 }] });
    expect([a.status, b.status]).toEqual([201, 201]);
    expect([await levelOf(v.large, mainId), await levelOf(v.small, shopId)]).toEqual([main + 4, shop + 5]);

    const items = await prisma.purchaseBillItem.findMany({ where: { billId: bill }, orderBy: { line: "asc" } });
    expect(items.map((i) => [i.line, i.variantId, i.qty, i.unitCost, i.locationId, i.received])).toEqual([
      [1, v.large, 4, 26_000, mainId, true],
      [2, v.small, 5, 21_000, shopId, true],
    ]);
    expect(items[0].movementId).toBe(a.body.result.entries[0].movementId);
    const moves = await prisma.stockMovement.findMany({ where: { refType: "PURCHASE_BILL", refId: bill } });
    expect(moves.map((m) => m.note)).toEqual(["Purchase bill P9RC-1 from p9rc Dealer", "Purchase bill P9RC-1 from p9rc Dealer"]);
    const product = await prisma.product.findUniqueOrThrow({ where: { id: productId }, include: { supplier: true } });
    expect(product.supplier?.name).toBe("p9rc Dealer");
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: v.large } })).costPrice).toBe(26_000);
    const supplier = await prisma.supplier.findFirstOrThrow({ where: { name: "p9rc Dealer" }, include: { itemMaps: true } });
    expect(supplier.itemMaps.map((m) => m.variantId).sort()).toEqual([v.large, v.small].sort());

    const labels = await agents.owner.get(`/api/admin/labels/purchase-bills/${bill}`).expect(200);
    expect(labels.body.items.map((i: { variantId: number; quantity: number }) => [i.variantId, i.quantity])).toEqual([[v.large, 4], [v.small, 5]]);
    expect((await agents.owner.post(`/api/admin/purchase-bills/${bill}/discard`).send({ reason: "mistake" })).status).toBe(409);

    // Undo works whatever the bill's status, and takes the pieces out of the location they went into.
    await prisma.purchaseBill.update({ where: { id: bill }, data: { status: "VERIFIED" } });
    // Bill-linked entries follow the bill's owner-only rule; shop STAFF can't undo at all.
    expect((await undo("storeStaff", b.body.result.entries[0].movementId)).status).toBe(403);
    expect((await undo("staff", b.body.result.entries[0].movementId)).status).toBe(403);
    await undo("owner", b.body.result.entries[0].movementId).expect(200);
    expect(await levelOf(v.small, shopId)).toBe(shop);
    expect(await prisma.purchaseBillItem.findMany({ where: { billId: bill }, select: { line: true } })).toEqual([{ line: 1 }]);
    expect((await prisma.supplierItemMap.findMany({ where: { supplierId: supplier.id } })).map((m) => m.variantId)).toEqual([v.large]);
    expect(await prisma.auditLog.count({ where: { action: "stock.receipt_undone", targetId: String(productId) } })).toBeGreaterThanOrEqual(1);
  });

  it("refuses a discarded bill", async () => {
    const bill = (await agents.owner.post("/api/admin/purchase-bills/manual").expect(201)).body.bill.id;
    await agents.owner.post(`/api/admin/purchase-bills/${bill}/discard`).send({ reason: "test bill" }).expect(200);
    const res = await receive("owner", { locationId: mainId, billId: bill, productId, sizes: [{ variantId: v.small, qty: 1 }] });
    expect(res.status).toBe(409);
    expect(await prisma.purchaseBill.findUniqueOrThrow({ where: { id: bill }, select: { uploadedById: true } })).toEqual({ uploadedById: ownerId });
  });
});

describe("POST /api/admin/store-products/categories", () => {
  it("adds a top-level category from a name and refuses a duplicate in any case", async () => {
    const res = await agents.storeStaff.post("/api/admin/store-products/categories").send({ name: " p9rc Cat New " }).expect(201);
    expect(res.body.category).toMatchObject({ name: "p9rc Cat New", slug: "p9rc-cat-new" });
    expect((await prisma.category.findUniqueOrThrow({ where: { id: res.body.category.id } })).parentId).toBeNull();
    await agents.owner.post("/api/admin/store-products/categories").send({ name: "P9RC CAT NEW" }).expect(409);
    await agents.owner.post("/api/admin/store-products/categories").send({ name: "x" }).expect(400);
  });
});
