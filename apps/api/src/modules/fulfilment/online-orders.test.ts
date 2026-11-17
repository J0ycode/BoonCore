import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { setMailer, type MailMessage } from "../../lib/mailer.js";
import { prisma } from "../../lib/prisma.js";
import { applyStockChange, MAIN_LOCATION_CODE } from "../../lib/stock.js";
import { loginCustomer } from "../../test/helpers.js";
import { loginIpLimiter } from "../admin/routes.js";
import { otpIpLimiter, otpPhoneLimiter, verifyIpLimiter } from "../auth/routes.js";
import { backInStockContactLimiter, backInStockIpLimiter } from "../back-in-stock/routes.js";
import { dispatchBackInStock } from "../back-in-stock/service.js";
import { resetBestSellers } from "../catalog/service.js";
import { checkoutLimiter } from "../orders/routes.js";
import { markOrderPaid } from "../orders/service.js";
import { cashfreeApi } from "../payments/cashfree.js";

// Integration tests against the dev database: refunds, pack & ship, pay now, product badges and back-in-stock.
// Rows use the "ooq-" prefix (orders OOQ-...) and phones +916111100nnn, and are removed afterwards.
const app = createApp();
const P = "ooq-";
/** Customer order routes accept BB-YYYY-NNNNNN only; 1999 is never a real order year. */
const ORDER = "BB-1999-";
const PHONE_PREFIX = "+916111100";
const phone = (n: number) => `${PHONE_PREFIX}${String(n).padStart(3, "0")}`;
const password = "ooq-correct-horse-battery";
type Agent = ReturnType<typeof request.agent>;
type Role = "OWNER" | "STORE_STAFF" | "STAFF";

const getOrder = vi.spyOn(cashfreeApi, "getOrder");
const staff = {} as Record<Role, Agent>;
const customers: { id: number; agent: Awaited<ReturnType<typeof loginCustomer>> }[] = [];
let productId = 0;
let variantId = 0;
let soldOutId = 0;
let mainId = 0;
let seq = 0;

async function cleanup() {
  const orders = await prisma.order.findMany({ where: { orderNo: { startsWith: ORDER } }, select: { id: true } });
  const ids = orders.map((o) => o.id);
  await prisma.securityAlert.deleteMany({ where: { kind: "refund-task", summary: { contains: ORDER } } });
  await prisma.auditLog.deleteMany({ where: { actor: { username: { startsWith: P } } } });
  await prisma.refundTask.deleteMany({ where: { orderId: { in: ids } } });
  await prisma.stockMovement.deleteMany({ where: { variant: { sku: { startsWith: P } } } });
  await prisma.order.deleteMany({ where: { id: { in: ids } } });
  await prisma.otpRequest.deleteMany({ where: { phone: { startsWith: PHONE_PREFIX } } });
  await prisma.order.deleteMany({ where: { customer: { phone: { startsWith: PHONE_PREFIX } } } });
  await prisma.customer.deleteMany({ where: { phone: { startsWith: PHONE_PREFIX } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: P } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: P } } });
}

async function makeOrder(opts: { status?: "PAID" | "PENDING_PAYMENT" | "EXPIRED"; customer?: number; total?: number; channel?: "ONLINE" | "POS" } = {}) {
  const status = opts.status ?? "PAID";
  const total = opts.total ?? 80_000;
  const orderNo = `${ORDER}${String(Date.now()).slice(-7)}${String(++seq).padStart(3, "0")}`;
  await prisma.order.create({
    data: {
      orderNo,
      customerId: customers[opts.customer ?? 0].id,
      channel: opts.channel ?? "ONLINE",
      status,
      paidAt: status === "PAID" ? new Date() : null,
      reservedUntil: status === "PENDING_PAYMENT" ? new Date(Date.now() + 10 * 60_000) : null,
      shipName: "Asha Menon",
      shipPhone: phone(1),
      shipLine1: "12 MG Road",
      shipCity: "Kochi",
      shipState: "Kerala",
      shipPincode: "682001",
      subtotal: total,
      total,
      giftWrap: true,
      giftNote: "Happy first birthday",
      items: {
        create: {
          variantId,
          productId,
          productName: "OOQ Romper",
          variantLabel: "0-3M",
          sku: `${P}a`,
          price: total,
          mrp: total,
          qty: 1,
          pickFrom: [{ locationId: mainId, name: "Main store room", qty: 1 }],
        },
      },
      payments: {
        create: { providerOrderId: orderNo, amount: total, status: status === "PAID" ? "SUCCESS" : "PENDING", providerPaymentId: status === "PAID" ? "cf-1" : null },
      },
      events: { create: { status } },
    },
  });
  return orderNo;
}

