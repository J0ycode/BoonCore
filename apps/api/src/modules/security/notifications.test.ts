import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { cleanupTestCustomers, testPhone } from "../../test/helpers.js";
import { loginIpLimiter } from "../admin/routes.js";
import { signWebhook } from "../payments/cashfree.js";
import { notifyPosSale } from "./notify.js";
import { flushPushSummaries, pushRateGuard, sendPush } from "./push.js";

const webpush = vi.hoisted(() => ({ sendNotification: vi.fn() }));
vi.mock("web-push", () => ({ default: webpush }));

const app = createApp();
const SECRET = "test-cashfree-secret-notify";
const password = "notify-test-password";
const dev = "notify-test-dev";
const owner = "notify-test-owner";
const cashier = "notify-test-cashier";
const devEndpoint = "https://fcm.googleapis.com/fcm/send/notify-test-dev";
const ownerEndpoint = "https://fcm.googleapis.com/fcm/send/notify-test-owner";
const keys = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };
const LOCATION_CODE = "NOTIFY-T";
const GROUP = 8;

let devId: number;
let ownerId: number;
let cashierId: number;

async function login(username: string) {
  loginIpLimiter.reset();
  const agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
  return agent;
}

async function cleanup() {
  await prisma.securityAlert.deleteMany({
    where: { OR: [{ summary: { contains: "NTEST" } }, { summary: { contains: "Notify Test" } }, { loginId: { startsWith: "notify-test-" } }] },
  });
  await prisma.pushSubscription.deleteMany({ where: { endpoint: { contains: "notify-test-" } } });
  await cleanupTestCustomers(GROUP);
  await prisma.location.deleteMany({ where: { code: LOCATION_CODE } });
  await prisma.user.deleteMany({ where: { username: { in: [dev, owner, cashier] } } });
}

const pushedTo = (endpoint: string) =>
  webpush.sendNotification.mock.calls.filter(([sub]) => sub.endpoint === endpoint).map(([, body]) => JSON.parse(body));

beforeAll(async () => {
  await cleanup();
  const passwordHash = await argon2.hash(password);
  devId = (await prisma.user.create({ data: { username: dev, name: "Notify Test Dev", role: "DEVELOPER", passwordHash } })).id;
  ownerId = (await prisma.user.create({ data: { username: owner, name: "Notify Test Owner", role: "OWNER", passwordHash } })).id;
  cashierId = (await prisma.user.create({ data: { username: cashier, name: "Notify Test Cashier", role: "STAFF", passwordHash } })).id;
  process.env.WEB_PUSH_VAPID_PUBLIC_KEY = "BPublicKeyForTests";
  process.env.WEB_PUSH_VAPID_PRIVATE_KEY = "private-key-for-tests";
  process.env.CASHFREE_APP_ID = "test-app-id";
  process.env.CASHFREE_SECRET_KEY = SECRET;
  process.env.CASHFREE_ENV = "sandbox";
});
beforeEach(async () => {
  pushRateGuard.reset();
  webpush.sendNotification.mockReset();
  webpush.sendNotification.mockResolvedValue({ statusCode: 201 });
  await prisma.pushSubscription.deleteMany({ where: { endpoint: { contains: "notify-test-" } } });
  await prisma.pushSubscription.create({ data: { userId: devId, endpoint: devEndpoint, ...keys, deviceClass: "MOBILE" } });
  await prisma.pushSubscription.create({
    data: { userId: ownerId, endpoint: ownerEndpoint, ...keys, categories: ["SALE", "LOGIN"], sessionExpiresAt: new Date(Date.now() + 3600_000) },
  });
});
afterAll(async () => {
  await cleanup();
  for (const k of ["WEB_PUSH_VAPID_PUBLIC_KEY", "WEB_PUSH_VAPID_PRIVATE_KEY", "CASHFREE_APP_ID", "CASHFREE_SECRET_KEY", "CASHFREE_ENV"]) delete process.env[k];
  await prisma.$disconnect();
});

