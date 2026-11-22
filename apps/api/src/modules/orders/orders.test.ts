import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { setMailer, type MailMessage } from "../../lib/mailer.js";
import { webOrderNo } from "../../lib/orderNumbers.js";
import { prisma } from "../../lib/prisma.js";
import { cleanupTestCustomers, loginCustomer, testPhone } from "../../test/helpers.js";
import { otpIpLimiter, otpPhoneLimiter, verifyIpLimiter } from "../auth/routes.js";
import { cashfreeApi, signWebhook } from "../payments/cashfree.js";
import { checkoutLimiter, quoteLimiter, trackLimiter } from "./routes.js";
import { expireStaleOrders } from "./service.js";

// Integration tests against the dev database. Cashfree HTTP calls are mocked; the secret below is a test value.
const app = createApp();
const SLUG = "phase3-test-product";
const SECRET = "test-cashfree-secret";
type Agent = Awaited<ReturnType<typeof loginCustomer>>;

const v = { a: 0, b: 0, c: 0, d: 0 };
const agents: Agent[] = [];
const addressIds: number[] = [];
const sent: MailMessage[] = [];

const createOrder = vi.spyOn(cashfreeApi, "createOrder");
const getOrder = vi.spyOn(cashfreeApi, "getOrder");

async function fillCart(i: number, variantId: number, qty = 1) {
  await prisma.cartItem.deleteMany({ where: { cart: { customer: { phone: testPhone(4, i + 1) } } } });
  await agents[i].put(`/api/cart/items/${variantId}`).send({ qty }).expect(200);
}
const checkout = (i: number, couponCode?: string) =>
  agents[i].post("/api/checkout").send({ addressId: addressIds[i], couponCode });
const stockOf = async (id: number) => (await prisma.productVariant.findUniqueOrThrow({ where: { id } })).stock;

function webhook(orderNo: string, amountRupees: number, opts: { secret?: string; ts?: string; status?: string } = {}) {
  const raw = JSON.stringify({
    data: {
      order: { order_id: orderNo, order_amount: amountRupees, order_currency: "INR" },
      payment: { cf_payment_id: 5114910000001, payment_status: opts.status ?? "SUCCESS", payment_amount: amountRupees },
    },
    event_time: new Date().toISOString(),
    type: opts.status === "FAILED" ? "PAYMENT_FAILED_WEBHOOK" : "PAYMENT_SUCCESS_WEBHOOK",
  });
  const ts = opts.ts ?? String(Date.now());
  return request(app)
    .post("/api/payments/cashfree/webhook")
    .set("content-type", "application/json")
    .set("x-webhook-timestamp", ts)
    .set("x-webhook-signature", signWebhook(ts, raw, opts.secret ?? SECRET))
    .send(raw);
}

async function cleanup() {
  await cleanupTestCustomers(4);
  // Movements restrict variant deletion, so the checkout ledger rows go first.
  await prisma.stockMovement.deleteMany({ where: { variant: { product: { slug: SLUG } } } });
  await prisma.product.deleteMany({ where: { slug: SLUG } });
  await prisma.coupon.deleteMany({ where: { code: { startsWith: "T4" } } });
}