const badges = async (who: Role, app_: string) => (await staff[who].get(`/api/admin/badges?app=${app_}`).expect(200)).body.badges;

beforeAll(async () => {
  process.env.CASHFREE_APP_ID = "test-app-id";
  process.env.CASHFREE_SECRET_KEY = "test-cashfree-secret";
  process.env.CASHFREE_ENV = "sandbox";
  for (const l of [otpIpLimiter, otpPhoneLimiter, verifyIpLimiter, loginIpLimiter, checkoutLimiter]) l.reset();
  await cleanup();
  mainId = (await prisma.location.findUniqueOrThrow({ where: { code: MAIN_LOCATION_CODE } })).id;
  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "OOQ Romper",
      slug: `${P}romper`,
      description: "",
      websiteStatus: "LIVE",
      websiteReserve: 0,
      price: 80_000,
      mrp: 100_000,
      categoryId: category.id,
      variants: {
        create: [
          { sku: `${P}a`, label: "0-3M", price: 80_000, mrp: 100_000, stock: 2, barcode: `${P}8901`, sortOrder: 0 },
          { sku: `${P}b`, label: "3-6M", price: 80_000, mrp: 100_000, stock: 0, sortOrder: 1 },
        ],
      },
    },
    include: { variants: { orderBy: { sortOrder: "asc" } } },
  });
  productId = product.id;
  [variantId, soldOutId] = product.variants.map((v) => v.id);
  await prisma.inventoryLevel.create({ data: { variantId, locationId: mainId, quantity: 2 } });
  for (const role of ["OWNER", "STORE_STAFF", "STAFF"] as const) {
    const username = `${P}${role.toLowerCase()}`;
    await prisma.user.create({ data: { username, name: `OOQ ${role}`, role, passwordHash: await argon2.hash(password) } });
    staff[role] = request.agent(app);
    await staff[role].post("/api/admin/auth/login").send({ username, password }).expect(200);
  }
  for (const n of [1, 2]) {
    const agent = await loginCustomer(app, phone(n), n === 1 ? "Asha Menon" : "Other Parent");
    const { id } = await prisma.customer.findUniqueOrThrow({ where: { phone: phone(n) }, select: { id: true } });
    customers.push({ id, agent });
  }
});

afterAll(async () => {
  setMailer(null);
  getOrder.mockRestore();
  await cleanup();
  await prisma.$disconnect();
});

describe("role checks", () => {
  it("keeps shop STAFF out of packing and refunds", async () => {
    const orderNo = await makeOrder();
    expect((await staff.STAFF.get("/api/admin/fulfilment")).status).toBe(403);
    expect((await staff.STAFF.post(`/api/admin/fulfilment/${orderNo}/packed`)).status).toBe(403);
    expect((await staff.STAFF.get("/api/admin/refunds")).status).toBe(403);
    expect((await staff.STAFF.get("/api/admin/back-in-stock")).status).toBe(403);
  });

  it("lets STORE_STAFF pack but not see or settle refunds", async () => {
    expect((await staff.STORE_STAFF.get("/api/admin/fulfilment")).status).toBe(200);
    expect((await staff.STORE_STAFF.get("/api/admin/refunds")).status).toBe(403);
    expect((await staff.STORE_STAFF.post("/api/admin/refunds/1/done").send({ method: "UPI" })).status).toBe(403);
    expect((await staff.STORE_STAFF.post("/api/admin/refunds").send({ orderNo: "x", amount: 1, reason: "x" })).status).toBe(403);
  });
});

