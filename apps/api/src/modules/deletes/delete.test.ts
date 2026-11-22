import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import type { OrderStatus } from "../../generated/prisma/enums.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";
import { reauthLimiter } from "../credentials/reauth.js";
import { WALK_IN_PHONE } from "../pos/service.js";
import { anonymisedPhone } from "./customers.js";

// Integration tests against the dev database. Every row created here is prefixed del- / DEL- and removed again.
const app = createApp();
type Agent = ReturnType<typeof request.agent>;
const SLUG = "del-test-product";
const SHOP_CODE = "DEL-TEST-SHOP";
const PHONES = ["+919000000201", "+919000000202", "+919000000203"];
const STAFF = { owner: "del-owner", staff: "del-staff", store: "del-store" } as const;
const PASSWORD = "del-correct-horse-battery";
const REASON = "test cleanup";

let owner: Agent;
let staff: Agent;
let store: Agent;
let webId = 0;
let shopId = 0;
let variantId = 0;
let productId = 0;
let seq = 0;

const levelOf = async (locationId: number) =>
  (await prisma.inventoryLevel.findUnique({ where: { variantId_locationId: { variantId, locationId } } }))?.quantity ?? 0;

async function makeCustomer(phone: string) {
  return prisma.customer.create({
    data: {
      phone,
      name: "del Test Parent",
      email: "del@example.com",
      addresses: { create: { name: "del", phone, line1: "1 Test Road", city: "Kochi", state: "Kerala", pincode: "682001" } },
      notes: { create: { text: "del note" } },
      tags: { create: { tag: "del-tag" } },
    },
  });
}

/** Online order as checkout leaves it: stock taken from a location (MAIN here) with an ONLINE_ORDER movement. */
async function makeOrder(customerId: number, status: OrderStatus, qty = 1) {
  seq += 1;
  const orderNo = `DEL-${Date.now()}-${seq}`;
  const paid = status !== "PENDING_PAYMENT" && status !== "EXPIRED" && status !== "CANCELLED";
  const order = await prisma.order.create({
    data: {
      orderNo,
      customerId,
      status,
      shipName: "del Test Parent",
      shipPhone: PHONES[0],
      shipLine1: "1 Test Road",
      shipCity: "Kochi",
      shipState: "Kerala",
      shipPincode: "682001",
      subtotal: 50_000 * qty,
      total: 50_000 * qty,
      paidAt: paid ? new Date() : null,
      items: { create: { variantId, productId, productName: "del", variantLabel: "A", sku: "del-test-a", price: 50_000, mrp: 50_000, qty } },
      events: { create: { status } },
      payments: { create: { providerOrderId: `${orderNo}-p`, amount: 50_000 * qty, status: paid ? "SUCCESS" : "PENDING" } },
    },
  });
  await prisma.inventoryLevel.update({ where: { variantId_locationId: { variantId, locationId: webId } }, data: { quantity: { decrement: qty } } });
  await prisma.productVariant.update({ where: { id: variantId }, data: { stock: { decrement: qty } } });
  await prisma.stockMovement.create({ data: { variantId, locationId: webId, delta: -qty, reason: "ONLINE_ORDER", refType: "order", refId: order.id } });
  return order;
}

const del = (agent: Agent, url: string, body: Record<string, unknown> = {}) =>
  agent.delete(url).send({ reason: REASON, password: PASSWORD, ...body });

async function cleanup() {
  const customers = await prisma.customer.findMany({
    where: { OR: [{ phone: { in: PHONES } }, { phone: { startsWith: "deleted-" }, orders: { some: { orderNo: { startsWith: "DEL-" } } } }] },
    select: { id: true },
  });
  const shop = await prisma.location.findUnique({ where: { code: SHOP_CODE } });
  const posOrders = shop ? (await prisma.posSale.findMany({ where: { locationId: shop.id }, select: { orderId: true } })).map((s) => s.orderId) : [];
  const orderWhere = { OR: [{ orderNo: { startsWith: "DEL-" } }, { customerId: { in: customers.map((c) => c.id) } }, { id: { in: posOrders } }] };
  await prisma.invoice.deleteMany({ where: { order: orderWhere } });
  await prisma.order.deleteMany({ where: orderWhere });
  await prisma.customer.deleteMany({ where: { id: { in: customers.map((c) => c.id) } } });
  await prisma.stockTransferItem.deleteMany({ where: { variant: { product: { slug: { startsWith: SLUG } } } } });
  await prisma.stockTransfer.deleteMany({ where: { note: "del-test" } });
  await prisma.stockMovement.deleteMany({ where: { variant: { product: { slug: { startsWith: SLUG } } } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: SLUG } } });
  if (shop) {
    await prisma.posDayClose.deleteMany({ where: { locationId: shop.id } });
    await prisma.posDayOpen.deleteMany({ where: { locationId: shop.id } });
  }
  await prisma.location.deleteMany({ where: { code: { startsWith: SHOP_CODE } } });
  await prisma.auditLog.deleteMany({ where: { actor: { username: { in: Object.values(STAFF) } } } });
  await prisma.user.deleteMany({ where: { username: { in: Object.values(STAFF) } } });
}