describe("sign-in notifications", () => {
  it("tell the owner and developer about a staff sign-in, never the person who signed in", async () => {
    await login(cashier);
    await vi.waitFor(() => expect(pushedTo(ownerEndpoint)).toHaveLength(1));
    await vi.waitFor(() => expect(pushedTo(devEndpoint)).toHaveLength(1));
    const [toOwner] = pushedTo(ownerEndpoint);
    expect(toOwner).toMatchObject({ title: "Boon Baby staff sign-in", tag: `login-user-${cashierId}` });
    expect(toOwner.body).toMatch(/^Notify Test Cashier \(Staff\) signed in to \w+ from .+ at .+ IST$/);
    expect(toOwner.url).toMatch(/\/dashboard\?category=auth$/);

    webpush.sendNotification.mockClear();
    const ownerAgent = await login(owner);
    await vi.waitFor(() => expect(pushedTo(devEndpoint)).toHaveLength(1));
    expect(pushedTo(ownerEndpoint)).toHaveLength(0);

    const list = (await ownerAgent.get("/api/admin/notifications").expect(200)).body;
    const summaries = list.items.map((i: { summary: string }) => i.summary);
    expect(summaries.some((s: string) => s.startsWith("Notify Test Cashier"))).toBe(true);
    expect(summaries.some((s: string) => s.startsWith("Notify Test Owner"))).toBe(false);
  });
});

describe("owner visibility", () => {
  it("OWNER gets sales and sign-ins but never security alerts, in-app or pushed", async () => {
    loginIpLimiter.reset();
    for (let i = 0; i < 5; i += 1) await request(app).post("/api/admin/auth/login").send({ username: owner, password: "wrong" });
    await vi.waitFor(() => expect(pushedTo(devEndpoint).some((p) => p.title === "Boon Baby security alert")).toBe(true));
    expect(pushedTo(ownerEndpoint)).toHaveLength(0);

    const ownerAgent = await login(owner);
    const list = (await ownerAgent.get("/api/admin/notifications").expect(200)).body;
    expect(list.categories).toEqual(["SALE", "LOGIN", "APPROVAL", "DAY_CLOSE"]);
    expect(list.items.every((i: { category: string }) => i.category !== "SECURITY")).toBe(true);
    expect(list.unreadByCategory.SECURITY).toBeUndefined();
    expect((await ownerAgent.get("/api/admin/notifications?category=SECURITY").expect(200)).body.items).toEqual([]);
    expect((await ownerAgent.get("/api/admin/security/alerts")).status).toBe(403);

    // An owner cannot opt a device into security alerts.
    const saved = await ownerAgent.post("/api/admin/notifications/push/subscribe").send({ endpoint: ownerEndpoint, keys, categories: ["SALE", "SECURITY"] });
    expect(saved.body.categories).toEqual(["SALE"]);
  });

  it("keeps read state per user", async () => {
    const ownerAgent = await login(owner);
    const devAgent = await login(dev);
    const ownerList = (await ownerAgent.get("/api/admin/notifications?category=LOGIN").expect(200)).body;
    const item = ownerList.items.find((i: { readAt: string | null }) => !i.readAt);
    expect(item).toBeDefined();
    await ownerAgent.post(`/api/admin/notifications/${item.id}/read`).expect(204);
    const forDev = (await devAgent.get("/api/admin/notifications?category=LOGIN").expect(200)).body.items.find((i: { id: number }) => i.id === item.id);
    if (forDev) expect(forDev.readAt).toBeNull();
    await ownerAgent.post("/api/admin/notifications/read-all").expect(204);
    expect((await ownerAgent.get("/api/admin/notifications").expect(200)).body.unread).toBe(0);
    expect((await ownerAgent.post("/api/admin/notifications/999999999/read")).status).toBe(404);
  });
});

describe("device preferences", () => {
  it("only pushes the categories a device kept on", async () => {
    const ownerAgent = await login(owner);
    const state = (await ownerAgent.post("/api/admin/notifications/push/device").send({ endpoint: ownerEndpoint }).expect(200)).body;
    expect(state).toEqual({ available: ["SALE", "LOGIN", "APPROVAL", "DAY_CLOSE"], subscribed: true, categories: ["SALE", "LOGIN"], deviceClass: "DESKTOP" });
    await ownerAgent.put("/api/admin/notifications/push/device").send({ endpoint: ownerEndpoint, categories: ["SALE"] }).expect(200);
    webpush.sendNotification.mockClear();
    await login(cashier);
    await vi.waitFor(() => expect(pushedTo(devEndpoint)).toHaveLength(1));
    expect(pushedTo(ownerEndpoint)).toHaveLength(0);
    expect((await ownerAgent.put("/api/admin/notifications/push/device").send({ endpoint: "https://fcm.googleapis.com/fcm/send/notify-test-none", categories: [] })).status).toBe(404);
  });
});