describe("pack and ship", () => {
  it("shows a pick list, packs, then ships with courier and tracking", async () => {
    const orderNo = await makeOrder();
    const list = await staff.STORE_STAFF.get("/api/admin/fulfilment").expect(200);
    expect(list.body.items.map((o: { orderNo: string }) => o.orderNo)).toContain(orderNo);
    expect((await badges("STORE_STAFF", "store")).toPack).toBeGreaterThanOrEqual(1);
    expect((await badges("STAFF", "store")).toPack).toBeUndefined();

    const pick = await staff.STORE_STAFF.get(`/api/admin/fulfilment/${orderNo}`).expect(200);
    expect(pick.body.order).toMatchObject({ status: "PAID", giftWrap: true, giftNote: "Happy first birthday" });
    expect(pick.body.order.items[0]).toMatchObject({ sku: `${P}a`, barcode: `${P}8901`, qty: 1, locations: [{ name: "Main store room", qty: 1 }] });

    // Not packed yet: shipping skips a step.
    expect((await staff.STORE_STAFF.post(`/api/admin/fulfilment/${orderNo}/shipped`).send({ courier: "DTDC", trackingNo: "D1" })).status).toBe(409);
    await staff.STORE_STAFF.post(`/api/admin/fulfilment/${orderNo}/packed`).expect(200);
    expect((await staff.STORE_STAFF.post(`/api/admin/fulfilment/${orderNo}/packed`)).status).toBe(409);
    expect((await staff.STORE_STAFF.post(`/api/admin/fulfilment/${orderNo}/shipped`).send({ courier: "DTDC" })).status).toBe(400);
    const shipped = await staff.STORE_STAFF.post(`/api/admin/fulfilment/${orderNo}/shipped`)
      .send({ courier: "DTDC", trackingNo: "D123456", trackingUrl: "https://track.example.com/D123456" })
      .expect(200);
    expect(shipped.body.order).toMatchObject({ status: "SHIPPED", shipment: { courier: "DTDC", trackingNo: "D123456" } });

    const actions = await prisma.auditLog.findMany({ where: { targetId: orderNo }, select: { action: true } });
    expect(actions.map((a) => a.action).sort()).toEqual(["order.packed", "order.shipped"]);

    const slip = await staff.STORE_STAFF.get(`/api/admin/fulfilment/${orderNo}/packing-slip.pdf`).expect(200);
    expect(slip.headers["content-type"]).toContain("application/pdf");
  });

  it("never moves a POS bill from the pack screen", async () => {
    const orderNo = await makeOrder({ channel: "POS" });
    expect((await staff.STORE_STAFF.post(`/api/admin/fulfilment/${orderNo}/packed`)).status).toBe(404);
  });
});