async function login(username: string) {
  const agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password: PASSWORD }).expect(200);
  return agent;
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  const passwordHash = await argon2.hash(PASSWORD);
  await prisma.user.createMany({
    data: [
      { username: STAFF.owner, name: "del Owner", role: "OWNER", passwordHash },
      { username: STAFF.staff, name: "del Staff", role: "STAFF", passwordHash },
      { username: STAFF.store, name: "del Store", role: "STORE_STAFF", passwordHash },
    ],
  });
  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "del Test Romper",
      slug: SLUG,
      description: "test",
      price: 50_000,
      mrp: 50_000,
      categoryId: category.id,
      variants: { create: { sku: "del-test-a", label: "A", price: 50_000, mrp: 50_000, sortOrder: 0, stock: 50 } },
    },
    include: { variants: true },
  });
  productId = product.id;
  variantId = product.variants[0].id;
  // Online orders now take stock from a physical location; the tests use MAIN.
  webId = (await prisma.location.findUniqueOrThrow({ where: { code: "MAIN" } })).id;
  shopId = (await prisma.location.create({ data: { name: "del Test Shop", code: SHOP_CODE, billPrefix: `T${SHOP_CODE}`, type: "STORE" } })).id;
  await prisma.inventoryLevel.createMany({
    data: [
      { variantId, locationId: webId, quantity: 50 },
      { variantId, locationId: shopId, quantity: 10 },
    ],
  });
  owner = await login(STAFF.owner);
  staff = await login(STAFF.staff);
  store = await login(STAFF.store);
});

