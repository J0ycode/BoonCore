import argon2 from "argon2";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";
import { resetLoginAlerts, UNKNOWN_LOGIN_ID } from "./alerts.js";
import { isPushEndpoint, pushRateGuard, sendPush } from "./push.js";

const webpush = vi.hoisted(() => ({ sendNotification: vi.fn() }));
vi.mock("web-push", () => ({ default: webpush }));

process.env.TRUST_PROXY = "1";
const app = createApp();
delete process.env.TRUST_PROXY;

const password = "sec-test-password";
const dev = "sec-test-dev";
const owner = "sec-test-owner";
const unknownId = "sec-test-nobody-xyz";
const endpoint = (n: number) => `https://fcm.googleapis.com/fcm/send/sec-test-${n}`;
const keys = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };
const testIp = (n: number) => `198.51.100.${n}`;

const fail = (username: string, ip: string) =>
  request(app).post("/api/admin/auth/login").set("X-Forwarded-For", ip).send({ username, password: "wrong-password" });

async function login(username: string) {
  const agent = request.agent(app);
  await agent.post("/api/admin/auth/login").set("X-Forwarded-For", testIp(250)).send({ username, password }).expect(200);
  return agent;
}

async function cleanup() {
  await prisma.securityAlert.deleteMany({ where: { OR: [{ ip: { startsWith: "198.51.100." } }, { loginId: { in: [dev, owner] } }] } });
  await prisma.pushSubscription.deleteMany({ where: { endpoint: { contains: "sec-test-" } } });
  await prisma.user.deleteMany({ where: { username: { in: [dev, owner] } } });
}

const setKeys = () => {
  process.env.WEB_PUSH_VAPID_PUBLIC_KEY = "BPublicKeyForTests";
  process.env.WEB_PUSH_VAPID_PRIVATE_KEY = "private-key-for-tests";
  process.env.WEB_PUSH_SUBJECT = "mailto:security@boonbaby.test";
};
const clearKeys = () => {
  delete process.env.WEB_PUSH_VAPID_PUBLIC_KEY;
  delete process.env.WEB_PUSH_VAPID_PRIVATE_KEY;
  delete process.env.WEB_PUSH_SUBJECT;
};

beforeAll(async () => {
  await cleanup();
  const passwordHash = await argon2.hash(password);
  await prisma.user.create({ data: { username: dev, name: "Sec Dev", role: "DEVELOPER", passwordHash } });
  await prisma.user.create({ data: { username: owner, name: "Sec Owner", role: "OWNER", passwordHash } });
});
beforeEach(() => {
  loginIpLimiter.reset();
  resetLoginAlerts();
  pushRateGuard.reset();
  webpush.sendNotification.mockReset();
  clearKeys();
});
afterEach(clearKeys);
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

const alertsFor = (where: { loginId?: string | null; ip?: string; kind?: string }) =>
  prisma.securityAlert.findMany({ where, orderBy: { id: "asc" } });

describe("staff login limits", () => {
  it("never locks a login ID: 10 wrong passwords, then the right one signs in", async () => {
    for (let i = 0; i < 10; i += 1) expect((await fail(dev, testIp(1))).status).toBe(401);
    const res = await request(app).post("/api/admin/auth/login").set("X-Forwarded-For", testIp(1)).send({ username: dev, password });
    expect(res.status).toBe(200);
  });

  it("brakes an IP after more than 30 failures in a minute with a generic 429", async () => {
    for (let i = 0; i < 31; i += 1) expect((await fail(unknownId, testIp(2))).status).toBe(401);
    const blocked = await request(app).post("/api/admin/auth/login").set("X-Forwarded-For", testIp(2)).send({ username: dev, password });
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: "Please wait a moment and try again" });
    // Other addresses are unaffected.
    expect((await request(app).post("/api/admin/auth/login").set("X-Forwarded-For", testIp(3)).send({ username: dev, password })).status).toBe(200);
  });
});