beforeAll(async () => {
  process.env.CASHFREE_APP_ID = "test-app-id";
  process.env.CASHFREE_SECRET_KEY = SECRET;
  process.env.CASHFREE_ENV = "sandbox";
  for (const k of ["FREE_DELIVERY_THRESHOLD_PAISE", "DELIVERY_FEE_PAISE", "RESERVATION_MINUTES"]) delete process.env[k];
  for (const l of [otpIpLimiter, otpPhoneLimiter, verifyIpLimiter]) l.reset();
  await cleanup();

  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "Phase3 Test Romper",
      websiteStatus: "LIVE",
      // No stock kept back for the shops, so the website sells exactly the MAIN quantity below.
      websiteReserve: 0,
      slug: SLUG,
      description: "test",
      price: 10_000,
      mrp: 10_000,
      categoryId: category.id,
      variants: {
        create: [
          { sku: `${SLUG}-a`, label: "A", price: 199_899, mrp: 199_899, stock: 50, sortOrder: 0 },
          { sku: `${SLUG}-b`, label: "B", price: 199_900, mrp: 199_900, stock: 50, sortOrder: 1 },
          { sku: `${SLUG}-c`, label: "C", price: 50_000, mrp: 50_000, stock: 2, sortOrder: 2 },
          { sku: `${SLUG}-d`, label: "D", price: 10_000, mrp: 12_000, stock: 20, sortOrder: 3 },
        ],
      },
    },
    include: { variants: { orderBy: { sortOrder: "asc" } } },
  });
  [v.a, v.b, v.c, v.d] = product.variants.map((x) => x.id);
  // ProductVariant.stock caches the pooled website quantity, so the test variants start with matching MAIN rows.
  const web = await prisma.location.findUniqueOrThrow({ where: { code: "MAIN" } });
  await prisma.inventoryLevel.createMany({
    data: product.variants.map((x) => ({ variantId: x.id, locationId: web.id, quantity: x.stock })),
  });
  await prisma.coupon.createMany({
    data: [
      { code: "T4ONCE", type: "FLAT", value: 1_000, usageLimit: 1 },
      { code: "T4MIN", type: "PERCENT", value: 10, minSubtotal: 1_000_000 },
      { code: "T4OFF", type: "FLAT", value: 1_000, active: false },
      { code: "T4FREE", type: "FREE_SHIPPING", value: 0 },
      { code: "T4QTY", type: "PERCENT", value: 10, minQuantity: 3 },
      { code: "T4FIRST", type: "FLAT", value: 500, firstOrderOnly: true },
      { code: "T4ONEPER", type: "FLAT", value: 500, perCustomerLimit: 1 },
      { code: "T4EXP", type: "FLAT", value: 500, endsAt: new Date(Date.now() - 60_000) },
      { code: "T4SOON", type: "FLAT", value: 500, startsAt: new Date(Date.now() + 3_600_000) },
    ],
  });

  for (let i = 0; i < 6; i++) {
    const agent = await loginCustomer(app, testPhone(4, i + 1), i === 0 ? "Asha Kumar" : "Test Parent");
    agents.push(agent);
    const res = await agent
      .post("/api/addresses")
      .send({ name: "Asha Kumar", phone: "9876543210", line1: "12 MG Road", city: "Kochi", state: "Kerala", pincode: "682001" })
      .expect(201);
    addressIds.push(res.body.address.id);
  }
  setMailer({ name: "test", send: async (m) => void sent.push(m) });
});

beforeEach(() => {
  checkoutLimiter.reset();
  quoteLimiter.reset();
  trackLimiter.reset();
  createOrder.mockReset().mockImplementation(async (input) => ({
    order_id: input.orderId,
    order_status: "ACTIVE",
    order_amount: input.amountPaise / 100,
    payment_session_id: `session_${input.orderId}`,
  }));
  getOrder.mockReset().mockImplementation(async (orderId) => ({ order_id: orderId, order_status: "ACTIVE", order_amount: 0 }));
});

afterAll(async () => {
  setMailer(null);
  await cleanup();
  await prisma.$disconnect();
});

describe("checkout quote", () => {
  it("charges ₹49 delivery below ₹1,999 and nothing at ₹1,999", async () => {
    await fillCart(0, v.a);
    const below = await agents[0].post("/api/checkout/quote").send({ addressId: addressIds[0] }).expect(200);
    expect(below.body).toMatchObject({ subtotal: 199_899, discount: 0, deliveryFee: 4_900, total: 204_799, coupon: null });

    await fillCart(0, v.b);
    const at = await agents[0].post("/api/checkout/quote").send({ addressId: addressIds[0] }).expect(200);
    expect(at.body).toMatchObject({ subtotal: 199_900, deliveryFee: 0, total: 199_900 });
  });

  it("rejects another customer's address and an empty cart", async () => {
    await agents[0].post("/api/checkout/quote").send({ addressId: addressIds[1] }).expect(404);
    await prisma.cartItem.deleteMany({ where: { cart: { customer: { phone: testPhone(4, 2) } } } });
    await agents[1].post("/api/checkout/quote").send({ addressId: addressIds[1] }).expect(400);
  });

  it("requires login", async () => {
    await request(app).post("/api/checkout/quote").send({ addressId: 1 }).expect(401);
  });
});