beforeEach(() => reauthLimiter.reset());

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("del- delete actions", () => {
  it("rejects STAFF and STORE_STAFF on every delete route", async () => {
    for (const agent of [staff, store]) {
      expect((await del(agent, "/api/admin/orders/DEL-x")).status).toBe(403);
      expect((await del(agent, "/api/admin/pos/sales/DEL-x")).status).toBe(403);
      expect((await del(agent, "/api/admin/ops/customers/1")).status).toBe(403);
      expect((await del(agent, `/api/admin/products/${productId}`)).status).toBe(403);
      expect((await del(agent, "/api/admin/inventory/transfers/1")).status).toBe(403);
      expect((await agent.post("/api/admin/orders/bulk-delete").send({})).status).toBe(403);
    }
    // The till itself stays open to STAFF.
    expect((await staff.get("/api/admin/pos/shops")).status).toBe(200);
  });

  it("needs a reason and the right password", async () => {
    const c = await makeCustomer(PHONES[0]);
    const order = await makeOrder(c.id, "PENDING_PAYMENT");
    expect((await owner.delete(`/api/admin/orders/${order.orderNo}`).send({ password: PASSWORD })).status).toBe(400);
    const wrong = await del(owner, `/api/admin/orders/${order.orderNo}`, { password: "nope-wrong" });
    expect(wrong.status).toBe(403);
    expect(await prisma.order.count({ where: { id: order.id } })).toBe(1);
    expect((await del(owner, "/api/admin/orders/DEL-missing")).status).toBe(404);
  });

  it("deletes an order, restocks the location it was picked from and writes an audit row without personal data", async () => {
    const c = await prisma.customer.findUniqueOrThrow({ where: { phone: PHONES[0] } });
    const order = await makeOrder(c.id, "PENDING_PAYMENT", 2);
    const before = await levelOf(webId);
    const res = await del(owner, `/api/admin/orders/${order.orderNo}`).expect(200);
    expect(res.body.restocked).toBe(true);
    expect(await levelOf(webId)).toBe(before + 2);
    expect(await prisma.order.count({ where: { id: order.id } })).toBe(0);
    expect(await prisma.stockMovement.count({ where: { reason: "ORDER_DELETED", refId: order.id } })).toBe(1);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "order.delete", targetId: order.orderNo } });
    expect(log.fields).toContain(`reason:${REASON}`);
    expect(log.fields.join(" ")).not.toContain(PHONES[0]);
  });

  it("paid orders need the order number typed and warn the payment is not refunded", async () => {
    const c = await prisma.customer.findUniqueOrThrow({ where: { phone: PHONES[0] } });
    const order = await makeOrder(c.id, "PAID");
    expect((await del(owner, `/api/admin/orders/${order.orderNo}`)).status).toBe(400);
    const preview = await owner.get(`/api/admin/orders/${order.orderNo}/delete-preview`).expect(200);
    expect(preview.body).toMatchObject({ highImpact: true, restockDefault: true, unrefundedOnline: 50_000 });
    const res = await del(owner, `/api/admin/orders/${order.orderNo}`, { confirm: order.orderNo }).expect(200);
    expect(res.body.unrefundedOnline).toBe(50_000);
    expect(res.body.warnings.join(" ")).toMatch(/not refunded automatically/);
  });

  it("deletes a POS sale and puts the stock back at its shop", async () => {
    const sale = await owner
      .post("/api/admin/pos/sales")
      .send({ locationId: shopId, lines: [{ variantId, qty: 1 }], payments: [{ method: "CASH", amount: 50_000 }] })
      .expect(201);
    const orderNo: string = sale.body.sale?.orderNo ?? sale.body.orderNo;
    const before = await levelOf(shopId);
    await del(owner, `/api/admin/pos/sales/${orderNo}`, { confirm: orderNo }).expect(200);
    expect(await levelOf(shopId)).toBe(before + 1);
    expect(await prisma.order.count({ where: { orderNo } })).toBe(0);
  });

  it("anonymises a customer with orders: orders kept, PII scrubbed", async () => {
    const c = await prisma.customer.findUniqueOrThrow({ where: { phone: PHONES[0] } });
    const order = await makeOrder(c.id, "DELIVERED");
    expect((await del(owner, `/api/admin/ops/customers/${c.id}`)).status).toBe(409);
    await del(owner, `/api/admin/ops/customers/${c.id}?mode=anonymise`, { confirm: PHONES[0] }).expect(200);
    const after = await prisma.customer.findUniqueOrThrow({ where: { id: c.id }, include: { addresses: true, notes: true, tags: true } });
    expect(after).toMatchObject({ name: "Deleted customer", phone: anonymisedPhone(c.id), email: null, tokenVersion: c.tokenVersion + 1 });
    expect(after.addresses.length + after.notes.length + after.tags.length).toBe(0);
    expect(await prisma.order.count({ where: { id: order.id } })).toBe(1);
  });

  it("cascade deletes a customer and all their orders", async () => {
    const c = await makeCustomer(PHONES[1]);
    const a = await makeOrder(c.id, "PENDING_PAYMENT");
    const b = await makeOrder(c.id, "SHIPPED");
    const res = await del(owner, `/api/admin/ops/customers/${c.id}?mode=cascade`, { confirm: PHONES[1].slice(-10) }).expect(200);
    expect(res.body.orders).toHaveLength(2);
    expect(await prisma.order.count({ where: { id: { in: [a.id, b.id] } } })).toBe(0);
    expect(await prisma.customer.count({ where: { id: c.id } })).toBe(0);
  });

  it("protects the shared walk-in customer", async () => {
    const walkIn = await prisma.customer.findUnique({ where: { phone: WALK_IN_PHONE } });
    if (!walkIn) return;
    const res = await del(owner, `/api/admin/ops/customers/${walkIn.id}?mode=anonymise`, { confirm: WALK_IN_PHONE });
    expect(res.status).toBe(409);
  });

  it("blocks deleting a product with history but archives it", async () => {
    const res = await del(owner, `/api/admin/products/${productId}`);
    expect(res.status).toBe(409);
    expect(res.body.canArchive).toBe(true);
    await owner.post(`/api/admin/products/${productId}/archive`).send({ reason: REASON, password: PASSWORD }).expect(204);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).isActive).toBe(false);
    const category = await prisma.category.findFirstOrThrow();
    const fresh = await prisma.product.create({
      data: { name: "del Fresh", slug: `${SLUG}-fresh`, description: "t", price: 1, mrp: 1, categoryId: category.id, variants: { create: { sku: "del-test-f", label: "F", price: 1, mrp: 1 } } },
    });
    await del(owner, `/api/admin/products/${fresh.id}`).expect(204);
    expect(await prisma.product.count({ where: { id: fresh.id } })).toBe(0);
  });

  it("deletes a draft or discarded purchase bill and keeps verified ones", async () => {
    const uploader = await prisma.user.findFirstOrThrow({ where: { role: "OWNER" } });
    const make = (status: "DRAFT" | "DISCARDED" | "VERIFIED", billNumber: string) =>
      prisma.purchaseBill.create({
        data: { status, billNumber: status === "DISCARDED" ? null : billNumber, files: [], uploadedById: uploader.id, items: { create: [{ line: 1, description: "del line", qty: 1 }] } },
      });
    const draft = await make("DRAFT", "del-bill-1");
    const discarded = await make("DISCARDED", "del-bill-2");
    const verified = await make("VERIFIED", "del-bill-3");
    await prisma.purchaseBill.update({ where: { id: verified.id }, data: { duplicateOfId: draft.id } });

    const preview = await owner.get(`/api/admin/purchase-bills/${draft.id}/delete-preview`).expect(200);
    expect(preview.body).toMatchObject({ blocked: null, lines: 1, pages: 0 });
    expect((await del(owner, `/api/admin/purchase-bills/${draft.id}`, { password: "wrong-password" })).status).toBeGreaterThanOrEqual(400);
    await del(owner, `/api/admin/purchase-bills/${draft.id}`).expect(204);
    await del(owner, `/api/admin/purchase-bills/${discarded.id}`).expect(204);
    expect(await prisma.purchaseBill.count({ where: { id: { in: [draft.id, discarded.id] } } })).toBe(0);
    expect(await prisma.purchaseBillItem.count({ where: { billId: { in: [draft.id, discarded.id] } } })).toBe(0);
    expect((await prisma.purchaseBill.findUniqueOrThrow({ where: { id: verified.id } })).duplicateOfId).toBeNull();

    expect((await owner.get(`/api/admin/purchase-bills/${verified.id}/delete-preview`).expect(200)).body.blocked).toMatch(/verified/);
    expect((await del(owner, `/api/admin/purchase-bills/${verified.id}`)).status).toBe(409);
    await prisma.purchaseBill.delete({ where: { id: verified.id } });
  });

  it("deletes a product whose only stock history is imported opening stock", async () => {
    const category = await prisma.category.findFirstOrThrow();
    const location = await prisma.location.findFirstOrThrow();
    const make = (suffix: string) =>
      prisma.product.create({
        data: { name: `del Imported ${suffix}`, slug: `${SLUG}-imp-${suffix}`, description: "t", price: 1, mrp: 1, categoryId: category.id, variants: { create: { sku: `del-test-imp-${suffix}`, label: "F", price: 1, mrp: 1 } } },
        include: { variants: true },
      });
    const opening = (variantId: number) =>
      prisma.stockMovement.create({ data: { variantId, locationId: location.id, delta: 5, reason: "RECEIVE", refType: "STOCK_IMPORT", refId: 1 } });

    const imported = await make("a");
    await opening(imported.variants[0].id);
    const preview = await owner.get(`/api/admin/products/${imported.id}/delete-preview`).expect(200);
    expect(preview.body.blocked).toBeNull();
    await del(owner, `/api/admin/products/${imported.id}`).expect(204);
    expect(await prisma.product.count({ where: { id: imported.id } })).toBe(0);

    // A sale (or any other stock change) after the import still keeps it.
    const sold = await make("b");
    await opening(sold.variants[0].id);
    await prisma.stockMovement.create({ data: { variantId: sold.variants[0].id, locationId: location.id, delta: -1, reason: "POS_SALE", refType: "order", refId: 1 } });
    expect((await del(owner, `/api/admin/products/${sold.id}`)).status).toBe(409);
    expect(await prisma.stockMovement.count({ where: { variantId: sold.variants[0].id } })).toBe(2);
    await prisma.stockMovement.deleteMany({ where: { variantId: sold.variants[0].id } });
    await prisma.product.delete({ where: { id: sold.id } });
  });

  it("bulk deletes orders with per-item results", async () => {
    const c = await makeCustomer(PHONES[2]);
    const a = await makeOrder(c.id, "PAID");
    const body = { reason: REASON, password: PASSWORD, orderNos: [a.orderNo, "DEL-missing"] };
    expect((await owner.post("/api/admin/orders/bulk-delete").send(body)).status).toBe(400);
    const res = await owner.post("/api/admin/orders/bulk-delete").send({ ...body, confirm: "DELETE" }).expect(200);
    expect(res.body).toMatchObject({ deleted: 1, failed: 1 });
    expect(res.body.results.find((r: { key: string }) => r.key === "DEL-missing").status).toBe(404);
  });

  it("refuses to delete a sent transfer", async () => {
    const ownerUser = await prisma.user.findUniqueOrThrow({ where: { username: STAFF.owner } });
    const t = await prisma.stockTransfer.create({
      data: { number: `TR-DEL-${Date.now()}`, fromLocationId: webId, toLocationId: shopId, status: "SENT", note: "del-test", createdById: ownerUser.id, items: { create: { variantId, qty: 1 } } },
    });
    const res = await del(owner, `/api/admin/inventory/transfers/${t.id}`);
    expect(res.status).toBe(409);
    await prisma.stockTransfer.update({ where: { id: t.id }, data: { status: "DRAFT" } });
    await del(owner, `/api/admin/inventory/transfers/${t.id}`).expect(204);
  });
});