describe("failed-login alerts", () => {
  it("alerts once after 5 failures for an existing login ID, again only after 5 more", async () => {
    for (let i = 0; i < 4; i += 1) await fail(dev, testIp(10));
    expect(await alertsFor({ loginId: dev, ip: testIp(10), kind: "login-id" })).toHaveLength(0);
    await fail(dev, testIp(10));
    const [first] = await alertsFor({ loginId: dev, ip: testIp(10), kind: "login-id" });
    expect(first).toMatchObject({ category: "SECURITY", failures: 5, ip: testIp(10), loginId: dev });
    expect(first.summary).toContain(`login ID "${dev}"`);
    expect(first.summary).toContain(testIp(10));
    expect(first.summary).toMatch(/IST$/);
    expect(first.summary).not.toContain("wrong-password");
    for (let i = 0; i < 4; i += 1) await fail(dev, testIp(10));
    expect(await alertsFor({ loginId: dev, ip: testIp(10), kind: "login-id" })).toHaveLength(1);
    await fail(dev, testIp(10));
    expect((await alertsFor({ loginId: dev, ip: testIp(10), kind: "login-id" })).map((a) => a.failures)).toEqual([5, 10]);
  });

  it("never stores a login ID that matches no account", async () => {
    for (let i = 0; i < 5; i += 1) await fail(unknownId, testIp(11));
    const [alert] = await alertsFor({ ip: testIp(11), kind: "login-id" });
    expect(alert).toMatchObject({ loginId: null, key: "login-unknown", failures: 5 });
    expect(alert.summary).toContain(UNKNOWN_LOGIN_ID);
    expect(JSON.stringify(alert)).not.toContain(unknownId);
  });

  it("alerts after 20 failures from one IP across login IDs", async () => {
    for (let i = 0; i < 19; i += 1) await fail(`sec-test-guess-${i}`, testIp(12));
    expect(await alertsFor({ ip: testIp(12), kind: "ip" })).toHaveLength(0);
    await fail("sec-test-guess-last", testIp(12));
    const [alert] = await alertsFor({ ip: testIp(12), kind: "ip" });
    expect(alert).toMatchObject({ failures: 20, key: `ip-${testIp(12)}` });
  });

  it("alert endpoints are DEVELOPER only and mark alerts read", async () => {
    for (let i = 0; i < 5; i += 1) await fail(dev, testIp(13));
    const [alert] = await alertsFor({ ip: testIp(13), kind: "login-id" });

    const ownerAgent = await login(owner);
    expect((await ownerAgent.get("/api/admin/security/alerts")).status).toBe(403);
    expect((await ownerAgent.post(`/api/admin/security/alerts/${alert.id}/read`)).status).toBe(403);
    expect((await ownerAgent.post("/api/admin/security/alerts/read-all")).status).toBe(403);

    const devAgent = await login(dev);
    const list = await devAgent.get("/api/admin/security/alerts").expect(200);
    expect(list.body.unread).toBeGreaterThanOrEqual(1);
    expect(list.body.alerts.length).toBeLessThanOrEqual(20);
    expect(list.body.alerts.some((a: { id: number }) => a.id === alert.id)).toBe(true);
    expect(list.body.opsUrl).toMatch(/\/dashboard\?severity=SECURITY$/);

    await devAgent.post(`/api/admin/security/alerts/${alert.id}/read`).expect(204);
    const devId = (await prisma.user.findUniqueOrThrow({ where: { username: dev } })).id;
    expect(await prisma.notificationRead.findUnique({ where: { alertId_userId: { alertId: alert.id, userId: devId } } })).not.toBeNull();
    expect((await devAgent.post("/api/admin/security/alerts/999999999/read")).status).toBe(404);
    await devAgent.post("/api/admin/security/alerts/read-all").expect(204);
    expect((await devAgent.get("/api/admin/security/alerts")).body.unread).toBe(0);
  });
});