describe("coupons", () => {
  it("enforces min subtotal and active flag", async () => {
    await fillCart(0, v.d);
    const min = await agents[0].post("/api/checkout/quote").send({ addressId: addressIds[0], couponCode: "t4min" });
    expect(min.status).toBe(400);
    expect(min.body.minSubtotal).toBe(1_000_000);
    await agents[0].post("/api/checkout/quote").send({ addressId: addressIds[0], couponCode: "T4OFF" }).expect(400);
  });

  it("allows a single-use coupon exactly once", async () => {
    await fillCart(0, v.d);
    const quote = await agents[0].post("/api/checkout/quote").send({ addressId: addressIds[0], couponCode: "t4once" });
    expect(quote.body).toMatchObject({ subtotal: 10_000, discount: 1_000, deliveryFee: 4_900, total: 13_900 });
    await checkout(0, "T4ONCE").expect(201);

    await fillCart(1, v.d);
    const second = await checkout(1, "T4ONCE");
    expect(second.status).toBe(400);
    expect((await prisma.coupon.findUniqueOrThrow({ where: { code: "T4ONCE" } })).usedCount).toBe(1);
  });

  const quote = (i: number, couponCode: string) => agents[i].post("/api/checkout/quote").send({ addressId: addressIds[i], couponCode });

  it("says why an expired or not yet started coupon does not apply", async () => {
    await fillCart(0, v.d);
    const expired = await quote(0, "T4EXP");
    expect(expired.status).toBe(400);
    expect(expired.body).toMatchObject({ error: "This coupon has expired", reason: "expired" });
    expect((await quote(0, "T4SOON")).body).toMatchObject({ error: "This coupon is not active yet", reason: "not_started" });
    expect((await quote(0, "NOPE-T4")).body).toMatchObject({ error: "This coupon code is not valid", reason: "invalid" });
  });

  it("waives delivery with a free shipping coupon", async () => {
    await fillCart(0, v.d);
    const res = await quote(0, "t4free").expect(200);
    expect(res.body).toMatchObject({ subtotal: 10_000, discount: 0, deliveryFee: 0, total: 10_000, coupon: { code: "T4FREE", type: "FREE_SHIPPING" } });
    const placed = await checkout(0, "T4FREE").expect(201);
    expect(await prisma.order.findUniqueOrThrow({ where: { orderNo: placed.body.orderNo } })).toMatchObject({
      deliveryFee: 0,
      discount: 0,
      total: 10_000,
      couponCode: "T4FREE",
    });
  });

  it("enforces a minimum quantity of items", async () => {
    await fillCart(0, v.d, 2);
    const short = await quote(0, "T4QTY");
    expect(short.status).toBe(400);
    expect(short.body).toMatchObject({ reason: "min_quantity", minQuantity: 3 });
    await fillCart(0, v.d, 3);
    expect((await quote(0, "T4QTY").expect(200)).body).toMatchObject({ subtotal: 30_000, discount: 3_000 });
  });

  it("limits a first-order coupon to a customer with no earlier order", async () => {
    // Customer 0 already has orders from the tests above.
    await fillCart(0, v.d);
    expect((await quote(0, "T4FIRST")).body).toMatchObject({ reason: "first_order", error: "This coupon is only for your first order" });
    await fillCart(5, v.d);
    await quote(5, "T4FIRST").expect(200);
    await checkout(5, "T4FIRST").expect(201);
    await fillCart(5, v.d);
    expect((await quote(5, "T4FIRST")).status).toBe(400);
  });

  it("allows a one-per-customer coupon once for each customer", async () => {
    await fillCart(5, v.d);
    await checkout(5, "T4ONEPER").expect(201);
    await fillCart(5, v.d);
    expect((await quote(5, "T4ONEPER")).body).toMatchObject({ reason: "per_customer", error: "You have already used this coupon" });
    await fillCart(0, v.d);
    await quote(0, "T4ONEPER").expect(200);
  });
});