describe("refund tasks", () => {
  it("creates a task when a paid order is cancelled, and the owner marks it done", async () => {
    const orderNo = await makeOrder({ total: 123_400 });
    await staff.OWNER.post(`/api/admin/orders/${orderNo}/status`).send({ status: "CANCELLED", reason: "Customer asked" }).expect(200);
    const todo = await staff.OWNER.get("/api/admin/refunds?status=TODO").expect(200);
    const task = todo.body.items.find((t: { orderNo: string }) => t.orderNo === orderNo);
    expect(task).toMatchObject({ amount: 123_400, status: "TODO", source: "ORDER_CANCELLED", cashfreePaymentIds: ["cf-1"] });
    expect(task.reason).toContain("Customer asked");
    expect((await badges("OWNER", "admin")).refunds).toBeGreaterThanOrEqual(1);
    expect((await badges("OWNER", "ops")).refunds).toBeGreaterThanOrEqual(1);

    await vi.waitFor(async () => {
      expect(await prisma.securityAlert.count({ where: { kind: "refund-task", summary: { contains: orderNo } } })).toBe(1);
    });
    const alert = await prisma.securityAlert.findFirstOrThrow({ where: { kind: "refund-task", summary: { contains: orderNo } } });
    expect(alert.category).toBe("APPROVAL");

    expect((await staff.OWNER.post(`/api/admin/refunds/${task.id}/done`).send({ method: "PAYPAL" })).status).toBe(400);
    const done = await staff.OWNER.post(`/api/admin/refunds/${task.id}/done`).send({ method: "CASHFREE", reference: "rf_991", note: "From dashboard" }).expect(200);
    expect(done.body.task).toMatchObject({ status: "DONE", method: "CASHFREE", reference: "rf_991" });
    const row = await prisma.refundTask.findUniqueOrThrow({ where: { id: task.id }, include: { doneBy: true } });
    expect(row.doneBy?.username).toBe(`${P}owner`);
    expect(row.doneAt).not.toBeNull();
    expect((await staff.OWNER.post(`/api/admin/refunds/${task.id}/done`).send({ method: "UPI" })).status).toBe(409);
    const doneList = await staff.OWNER.get("/api/admin/refunds?status=DONE").expect(200);
    expect(doneList.body.items.some((t: { id: number }) => t.id === task.id)).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: "refund.done", targetId: String(task.id) } })).toBe(1);
  });

  it("shows the customer 'being processed' and then 'refunded'", async () => {
    const orderNo = await makeOrder({ customer: 0 });
    await staff.OWNER.post(`/api/admin/orders/${orderNo}/status`).send({ status: "CANCELLED", reason: "Out of stock" }).expect(200);
    const before = await customers[0].agent.get(`/api/orders/${orderNo}`).expect(200);
    expect(before.body.order.refund).toMatchObject({ status: "PROCESSING", amount: 80_000 });
    const task = await prisma.refundTask.findFirstOrThrow({ where: { order: { orderNo } } });
    await staff.OWNER.post(`/api/admin/refunds/${task.id}/done`).send({ method: "UPI" }).expect(200);
    const after = await customers[0].agent.get(`/api/orders/${orderNo}`).expect(200);
    expect(after.body.order.refund).toMatchObject({ status: "REFUNDED", amount: 80_000 });
  });

  it("adds a refund for an accepted return, never more than was paid", async () => {
    const orderNo = await makeOrder({ total: 50_000 });
    expect((await staff.OWNER.post("/api/admin/refunds").send({ orderNo, amount: 60_000, reason: "Return" })).status).toBe(400);
    await staff.OWNER.post("/api/admin/refunds").send({ orderNo, amount: 30_000, reason: "Returned one item" }).expect(201);
    await staff.OWNER.post("/api/admin/refunds").send({ orderNo, amount: 20_000, reason: "Returned the rest" }).expect(201);
    expect((await staff.OWNER.post("/api/admin/refunds").send({ orderNo, amount: 1, reason: "More" })).status).toBe(409);
    expect(await prisma.refundTask.count({ where: { order: { orderNo }, source: "RETURN" } })).toBe(2);
  });

  it("records one task when a payment lands on an expired order, even if the webhook repeats", async () => {
    const orderNo = await makeOrder({ status: "EXPIRED", total: 45_000 });
    for (let i = 0; i < 2; i++) {
      expect(await prisma.$transaction((tx) => markOrderPaid(tx, orderNo, 45_000, "cf-late"))).toBe("late");
    }
    const tasks = await prisma.refundTask.findMany({ where: { order: { orderNo } } });
    expect(tasks).toMatchObject([{ amount: 45_000, source: "LATE_PAYMENT", status: "TODO" }]);
  });
});