describe("web push", () => {
  it("is skipped without VAPID keys", async () => {
    const devUser = await prisma.user.findUniqueOrThrow({ where: { username: dev } });
    await prisma.pushSubscription.create({ data: { userId: devUser.id, endpoint: endpoint(20), ...keys } });
    const result = await sendPush("SECURITY", { title: "t", body: "b", tag: "x", url: "https://ops.test/dashboard" });
    expect(result).toEqual({ sent: 0, removed: 0, held: 0, skipped: true });
    expect(webpush.sendNotification).not.toHaveBeenCalled();
  });

  it("sends the alert to developer devices when keys are set and drops 410 subscriptions", async () => {
    setKeys();
    const devUser = await prisma.user.findUniqueOrThrow({ where: { username: dev } });
    await prisma.pushSubscription.upsert({ where: { endpoint: endpoint(20) }, update: { deviceClass: "MOBILE" }, create: { userId: devUser.id, endpoint: endpoint(20), ...keys, deviceClass: "MOBILE" } });
    await prisma.pushSubscription.create({ data: { userId: devUser.id, endpoint: endpoint(21), ...keys, deviceClass: "MOBILE" } });
    webpush.sendNotification.mockImplementation(async (sub: { endpoint: string }) => {
      if (sub.endpoint === endpoint(21)) throw Object.assign(new Error("gone"), { statusCode: 410 });
      return { statusCode: 201 };
    });

    for (let i = 0; i < 5; i += 1) await fail(dev, testIp(30));
    await vi.waitFor(async () => {
      expect(await prisma.pushSubscription.findUnique({ where: { endpoint: endpoint(21) } })).toBeNull();
    });
    const toDevice = webpush.sendNotification.mock.calls.find(([sub]) => sub.endpoint === endpoint(20));
    expect(toDevice).toBeDefined();
    const [sub, body, options] = toDevice!;
    expect(sub).toEqual({ endpoint: endpoint(20), keys });
    const payload = JSON.parse(body);
    expect(payload).toMatchObject({ title: "Boon Baby security alert", tag: `login-${dev}` });
    expect(payload.body).toContain("5 failed sign-ins");
    expect(payload.body).toContain(testIp(30));
    expect(payload.url).toMatch(/\/dashboard\?severity=SECURITY$/);
    expect(body).not.toContain("wrong-password");
    expect(options.vapidDetails).toEqual({ subject: "mailto:security@boonbaby.test", publicKey: "BPublicKeyForTests", privateKey: "private-key-for-tests" });
    expect((await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: endpoint(20) } })).lastUsedAt).not.toBeNull();
  });

  it("only accepts https endpoints of known push services", () => {
    expect(isPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
    expect(isPushEndpoint("https://wns2-par02p.notify.windows.com/w/?token=abc")).toBe(true);
    expect(isPushEndpoint("https://web.push.apple.com/abc")).toBe(true);
    expect(isPushEndpoint("http://fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isPushEndpoint("https://fcm.googleapis.com.evil.test/abc")).toBe(false);
    expect(isPushEndpoint("https://fcm.googleapis.com:8443/abc")).toBe(false);
    expect(isPushEndpoint("https://169.254.169.254/latest")).toBe(false);
    expect(isPushEndpoint("not a url")).toBe(false);
  });

  it("subscribes with validation, caps devices at 10, unsubscribes and forgets the device on sign-out", async () => {
    const devAgent = await login(dev);
    expect((await devAgent.get("/api/admin/notifications/push/public-key")).body).toEqual({ publicKey: null });
    expect((await devAgent.post("/api/admin/notifications/push/subscribe").send({ endpoint: endpoint(40), keys })).status).toBe(503);

    setKeys();
    expect((await devAgent.get("/api/admin/notifications/push/public-key")).body).toEqual({ publicKey: "BPublicKeyForTests" });
    const subscribe = (body: unknown) => devAgent.post("/api/admin/notifications/push/subscribe").send(body);
    expect((await subscribe({ endpoint: "http://fcm.googleapis.com/fcm/send/sec-test-x", keys })).status).toBe(400);
    expect((await subscribe({ endpoint: "https://evil.test/sec-test-x", keys })).status).toBe(400);
    expect((await subscribe({ endpoint: endpoint(40), keys: { p256dh: "short", auth: keys.auth } })).status).toBe(400);
    expect((await subscribe({ endpoint: endpoint(40) })).status).toBe(400);

    const devUser = await prisma.user.findUniqueOrThrow({ where: { username: dev } });
    await prisma.pushSubscription.deleteMany({ where: { userId: devUser.id } });
    for (let n = 41; n <= 52; n += 1) expect((await subscribe({ endpoint: endpoint(n), keys })).status).toBe(200);
    const kept = await prisma.pushSubscription.findMany({ where: { userId: devUser.id }, select: { endpoint: true } });
    expect(kept).toHaveLength(10);
    expect(kept.map((k) => k.endpoint)).toContain(endpoint(52));

    await devAgent.delete("/api/admin/notifications/push/subscribe").send({ endpoint: endpoint(52) }).expect(204);
    expect(await prisma.pushSubscription.findUnique({ where: { endpoint: endpoint(52) } })).toBeNull();

    await devAgent.post("/api/admin/auth/logout").send({ pushEndpoint: endpoint(51) }).expect(204);
    expect(await prisma.pushSubscription.findUnique({ where: { endpoint: endpoint(51) } })).toBeNull();
    expect(await prisma.pushSubscription.count({ where: { userId: devUser.id } })).toBe(8);
  });
});