describe("checkout", () => {
  it("creates a pending order, clears the cart and returns the payment session", async () => {
    await fillCart(0, v.d, 2);
    const before = await stockOf(v.d);
    const res = await checkout(0).expect(201);
    expect(res.body).toEqual({
      orderNo: expect.stringMatching(/^BBW\d{2}-\d{5,}$/),
      paymentSessionId: `session_${res.body.orderNo}`,
      cashfreeEnv: "sandbox",
    });
    // This year's (IST) website counter, e.g. BBW26-.
    expect(res.body.orderNo.slice(0, 6)).toBe(webOrderNo(1).slice(0, 6));
    expect(await stockOf(v.d)).toBe(before - 2);
    expect((await agents[0].get("/api/cart")).body.items).toEqual([]);
    const order = await prisma.order.findUniqueOrThrow({ where: { orderNo: res.body.orderNo }, include: { items: true } });
    expect(order).toMatchObject({ status: "PENDING_PAYMENT", subtotal: 20_000, total: 24_900, shipCity: "Kochi" });
    expect(order.items[0]).toMatchObject({ productName: "Phase3 Test Romper", variantLabel: "D", price: 10_000, qty: 2 });
    expect(createOrder).toHaveBeenCalledWith(expect.objectContaining({ orderId: res.body.orderNo, amountPaise: 24_900 }));
  });

  it("lets exactly 2 of 5 parallel checkouts take the last 2 units", async () => {
    for (let i = 0; i < 5; i++) await fillCart(i, v.c);
    const results = await Promise.all([0, 1, 2, 3, 4].map((i) => checkout(i)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
    expect(await stockOf(v.c)).toBe(0);
  });

  it("releases stock and cancels the order when Cashfree fails", async () => {
    createOrder.mockRejectedValueOnce(new Error("gateway down"));
    await fillCart(5, v.d);
    const before = await stockOf(v.d);
    await checkout(5).expect(502);
    expect(await stockOf(v.d)).toBe(before);
    const order = await prisma.order.findFirstOrThrow({ where: { customer: { phone: testPhone(4, 6) } }, orderBy: { id: "desc" } });
    expect(order.status).toBe("CANCELLED");
    expect((await agents[5].get("/api/cart")).body.items).toMatchObject([{ variantId: v.d, qty: 1 }]);
  });

  it("returns 503 without touching stock when payments are not configured", async () => {
    delete process.env.CASHFREE_SECRET_KEY;
    try {
      await fillCart(5, v.d);
      const before = await stockOf(v.d);
      const res = await checkout(5).expect(503);
      expect(res.body.error).toBe("Payments not configured");
      expect(await stockOf(v.d)).toBe(before);
    } finally {
      process.env.CASHFREE_SECRET_KEY = SECRET;
    }
  });
});

describe("cashfree webhook", () => {
  let orderNo: string;
  beforeAll(async () => {
    await agents[2].patch("/api/auth/me").send({ email: "Parent4@Example.com" }).expect(200);
  });
  beforeEach(async () => {
    await fillCart(2, v.d);
    orderNo = (await checkout(2).expect(201)).body.orderNo;
  });

  it("rejects forged and stale signatures", async () => {
    await webhook(orderNo, 149, { secret: "wrong-secret" }).expect(401);
    await webhook(orderNo, 149, { ts: String(Date.now() - 60 * 60_000) }).expect(401);
    await request(app).post("/api/payments/cashfree/webhook").set("content-type", "application/json").send("{}").expect(401);
    expect((await prisma.order.findUniqueOrThrow({ where: { orderNo } })).status).toBe("PENDING_PAYMENT");
  });

  it("marks a signed success PAID once, sends the customer no email, and ignores replays", async () => {
    sent.length = 0;
    await webhook(orderNo, 149).expect(200);
    const order = await prisma.order.findUniqueOrThrow({ where: { orderNo }, include: { payments: true, events: true } });
    expect(order.status).toBe("PAID");
    expect(order.payments[0]).toMatchObject({ status: "SUCCESS", providerPaymentId: "5114910000001" });
    await webhook(orderNo, 149).expect(200);
    const events = await prisma.orderStatusEvent.count({ where: { orderId: order.id, status: "PAID" } });
    expect(events).toBe(1);
    // Order updates reach customers by WhatsApp, never email.
    expect(sent).toHaveLength(0);
  });

  it("does not mark paid when the amount does not match", async () => {
    await webhook(orderNo, 1).expect(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { orderNo } })).status).toBe("PENDING_PAYMENT");
  });

  it("keeps the order pending on a failed payment", async () => {
    await webhook(orderNo, 149, { status: "FAILED" }).expect(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { orderNo } })).status).toBe("PENDING_PAYMENT");
  });

  it("payment-status falls back to Cashfree", async () => {
    getOrder.mockResolvedValueOnce({ order_id: orderNo, order_status: "PAID", order_amount: 149 });
    const res = await agents[2].get(`/api/orders/${orderNo}/payment-status`).expect(200);
    expect(res.body).toEqual({ orderNo, status: "PAID", paid: true });
    await agents[3].get(`/api/orders/${orderNo}/payment-status`).expect(404);
  });
});