describe("pay now", () => {
  it("reopens checkout for the owner of a pending order only, at the stored amount", async () => {
    const orderNo = await makeOrder({ status: "PENDING_PAYMENT", total: 80_000 });
    getOrder.mockImplementation(async (id) => ({ order_id: id, order_status: "ACTIVE", order_amount: 800, payment_session_id: "session_paynow" }));
    const mine = await customers[0].agent.get(`/api/orders/${orderNo}`).expect(200);
    expect(mine.body.order.canPay).toBe(true);
    const res = await customers[0].agent.post(`/api/orders/${orderNo}/retry-payment`).expect(200);
    expect(res.body).toMatchObject({ orderNo, paymentSessionId: "session_paynow" });
    expect((await customers[1].agent.post(`/api/orders/${orderNo}/retry-payment`)).status).toBe(404);

    // The gateway order is for a different amount: never reopened.
    getOrder.mockResolvedValueOnce({ order_id: orderNo, order_status: "ACTIVE", order_amount: 1, payment_session_id: "s" });
    expect((await customers[0].agent.post(`/api/orders/${orderNo}/retry-payment`)).status).toBe(409);
    // The stored payment no longer matches the order total.
    await prisma.payment.update({ where: { providerOrderId: orderNo }, data: { amount: 1 } });
    expect((await customers[0].agent.post(`/api/orders/${orderNo}/retry-payment`)).status).toBe(409);
  });

  it("offers no Pay now on a paid order", async () => {
    const orderNo = await makeOrder();
    const mine = await customers[0].agent.get(`/api/orders/${orderNo}`).expect(200);
    expect(mine.body.order.canPay).toBe(false);
    expect((await customers[0].agent.post(`/api/orders/${orderNo}/retry-payment`)).status).toBe(409);
  });
});

describe("tracking", () => {
  it("shows the customer the courier and tracking number, and admin can mark delivered", async () => {
    const orderNo = await makeOrder();
    await staff.STORE_STAFF.post(`/api/admin/fulfilment/${orderNo}/packed`).expect(200);
    await staff.STORE_STAFF.post(`/api/admin/fulfilment/${orderNo}/shipped`).send({ courier: "Delhivery", trackingNo: "DL1" }).expect(200);
    const mine = await customers[0].agent.get(`/api/orders/${orderNo}`).expect(200);
    expect(mine.body.order.shipment).toMatchObject({ courier: "Delhivery", trackingNo: "DL1", trackingUrl: null });
    await staff.OWNER.post(`/api/admin/orders/${orderNo}/status`).send({ status: "DELIVERED" }).expect(200);
    const after = await customers[0].agent.get(`/api/orders/${orderNo}`).expect(200);
    expect(after.body.order.timeline.map((t: { status: string }) => t.status)).toEqual(["PAID", "PACKED", "SHIPPED", "DELIVERED"]);
    // Other customers cannot read it.
    expect((await customers[1].agent.get(`/api/orders/${orderNo}`)).status).toBe(404);
  });
});

describe("product badges", () => {
  it("marks new, sale, low stock and size run on cards and the product page", async () => {
    resetBestSellers();
    // Cancelled orders above put stock back; pin the website stock of the first size to 2 (low).
    await prisma.productVariant.update({ where: { id: variantId }, data: { stock: 2 } });
    const list = await request(app).get(`/api/products?q=OOQ Romper&limit=48`).expect(200);
    const card = list.body.items.find((p: { slug: string }) => p.slug === `${P}romper`);
    expect(card).toMatchObject({ isNew: true, lowStock: true, inStock: true, discountPercent: 20 });
    expect(card.sizes).toEqual([
      { label: "0-3M", inStock: true },
      { label: "3-6M", inStock: false },
    ]);
    expect(card).not.toHaveProperty("createdAt");
    const page = await request(app).get(`/api/products/${P}romper`).expect(200);
    expect(page.body).toMatchObject({ isNew: true, lowStock: true });
    expect(typeof page.body.bestSeller).toBe("boolean");
  });

  it("filters listings to in-stock products", async () => {
    await prisma.productVariant.update({ where: { id: variantId }, data: { stock: 0 } });
    const all = await request(app).get(`/api/products?q=OOQ Romper`).expect(200);
    const inStock = await request(app).get(`/api/products?q=OOQ Romper&inStock=1`).expect(200);
    expect(all.body.items.some((p: { slug: string }) => p.slug === `${P}romper`)).toBe(true);
    expect(inStock.body.items.some((p: { slug: string }) => p.slug === `${P}romper`)).toBe(false);
    await prisma.productVariant.update({ where: { id: variantId }, data: { stock: 2 } });
  });
});