describe("sale notifications", () => {
  it("report a POS sale with shop, total, payment and cashier, and no customer details", async () => {
    const location = await prisma.location.create({ data: { name: "Notify Test Shop", code: LOCATION_CODE, billPrefix: `T${LOCATION_CODE}`, type: "STORE" } });
    const customer = await prisma.customer.create({ data: { name: "Walk-in NTEST", phone: testPhone(GROUP, 1) } });
    const orderNo = "NTEST-POS-1";
    await prisma.order.create({
      data: {
        orderNo,
        customerId: customer.id,
        channel: "POS",
        status: "PAID",
        shipName: "Walk-in NTEST",
        shipPhone: testPhone(GROUP, 1),
        shipLine1: "Secret street",
        shipCity: "Kochi",
        shipState: "Kerala",
        shipPincode: "682001",
        subtotal: 129900,
        total: 129900,
        payments: { create: { providerOrderId: orderNo, amount: 129900, provider: "POS", status: "SUCCESS", method: "UPI" } },
        posSale: { create: { locationId: location.id, cashierId, cashierName: "Notify Test Cashier" } },
      },
    });
    expect(await notifyPosSale(orderNo)).toBe(true);
    expect(await notifyPosSale(orderNo)).toBe(false);
    const rows = await prisma.securityAlert.findMany({ where: { key: `sale-${orderNo}` } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ category: "SALE", kind: "pos-sale", actorUserId: cashierId });
    expect(rows[0].summary).toBe("NTEST-POS-1 at Notify Test Shop: ₹1,299, UPI, by Notify Test Cashier");
    expect(rows[0].summary).not.toContain(testPhone(GROUP, 1));
    expect(rows[0].summary).not.toContain("Secret street");
  });

  it("report a paid website order once, however often Cashfree retries the webhook", async () => {
    const customer = await prisma.customer.create({ data: { name: "Parent NTEST", phone: testPhone(GROUP, 2) } });
    const orderNo = "NTEST-WEB-1";
    await prisma.order.create({
      data: {
        orderNo,
        customerId: customer.id,
        shipName: "Parent NTEST",
        shipPhone: testPhone(GROUP, 2),
        shipLine1: "Secret lane",
        shipCity: "Thrissur",
        shipState: "Kerala",
        shipPincode: "680001",
        subtotal: 49900,
        total: 49900,
        payments: { create: { providerOrderId: orderNo, amount: 49900 } },
      },
    });
    const raw = JSON.stringify({
      data: {
        order: { order_id: orderNo, order_amount: 499, order_currency: "INR" },
        payment: { cf_payment_id: 5114910000099, payment_status: "SUCCESS", payment_amount: 499 },
      },
      event_time: new Date().toISOString(),
      type: "PAYMENT_SUCCESS_WEBHOOK",
    });
    const send = () => {
      const ts = String(Date.now());
      return request(app)
        .post("/api/payments/cashfree/webhook")
        .set("content-type", "application/json")
        .set("x-webhook-timestamp", ts)
        .set("x-webhook-signature", signWebhook(ts, raw, SECRET))
        .send(raw)
        .expect(200);
    };
    await send();
    await send();
    await send();
    await vi.waitFor(async () => expect(await prisma.securityAlert.count({ where: { key: `sale-${orderNo}` } })).toBe(1));
    const [row] = await prisma.securityAlert.findMany({ where: { key: `sale-${orderNo}` } });
    expect(row.summary).toBe("Website order NTEST-WEB-1 paid: ₹499, Thrissur");
    await vi.waitFor(() => expect(pushedTo(ownerEndpoint).filter((p) => p.tag === `sale-${orderNo}`)).toHaveLength(1));
    expect(pushedTo(devEndpoint).filter((p) => p.tag === `sale-${orderNo}`)).toHaveLength(1);
  });
});

describe("push rate guard", () => {
  it("sends 20 sales a minute to a device, then one summary of the rest", async () => {
    const payload = { title: "Boon Baby new sale", body: "NTEST sale", tag: "sale-x", url: "https://ops.test/dashboard" };
    for (let i = 0; i < 25; i += 1) await sendPush("SALE", { ...payload, tag: `sale-${i}` });
    expect(pushedTo(ownerEndpoint)).toHaveLength(20);
    webpush.sendNotification.mockClear();
    await flushPushSummaries(Date.now() + 61_000);
    const summaries = pushedTo(ownerEndpoint);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({ tag: "sale-summary", body: "5 new sales in the last minute" });
  });
});

