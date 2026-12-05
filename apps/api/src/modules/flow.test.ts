import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { cleanupTestCustomers, loginCustomer, testPhone } from "../test/helpers.js";
import { otpIpLimiter, otpPhoneLimiter, verifyIpLimiter } from "./auth/routes.js";
import { checkoutLimiter } from "./orders/routes.js";
import { releaseOrder } from "./orders/service.js";
import { cashfreeApi } from "./payments/cashfree.js";

/**
 * One product's whole life through the real HTTP API: created in the store system, stocked by a hand-typed
 * purchase bill, sent to and published on the website, moved to a shop, sold at the POS and ordered online.
 */
const app = createApp();
const PREFIX = "flow-";
const PHONE_GROUP = 5;
const password = "correct-horse-battery-staple";
const ownerName = `${PREFIX}owner@boonbaby.test`;
const supplierName = `${PREFIX}Dealer Kids Wear`;
const owner = request.agent(app);
let mainId = 0;
let shopId = 0;
let categoryId = 0;
let webCategoryId = 0;

async function cleanup() {
  await cleanupTestCustomers(PHONE_GROUP);
  const variantFilter = { product: { slug: { startsWith: PREFIX } } };
  const shop = await prisma.location.findUnique({ where: { code: "FLOW-A" }, select: { id: true } });
  if (shop) {
    const sales = await prisma.posSale.findMany({ where: { locationId: shop.id }, select: { orderId: true } });
    await prisma.posSale.deleteMany({ where: { locationId: shop.id } });
    await prisma.order.deleteMany({ where: { id: { in: sales.map((s) => s.orderId) } } });
  }
  await prisma.purchaseBill.deleteMany({ where: { supplier: { name: supplierName } } });
  await prisma.supplier.deleteMany({ where: { name: supplierName } });
  await prisma.stockTransfer.deleteMany({ where: { items: { some: { variant: variantFilter } } } });
  await prisma.stockMovement.deleteMany({ where: { variant: variantFilter } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: PREFIX } } });
  await prisma.inventoryLevel.deleteMany({ where: { location: { code: "FLOW-A" } } });
  await prisma.location.deleteMany({ where: { code: "FLOW-A" } });
  const ids = (await prisma.user.findMany({ where: { username: ownerName }, select: { id: true } })).map((u) => u.id);
  await prisma.purchaseBill.deleteMany({ where: { uploadedById: { in: ids } } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.activityLog.deleteMany({ where: { actorType: "STAFF", actorId: { in: ids } } });
  await prisma.user.deleteMany({ where: { username: ownerName } });
}

const levelAt = async (variantId: number, locationId: number) =>
  (await prisma.inventoryLevel.findUnique({ where: { variantId_locationId: { variantId, locationId } } }))?.quantity ?? 0;
const websiteQty = async (variantId: number) => (await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock;

beforeAll(async () => {
  for (const l of [otpIpLimiter, otpPhoneLimiter, verifyIpLimiter]) l.reset();
  await cleanup();
  await prisma.user.create({ data: { username: ownerName, name: "Flow Owner", role: "OWNER", passwordHash: await argon2.hash(password) } });
  await owner.post("/api/admin/auth/login").send({ username: ownerName, password }).expect(200);
  categoryId = (await prisma.category.findFirstOrThrow({ where: { parentId: null }, select: { id: true } })).id;
  webCategoryId = (await prisma.webCategory.findFirstOrThrow({ where: { parentId: null }, select: { id: true } })).id;
  mainId = (await prisma.location.findUniqueOrThrow({ where: { code: "MAIN" } })).id;
  shopId = (await prisma.location.create({ data: { name: "Flow Shop A", code: "FLOW-A", billPrefix: "TFLOW-A", type: "STORE" } })).id;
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

describe("full product flow: store → bill → website → shop → POS → online order", () => {
  let productId = 0;
  let slug = "";
  let variantId = 0;
  let barcode = "";

  it("creates the product in the store system with an automatic in-store EAN-13 barcode", async () => {
    const res = await owner
      .post("/api/admin/store-products")
      .send({ name: `${PREFIX}Cotton Romper`, categoryId, variants: [{ sku: "FLOW-ROMPER-S", label: "0-3M", mrp: 59_900, price: 44_900 }] })
      .expect(201);
    productId = res.body.product.id;
    slug = res.body.product.slug;
    const variant = await prisma.productVariant.findFirstOrThrow({ where: { productId } });
    variantId = variant.id;
    barcode = variant.barcode ?? "";
    expect(barcode).toMatch(/^20\d{11}$/);
    const digits = barcode.split("").map(Number);
    const sum = digits.slice(0, 12).reduce((s, d, i) => s + d * (i % 2 ? 3 : 1), 0);
    expect((10 - (sum % 10)) % 10).toBe(digits[12]);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).websiteStatus).toBe("NOT_LISTED");
    expect((await request(app).get(`/api/products/${slug}`)).status).toBe(404);
  });

  it("stocks MAIN from Add product with a hand-typed purchase bill linked, exactly once", async () => {
    const created = await owner.post("/api/admin/purchase-bills/manual").expect(201);
    const id = created.body.bill.id;
    await owner
      .put(`/api/admin/purchase-bills/${id}`)
      .send({ newSupplier: { name: supplierName, phone: "9847000000" }, billNumber: "FLOW-001", billDate: "2026-11-16", total: 600_000 })
      .expect(200);
    await owner
      .post("/api/admin/store-products/receive")
      .send({ locationId: mainId, billId: id, productId, sizes: [{ variantId, qty: 20, unitCost: 30_000 }] })
      .expect(201);
    expect(await levelAt(variantId, mainId)).toBe(20);
    expect(await prisma.stockMovement.count({ where: { refType: "PURCHASE_BILL", refId: id } })).toBe(1);
    // Not on the website yet, but the pooled number is ready: 20 − 2 kept back for shops.
    expect(await websiteQty(variantId)).toBe(18);
  });

  it("goes live through the From store inbox and shows the pooled quantity", async () => {
    const sent = await owner.post("/api/admin/store-products/send-to-website").send({ productIds: [productId] }).expect(201);
    expect(sent.body.submitted).toHaveLength(1);
    const inbox = await owner.get("/api/admin/products/from-store").expect(200);
    const submission = inbox.body.submissions.find((s: { product: { id: number } }) => s.product.id === productId);
    expect(submission).toBeDefined();
    await owner.post(`/api/admin/products/from-store/${submission.id}/accept`).send({ publish: true, websiteCategoryId: webCategoryId }).expect(200);
    const page = await request(app).get(`/api/products/${slug}`).expect(200);
    // Customers see availability only; the exact pooled number stays internal.
    expect(JSON.stringify(page.body)).toContain('"inStock":true');
    expect(JSON.stringify(page.body)).not.toContain('"stock":');
    expect(await websiteQty(variantId)).toBe(18);
  });

  it("moves stock to a shop without changing the website quantity", async () => {
    const t = await owner
      .post("/api/admin/inventory/transfers")
      .send({ fromLocationId: mainId, toLocationId: shopId, items: [{ variantId, qty: 5 }] })
      .expect(201);
    await owner.post(`/api/admin/inventory/transfers/${t.body.id}/send`).expect(200);
    await owner.post(`/api/admin/inventory/transfers/${t.body.id}/receive`).expect(200);
    expect([await levelAt(variantId, mainId), await levelAt(variantId, shopId)]).toEqual([15, 5]);
    expect(await websiteQty(variantId)).toBe(18);
  });

  it("scans the barcode at the shop POS and sells 2, which lowers the website quantity", async () => {
    const found = await owner.get("/api/admin/pos/products").query({ locationId: shopId, q: barcode }).expect(200);
    expect(JSON.stringify(found.body)).toContain(`"variantId":${variantId}`);
    await owner
      .post("/api/admin/pos/sales")
      .send({
        locationId: shopId,
        lines: [{ variantId, qty: 2, unitPrice: 44_900 }],
        payments: [{ method: "CASH", amount: 89_800 }],
        customer: { phone: testPhone(PHONE_GROUP, 1).slice(3), name: "Flow Parent" },
      })
      .expect(201);
    expect(await levelAt(variantId, shopId)).toBe(3);
    expect(await websiteQty(variantId)).toBe(16);

    // The till's customer card: full phone, shop visits, online orders, total purchase and last visit.
    const card = (await owner.get("/api/admin/pos/customers").query({ phone: testPhone(PHONE_GROUP, 1).slice(3) }).expect(200)).body.customer;
    expect(card).toMatchObject({ phone: testPhone(PHONE_GROUP, 1), shopVisits: 1, onlineOrders: 0, totalSpend: 89_800 });
    expect(card.lastVisit.shop).toBe("Flow Shop A");
  });

  it("takes an online order from MAIN first and returns it to MAIN when cancelled", async () => {
    checkoutLimiter.reset();
    const customer = await loginCustomer(app, testPhone(PHONE_GROUP, 1));
    const address = await customer
      .post("/api/addresses")
      .send({ name: "Flow Parent", phone: "9876543210", line1: "1 MG Road", city: "Kochi", state: "Kerala", pincode: "682001" })
      .expect(201);
    await customer.put(`/api/cart/items/${variantId}`).send({ qty: 3 }).expect(200);
    const res = await customer.post("/api/checkout").send({ addressId: address.body.address.id }).expect(201);
    expect([await levelAt(variantId, mainId), await levelAt(variantId, shopId)]).toEqual([12, 3]);
    expect(await websiteQty(variantId)).toBe(13);
    const order = await prisma.order.findUniqueOrThrow({ where: { orderNo: res.body.orderNo }, include: { items: true } });
    expect(order.items[0].pickFrom).toEqual([{ locationId: mainId, name: "Main Store Room", qty: 3 }]);

    await releaseOrder(order.id, "CANCELLED");
    expect([await levelAt(variantId, mainId), await levelAt(variantId, shopId)]).toEqual([15, 3]);
    expect(await websiteQty(variantId)).toBe(16);
  });
});