describe("expiry", () => {
  it("expires overdue orders and restocks exactly once", async () => {
    await fillCart(3, v.d, 3);
    const before = await stockOf(v.d);
    const { orderNo } = (await checkout(3).expect(201)).body;
    expect(await stockOf(v.d)).toBe(before - 3);
    await prisma.order.update({ where: { orderNo }, data: { reservedUntil: new Date(Date.now() - 1000) } });
    // Added after checkout, so the restored quantity is summed with it.
    await agents[3].put(`/api/cart/items/${v.d}`).send({ qty: 1 }).expect(200);

    await Promise.all([expireStaleOrders(), expireStaleOrders()]);
    await expireStaleOrders();
    expect(await stockOf(v.d)).toBe(before);
    expect((await prisma.order.findUniqueOrThrow({ where: { orderNo } })).status).toBe("EXPIRED");
    expect((await agents[3].get("/api/cart")).body.items).toMatchObject([{ variantId: v.d, qty: 4 }]);
  });
});

describe("retry payment", () => {
  it("returns the active session to the owner only and 409 once the hold has passed", async () => {
    await fillCart(4, v.d);
    const { orderNo } = (await checkout(4).expect(201)).body;
    getOrder.mockImplementation(async (id) => ({ order_id: id, order_status: "ACTIVE", order_amount: 149, payment_session_id: "session_retry" }));

    const res = await agents[4].post(`/api/orders/${orderNo}/retry-payment`).expect(200);
    expect(res.body).toEqual({ orderNo, paymentSessionId: "session_retry", cashfreeEnv: "sandbox" });
    await agents[2].post(`/api/orders/${orderNo}/retry-payment`).expect(404);

    getOrder.mockResolvedValueOnce({ order_id: orderNo, order_status: "EXPIRED", order_amount: 149 });
    await agents[4].post(`/api/orders/${orderNo}/retry-payment`).expect(409);

    await prisma.order.update({ where: { orderNo }, data: { reservedUntil: new Date(Date.now() - 1000) } });
    await agents[4].post(`/api/orders/${orderNo}/retry-payment`).expect(409);
  });
});

