import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { MAIN_LOCATION_CODE } from "../../lib/stock.js";
import { cleanupTestCustomers, testPhone } from "../../test/helpers.js";
import { loginIpLimiter } from "../admin/routes.js";
import { fillTemplate, TEMPLATE_MAX_LENGTH } from "../admin-settings/templates.js";

// Integration tests against the dev database. All rows use the "p5ord-" prefix or phone group 7 and are removed afterwards.
const app = createApp();
const P = "p5ord-";
const email = `${P}admin@boonbaby.test`;
const password = "p5ord-correct-horse-battery";
const phone = testPhone(7, 1);
type Agent = ReturnType<typeof request.agent>;

let staff: Agent;
let customerId = 0;
let variantId = 0;
/** Where the test stock sits: MAIN, which also receives returns of orders with no pick record. */
let webId = 0;
let originalShipped: { body: string } | null = null;

async function cleanup() {
  const orders = await prisma.order.findMany({ where: { orderNo: { startsWith: P } }, select: { id: true } });
  await prisma.invoice.deleteMany({ where: { orderId: { in: orders.map((o) => o.id) } } });
  await prisma.stockMovement.deleteMany({ where: { variant: { sku: { startsWith: P } } } });
  await prisma.order.deleteMany({ where: { orderNo: { startsWith: P } } });
  await cleanupTestCustomers(7);
  await prisma.product.deleteMany({ where: { slug: `${P}product` } });
  await prisma.user.deleteMany({ where: { username: email } });
}

async function makeOrder(suffix: string, qty = 2, status: "PAID" | "PENDING_PAYMENT" = "PAID") {
  const orderNo = `${P}${suffix}`;
  await prisma.order.create({
    data: {
      orderNo,
      customerId,
      status,
      paidAt: status === "PAID" ? new Date() : null,
      shipName: "Asha & Co #1",
      shipPhone: phone,
      shipLine1: "12 MG Road",
      shipCity: "Kochi",
      shipState: "Kerala",
      shipPincode: "682001",
      subtotal: 50_000 * qty,
      total: 50_000 * qty,
      items: {
        create: { variantId, productName: "P5 Romper", variantLabel: "0-3M", sku: `${P}a`, price: 50_000, mrp: 50_000, qty },
      },
      events: { create: { status } },
    },
  });
  return orderNo;
}

const stockAt = async () => ({
  variant: (await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock,
  web: (await prisma.inventoryLevel.findUniqueOrThrow({ where: { variantId_locationId: { variantId, locationId: webId } } })).quantity,
});

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  await prisma.user.create({ data: { username: email, name: "P5 Staff", role: "OWNER", passwordHash: await argon2.hash(password) } });
  customerId = (await prisma.customer.create({ data: { name: "Asha", phone } })).id;
  webId = (await prisma.location.findUniqueOrThrow({ where: { code: MAIN_LOCATION_CODE } })).id;
  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "P5 Romper",
      websiteStatus: "LIVE",
      websiteReserve: 0,
      slug: `${P}product`,
      description: "test",
      price: 50_000,
      mrp: 50_000,
      categoryId: category.id,
      variants: { create: { sku: `${P}a`, label: "0-3M", price: 50_000, mrp: 50_000, stock: 10 } },
    },
    include: { variants: true },
  });
  variantId = product.variants[0].id;
  await prisma.inventoryLevel.create({ data: { variantId, locationId: webId, quantity: 10 } });
  originalShipped = await prisma.messageTemplate.findUnique({ where: { key: "SHIPPED" }, select: { body: true } });

  staff = request.agent(app);
  await staff.post("/api/admin/auth/login").send({ username: email, password }).expect(200);
});

afterAll(async () => {
  if (originalShipped) await prisma.messageTemplate.update({ where: { key: "SHIPPED" }, data: { body: originalShipped.body } });
  else await prisma.messageTemplate.deleteMany({ where: { key: "SHIPPED" } });
  await cleanup();
  await prisma.$disconnect();
});