describe("device classes", () => {
  const phone = "https://fcm.googleapis.com/fcm/send/notify-test-phone";
  const sale = { title: "Boon Baby new sale", body: "NTEST device sale", tag: "sale-device", url: "https://ops.test/dashboard" };

  it("a phone keeps notifications after sign-out; a computer loses its subscription", async () => {
    const ownerAgent = await login(owner);
    const saved = await ownerAgent.post("/api/admin/notifications/push/subscribe").send({ endpoint: phone, keys, deviceClass: "MOBILE" }).expect(200);
    expect(saved.body.deviceClass).toBe("MOBILE");
    expect((await ownerAgent.post("/api/admin/notifications/push/subscribe").send({ endpoint: phone, keys, deviceClass: "TABLET" })).status).toBe(400);
    await ownerAgent.post("/api/admin/auth/logout").send({ pushEndpoint: phone }).expect(204);
    expect(await prisma.pushSubscription.findUnique({ where: { endpoint: phone } })).not.toBeNull();
    await sendPush("SALE", sale);
    expect(pushedTo(phone)).toHaveLength(1);

    const desktopAgent = await login(owner);
    await desktopAgent.post("/api/admin/notifications/push/subscribe").send({ endpoint: ownerEndpoint, keys }).expect(200);
    const row = await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: ownerEndpoint } });
    expect(row).toMatchObject({ deviceClass: "DESKTOP" });
    expect(row.sessionExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 11 * 3600_000);
    await desktopAgent.post("/api/admin/auth/logout").send({ pushEndpoint: ownerEndpoint }).expect(204);
    expect(await prisma.pushSubscription.findUnique({ where: { endpoint: ownerEndpoint } })).toBeNull();
  });

  it("skips a computer whose session ended, and resumes after it signs in and pings", async () => {
    await prisma.pushSubscription.update({ where: { endpoint: ownerEndpoint }, data: { sessionExpiresAt: new Date(Date.now() - 1000) } });
    await sendPush("SALE", sale);
    expect(pushedTo(ownerEndpoint)).toHaveLength(0);
    expect(pushedTo(devEndpoint)).toHaveLength(1);
    expect(await prisma.pushSubscription.findUnique({ where: { endpoint: ownerEndpoint } })).not.toBeNull();

    const ownerAgent = await login(owner);
    const ping = await ownerAgent.put("/api/admin/notifications/push/device").send({ endpoint: ownerEndpoint }).expect(200);
    expect(ping.body).toEqual({ categories: ["SALE", "LOGIN"], deviceClass: "DESKTOP" });
    pushRateGuard.reset();
    await sendPush("SALE", { ...sale, tag: "sale-device-2" });
    expect(pushedTo(ownerEndpoint)).toHaveLength(1);
  });

  it("an owner phone never gets security alerts", async () => {
    await prisma.pushSubscription.create({ data: { userId: ownerId, endpoint: phone, ...keys, deviceClass: "MOBILE" } }).catch(() => undefined);
    await prisma.pushSubscription.update({ where: { endpoint: phone }, data: { userId: ownerId, categories: ["SALE", "LOGIN", "SECURITY"] } });
    await sendPush("SECURITY", { ...sale, title: "Boon Baby security alert", tag: "ip-x" });
    expect(pushedTo(phone)).toHaveLength(0);
    expect(pushedTo(devEndpoint)).toHaveLength(1);
  });

  it("turns off a device by its endpoint from a signed-out login page, revealing nothing", async () => {
    const forget = (body: unknown) => request(app).delete("/api/admin/notifications/push/subscribe-by-endpoint").send(body);
    await forget({ endpoint: ownerEndpoint }).expect(204);
    expect(await prisma.pushSubscription.findUnique({ where: { endpoint: ownerEndpoint } })).toBeNull();
    await forget({ endpoint: "https://fcm.googleapis.com/fcm/send/notify-test-unknown" }).expect(204);
    await forget({}).expect(204);
  });

  it("a password change or deactivation removes every device, phones included", async () => {
    await prisma.pushSubscription.create({ data: { userId: ownerId, endpoint: phone, ...keys, deviceClass: "MOBILE" } }).catch(() => undefined);
    const ownerAgent = await login(owner);
    await ownerAgent.post("/api/admin/auth/password").send({ currentPassword: password, newPassword: password }).expect(204);
    expect(await prisma.pushSubscription.count({ where: { userId: ownerId } })).toBe(0);

    const cashierPhone = "https://fcm.googleapis.com/fcm/send/notify-test-cashier";
    await prisma.pushSubscription.create({ data: { userId: cashierId, endpoint: cashierPhone, ...keys, deviceClass: "MOBILE" } });
    const devAgent = await login(dev);
    await devAgent.patch(`/api/admin/ops/staff/${cashierId}`).send({ active: false, currentPassword: password }).expect(200);
    expect(await prisma.pushSubscription.count({ where: { userId: cashierId } })).toBe(0);
    await devAgent.patch(`/api/admin/ops/staff/${cashierId}`).send({ active: true, currentPassword: password }).expect(200);
  });
});