describe("customer orders and tracking", () => {
  it("lists and shows own orders only", async () => {
    const list = await agents[0].get("/api/orders?limit=2").expect(200);
    expect(list.body.items).toHaveLength(2);
    expect(list.body.total).toBeGreaterThanOrEqual(2);
    const { orderNo } = list.body.items[0];
    const detail = await agents[0].get(`/api/orders/${orderNo}`).expect(200);
    expect(detail.body.order).toMatchObject({ orderNo, shippingAddress: { city: "Kochi" } });
    expect(detail.body.order.timeline[0].status).toBe("PENDING_PAYMENT");
    await agents[1].get(`/api/orders/${orderNo}`).expect(404);
  });

  it("tracks by order number and phone without leaking PII", async () => {
    const { orderNo } = (await agents[0].get("/api/orders").expect(200)).body.items[0];
    const res = await request(app).post("/api/track").send({ orderNo, phone: "98765 43210" }).expect(200);
    expect(Object.keys(res.body).sort()).toEqual(["firstName", "orderNo", "placedAt", "refund", "shipment", "status", "timeline"]);
    // Shipment shows courier and tracking only; refund shows status and amount. No address, phone, email or payment ids.
    expect(res.body.shipment === null || Object.keys(res.body.shipment).sort().join() === "courier,shippedAt,trackingNo,trackingUrl").toBe(true);
    expect(res.body.refund === null || Object.keys(res.body.refund).sort().join() === "amount,refundedAt,status").toBe(true);
    expect(res.body.firstName).toBe("Asha");
    expect(JSON.stringify(res.body)).not.toMatch(/Kochi|MG Road|9876543210|Kumar/);
    await request(app).post("/api/track").send({ orderNo, phone: "9123456789" }).expect(404);
    // Typed in lower case, it still finds the order.
    await request(app).post("/api/track").send({ orderNo: ` ${orderNo.toLowerCase()} `, phone: "98765 43210" }).expect(200);
  });
});

describe("reviews", () => {
  it("requires a paid purchase, allows one review, and reports the average", async () => {
    const review = { rating: 4, title: "Soft", body: "Lovely soft fabric, washes well." };
    await agents[4].post(`/api/products/${SLUG}/reviews`).send(review).expect(403);

    // Customer 3 paid in the webhook tests.
    await agents[2].post(`/api/products/${SLUG}/reviews`).send({ ...review, body: "<script>x</script> great" }).expect(400);
    await agents[2].post(`/api/products/${SLUG}/reviews`).send({ ...review, rating: 6 }).expect(400);
    const created = await agents[2].post(`/api/products/${SLUG}/reviews`).send(review).expect(201);
    expect(created.body.review).toMatchObject({ rating: 4, author: "Test" });
    await agents[2].post(`/api/products/${SLUG}/reviews`).send(review).expect(409);

    const list = await request(app).get(`/api/products/${SLUG}/reviews`).expect(200);
    expect(list.body).toMatchObject({ avgRating: 4, reviewCount: 1, total: 1, page: 1 });
    const product = await request(app).get(`/api/products/${SLUG}`).expect(200);
    expect(product.body).toMatchObject({ avgRating: 4, reviewCount: 1 });
    const listing = await request(app).get("/api/products").query({ q: "Phase3 Test Romper" }).expect(200);
    expect(listing.body.items.find((p: { slug: string }) => p.slug === SLUG)).toMatchObject({ avgRating: 4, reviewCount: 1 });
  });
});

describe("checkout quote rate limit", () => {
  it("returns 429 after 30 quotes in 10 minutes for one customer", async () => {
    quoteLimiter.reset();
    const agent = await loginCustomer(app, testPhone(4, 50));
    for (let i = 0; i < 30; i++) expect((await agent.post("/api/checkout/quote").send({})).status).not.toBe(429);
    const res = await agent.post("/api/checkout/quote").send({});
    expect(res.status).toBe(429);
    expect(res.body.retryAfterSeconds).toBeGreaterThan(0);
  });
});