describe("admin orders", () => {
  it("requires a staff session", async () => {
    expect((await request(app).get("/api/admin/orders")).status).toBe(401);
    expect((await request(app).get("/api/admin/settings/templates")).status).toBe(401);
    expect((await request(app).get("/api/admin/dashboard/summary")).status).toBe(401);
  });

  it("never shows shop (POS) bills in the website admin", async () => {
    const orderNo = await makeOrder("pos");
    await prisma.order.update({ where: { orderNo }, data: { channel: "POS" } });
    const list = await staff.get("/api/admin/orders").query({ q: orderNo, channel: "POS" });
    expect(list.body.total).toBe(0);
    await staff.get(`/api/admin/orders/${orderNo}`).expect(404);
  });

  it("lists and filters orders", async () => {
    const orderNo = await makeOrder("list");
    const res = await staff.get("/api/admin/orders").query({ q: orderNo, status: "PAID", channel: "ONLINE" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 1, page: 1, pageSize: 25 });
    expect(res.body.items[0]).toMatchObject({ orderNo, itemCount: 1, total: 100_000 });
    const byPhone = await staff.get("/api/admin/orders").query({ q: phone.slice(-10) });
    expect(byPhone.body.items.map((o: { orderNo: string }) => o.orderNo)).toContain(orderNo);
    const future = await staff.get("/api/admin/orders").query({ q: orderNo, from: "2999-01-01" });
    expect(future.body.total).toBe(0);
    expect((await staff.get("/api/admin/orders").query({ pageSize: 101 })).status).toBe(400);
  });

  it("moves PAID to PACKED to SHIPPED to DELIVERED and records every event", async () => {
    const orderNo = await makeOrder("flow");
    const packed = await staff.post(`/api/admin/orders/${orderNo}/status`).send({ status: "PACKED" });
    expect(packed.status).toBe(200);
    expect(packed.body.order.nextStatuses).toEqual(["SHIPPED", "CANCELLED"]);

    const noCourier = await staff.post(`/api/admin/orders/${orderNo}/status`).send({ status: "SHIPPED" });
    expect(noCourier.status).toBe(400);
    const badUrl = await staff
      .post(`/api/admin/orders/${orderNo}/status`)
      .send({ status: "SHIPPED", courier: "DTDC", trackingUrl: "javascript:alert(1)" });
    expect(badUrl.status).toBe(400);

    const shipped = await staff
      .post(`/api/admin/orders/${orderNo}/status`)
      .send({ status: "SHIPPED", courier: "DTDC", trackingNo: "D123", trackingUrl: "https://track.example/D123" });
    expect(shipped.status).toBe(200);
    expect(shipped.body.order.shipment).toMatchObject({ courier: "DTDC", trackingNo: "D123" });

    const delivered = await staff.post(`/api/admin/orders/${orderNo}/status`).send({ status: "DELIVERED" });
    expect(delivered.status).toBe(200);
    expect(delivered.body.order.status).toBe("DELIVERED");
    expect(delivered.body.order.nextStatuses).toEqual([]);
    expect(delivered.body.order.events.map((e: { status: string }) => e.status)).toEqual(["PAID", "PACKED", "SHIPPED", "DELIVERED"]);
  });

  it("rejects illegal transitions with 409", async () => {
    const paid = await makeOrder("illegal");
    expect((await staff.post(`/api/admin/orders/${paid}/status`).send({ status: "DELIVERED" })).status).toBe(409);
    const pending = await makeOrder("pending", 1, "PENDING_PAYMENT");
    expect((await staff.post(`/api/admin/orders/${pending}/status`).send({ status: "PACKED" })).status).toBe(409);
    expect((await staff.post(`/api/admin/orders/${P}missing/status`).send({ status: "PACKED" })).status).toBe(404);
  });

  it("cancels with a reason and restocks the location it was picked from (MAIN for orders without a pick record)", async () => {
    const orderNo = await makeOrder("cancel", 3);
    const before = await stockAt();
    expect((await staff.post(`/api/admin/orders/${orderNo}/status`).send({ status: "CANCELLED" })).status).toBe(400);

    const res = await staff.post(`/api/admin/orders/${orderNo}/status`).send({ status: "CANCELLED", reason: "Customer asked" });
    expect(res.status).toBe(200);
    expect(res.body.order).toMatchObject({ status: "CANCELLED", cancelledReason: "Customer asked" });
    expect(await stockAt()).toEqual({ variant: before.variant + 3, web: before.web + 3 });
    const order = await prisma.order.findUniqueOrThrow({ where: { orderNo } });
    const movement = await prisma.stockMovement.findFirstOrThrow({ where: { refType: "ORDER", refId: order.id } });
    expect(movement).toMatchObject({ delta: 3, reason: "ORDER_CANCEL", locationId: webId });

    expect((await staff.post(`/api/admin/orders/${orderNo}/status`).send({ status: "CANCELLED", reason: "again" })).status).toBe(409);
    expect(await stockAt()).toEqual({ variant: before.variant + 3, web: before.web + 3 });
  });

  it("fills a template and builds an encoded wa.me link, then logs the send", async () => {
    const orderNo = await makeOrder("msg");
    const res = await staff.get(`/api/admin/orders/${orderNo}/message/ORDER_CONFIRMED`);
    expect(res.status).toBe(200);
    expect(res.body.waUrl).toBe(`https://wa.me/91${phone.slice(-10)}?text=${encodeURIComponent(res.body.text)}`);
    expect(decodeURIComponent(res.body.waUrl.split("?text=")[1])).toBe(res.body.text);
    expect(res.body.waUrl).not.toMatch(/[\s&#]/);
    expect((await staff.get(`/api/admin/orders/${orderNo}/message/NOPE`)).status).toBe(400);

    const log = await staff.post(`/api/admin/orders/${orderNo}/message/ORDER_CONFIRMED/log`);
    expect(log.status).toBe(201);
    expect(log.body.log).toMatchObject({ templateKey: "ORDER_CONFIRMED", status: "SENT", userName: "P5 Staff" });
    const detail = await staff.get(`/api/admin/orders/${orderNo}`);
    expect(detail.body.order.messageLogs).toHaveLength(1);
  });

  it("fills every known placeholder and leaves unknown braces alone", () => {
    const text = fillTemplate("Hi {name}, {orderNo} {total} {unknown} {trackingUrl}", {
      name: "Asha & Co #1",
      orderNo: "BB-1",
      items: "",
      total: "₹1,000.00",
      courier: "",
      trackingNo: "",
      trackingUrl: "",
      shopName: "Boon Baby",
    });
    expect(text).toBe("Hi Asha & Co #1, BB-1 ₹1,000.00 {unknown} ");
    expect(encodeURIComponent(text)).toContain("Asha%20%26%20Co%20%231");
  });

  it("drops a line whose placeholders are all empty", () => {
    const values = { name: "Asha", orderNo: "BB-1", items: "", total: "", courier: "Delhivery", trackingNo: "", trackingUrl: "", shopName: "Boon Baby" };
    const body = "Shipped with {courier}.\nTracking number: {trackingNo}\nTrack here: {trackingUrl}\nThanks!";
    expect(fillTemplate(body, values)).toBe("Shipped with Delhivery.\nThanks!");
    expect(fillTemplate(body, { ...values, trackingNo: "AB12" })).toBe("Shipped with Delhivery.\nTracking number: AB12\nThanks!");
  });

  it("saves the internal note", async () => {
    const orderNo = await makeOrder("note");
    expect((await staff.patch(`/api/admin/orders/${orderNo}/note`).send({ note: "  Gift wrap  " })).status).toBe(204);
    expect((await staff.get(`/api/admin/orders/${orderNo}`)).body.order.internalNote).toBe("Gift wrap");
    expect((await staff.patch(`/api/admin/orders/${orderNo}/note`).send({ note: "x".repeat(2001) })).status).toBe(400);
  });

  it("creates one invoice per order and serves it as a PDF", async () => {
    const pending = await makeOrder("inv-pending", 1, "PENDING_PAYMENT");
    expect((await staff.post(`/api/admin/orders/${pending}/invoice`)).status).toBe(409);

    const orderNo = await makeOrder("inv");
    expect((await staff.get(`/api/admin/orders/${orderNo}/invoice.pdf`)).status).toBe(404);
    const first = await staff.post(`/api/admin/orders/${orderNo}/invoice`);
    expect(first.status).toBe(201);
    expect(first.body.invoice.number).toMatch(/^BB-INV-\d{4}-\d{6}$/);
    const again = await staff.post(`/api/admin/orders/${orderNo}/invoice`);
    expect(again.status).toBe(200);
    expect(again.body.invoice.number).toBe(first.body.invoice.number);

    const pdf = await staff.get(`/api/admin/orders/${orderNo}/invoice.pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-type"]).toMatch(/^application\/pdf/);
    expect(pdf.headers["content-disposition"]).toContain(`${first.body.invoice.number}.pdf`);
    expect(Buffer.from(pdf.body).subarray(0, 5).toString()).toBe("%PDF-");
  });
});

describe("admin settings and dashboard", () => {
  it("returns every template, falling back to defaults", async () => {
    const res = await staff.get("/api/admin/settings/templates");
    expect(res.status).toBe(200);
    const keys = res.body.templates.map((t: { key: string }) => t.key);
    expect(keys).toEqual(["ORDER_CONFIRMED", "PACKED", "SHIPPED", "DELIVERED", "CANCELLED", "POS_RECEIPT"]);
    for (const t of res.body.templates) expect(t.body.length).toBeGreaterThan(0);
  });

  it("updates a template and enforces the length limit", async () => {
    const tooLong = await staff.put("/api/admin/settings/templates/SHIPPED").send({ body: "x".repeat(TEMPLATE_MAX_LENGTH + 1) });
    expect(tooLong.status).toBe(400);
    expect((await staff.put("/api/admin/settings/templates/SHIPPED").send({ body: "   " })).status).toBe(400);
    expect((await staff.put("/api/admin/settings/templates/NOPE").send({ body: "Hi" })).status).toBe(400);

    const body = "x".repeat(TEMPLATE_MAX_LENGTH);
    const ok = await staff.put("/api/admin/settings/templates/SHIPPED").send({ body });
    expect(ok.status).toBe(200);
    expect(ok.body.template).toMatchObject({ key: "SHIPPED", body, updatedBy: "P5 Staff" });
  });

  it("exposes store settings with read-only delivery values and validates updates", async () => {
    const res = await staff.get("/api/admin/settings");
    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject({ shopName: expect.any(String) });
    expect(Number.isInteger(res.body.settings.deliveryFee)).toBe(true);
    expect(Number.isInteger(res.body.settings.freeDeliveryThreshold)).toBe(true);
    expect((await staff.put("/api/admin/settings").send({ shopName: "Boon Baby", phone: "12345" })).status).toBe(400);
    expect((await staff.put("/api/admin/settings").send({ shopName: "", phone: "9876543210" })).status).toBe(400);
  });

  it("summarises the dashboard", async () => {
    const res = await staff.get("/api/admin/dashboard/summary");
    expect(res.status).toBe(200);
    for (const k of ["toPack", "toShip", "todayPaidCount", "todayPaidRevenue", "lowStock", "pendingOtp"]) {
      expect(Number.isInteger(res.body.summary[k])).toBe(true);
    }
    expect(res.body.summary.toPack).toBeGreaterThan(0);
  });
});