describe("back in stock", () => {
  const notify = (body: Record<string, unknown>) => request(app).post("/api/back-in-stock").send(body);

  it("validates, refuses in-stock sizes and dedupes", async () => {
    backInStockIpLimiter.reset();
    backInStockContactLimiter.reset();
    expect((await notify({ variantId: soldOutId })).status).toBe(400);
    expect((await notify({ variantId: soldOutId, email: "not-an-email" })).status).toBe(400);
    expect((await notify({ variantId, email: "ooq-parent@example.com" })).status).toBe(409);
    await notify({ variantId: soldOutId, email: "OOQ-Parent@example.com" }).expect(201);
    await notify({ variantId: soldOutId, email: "ooq-parent@example.com" }).expect(200);
    await notify({ variantId: soldOutId, phone: "98765 43210" }).expect(201);
    const rows = await prisma.backInStockRequest.findMany({ where: { variantId: soldOutId }, orderBy: { id: "asc" } });
    expect(rows.map((r) => [r.email, r.phone, r.status])).toEqual([
      ["ooq-parent@example.com", null, "WAITING"],
      [null, "+919876543210", "WAITING"],
    ]);
  });

  it("rate-limits by IP", async () => {
    backInStockIpLimiter.reset();
    backInStockContactLimiter.reset();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await notify({ variantId: soldOutId, email: `ooq-rl${i}@example.com` })).status);
    expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
    expect(statuses[10]).toBe(429);
    backInStockIpLimiter.reset();
  });

  it("queues notices when stock returns and emails them when SMTP is set", async () => {
    const sent: MailMessage[] = [];
    setMailer({ name: "test", send: async (m) => void sent.push(m) });
    await prisma.$transaction((tx) => applyStockChange(tx, { variantId: soldOutId, locationId: mainId, delta: 3, reason: "ADJUST" }));
    const pending = await prisma.backInStockRequest.findMany({ where: { variantId: soldOutId } });
    expect(pending.every((r) => r.status === "PENDING" && r.triggeredAt !== null)).toBe(true);

    // No SMTP: everything stays pending for the admin list.
    expect(await dispatchBackInStock({ smtp: false })).toBe(0);
    const summary = await staff.OWNER.get("/api/admin/back-in-stock").expect(200);
    const row = summary.body.items.find((p: { productId: number }) => p.productId === productId);
    expect(row.pending).toBe(pending.length);

    await dispatchBackInStock({ smtp: true });
    const mine = sent.filter((m) => m.subject.includes("OOQ Romper"));
    expect(mine.length).toBe(pending.filter((r) => r.email).length);
    expect(mine[0].text).toContain(`/p/${P}romper`);
    // Phone-only requests wait for WhatsApp: still pending.
    const after = await prisma.backInStockRequest.findMany({ where: { variantId: soldOutId } });
    expect(after.filter((r) => r.phone).every((r) => r.status === "PENDING")).toBe(true);
    expect(after.filter((r) => r.email).every((r) => r.status === "SENT")).toBe(true);

    const detail = await staff.OWNER.get(`/api/admin/back-in-stock/${productId}`).expect(200);
    expect(detail.body.items.length).toBe(after.length);
    await prisma.stockMovement.deleteMany({ where: { variantId: soldOutId } });
  });
});
