import { randomBytes } from "node:crypto";
import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { cleanupTestCustomers, testPhone } from "../../test/helpers.js";
import { loginIpLimiter } from "../admin/routes.js";
import { otpPhoneLimiter, verifyIpLimiter, otpIpLimiter } from "../auth/routes.js";
import { signWebhook } from "../payments/cashfree.js";
import { failureGuard, normalisePath, resetLowPriority, targetFromRoute } from "./capture.js";
import { cleanupActivity, flushActivity } from "./log.js";

const originalKey = process.env.SETTINGS_ENCRYPTION_KEY;
process.env.SETTINGS_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

const app = createApp();
const GROUP = 0;
const UA = "act-test-agent";
const password = "act-test-password";
const SECRET = "act-webhook-secret";
let ownerId = 0;

const settle = async () => {
  // "finish" fires on the server side; give it a tick, then write the queued rows.
  await new Promise((r) => setTimeout(r, 30));
  await flushActivity();
};

const rows = () => prisma.activityLog.findMany({ where: { userAgent: UA }, orderBy: { id: "asc" } });

function agent() {
  return request.agent(app).set("User-Agent", UA);
}

async function login(username: string) {
  loginIpLimiter.reset();
  const a = agent();
  await a.post("/api/admin/auth/login").send({ username, password }).expect(200);
  return a;
}

async function cleanup() {
  await prisma.activityLog.deleteMany({ where: { OR: [{ userAgent: UA }, { targetId: { startsWith: "act-" } }] } });
  await cleanupTestCustomers(GROUP);
  await prisma.user.deleteMany({ where: { username: { startsWith: "act-" } } });
}

beforeAll(async () => {
  await cleanup();
  const passwordHash = await argon2.hash(password);
  ownerId = (await prisma.user.create({ data: { username: "act-owner", name: "act Owner", role: "OWNER", passwordHash } })).id;
  await prisma.user.create({ data: { username: "act-dev", name: "act Dev", role: "DEVELOPER", passwordHash } });
  await prisma.user.create({ data: { username: "act-staff", name: "act Staff", role: "STAFF", passwordHash } });
  await prisma.user.create({ data: { username: "act-store", name: "act Store", role: "STORE_STAFF", passwordHash } });
  failureGuard.reset();
  resetLowPriority();
});

afterAll(async () => {
  await flushActivity();
  await cleanup();
  if (originalKey === undefined) delete process.env.SETTINGS_ENCRYPTION_KEY;
  else process.env.SETTINGS_ENCRYPTION_KEY = originalKey;
});

describe("route helpers", () => {
  it("normalises raw ids out of unmatched paths", () => {
    expect(normalisePath("/api/admin/orders/BB-2026-000123/status")).toBe("/api/admin/orders/:orderNo/status");
    expect(normalisePath("/api/admin/orders/BBW26-00001/status")).toBe("/api/admin/orders/:orderNo/status");
    expect(normalisePath("/api/admin/pos/sales/POSB2-00012/receipt")).toBe("/api/admin/pos/sales/:orderNo/receipt");
    expect(normalisePath("/api/admin/products/42/")).toBe("/api/admin/products/:id");
  });
  it("takes the target from the first route param", () => {
    expect(targetFromRoute("/api/admin/orders/:orderNo/status", { orderNo: "BB-1" })).toEqual({ type: "Order", id: "BB-1" });
    expect(targetFromRoute("/api/admin/ops/customers/:id/notes/:noteId", { id: "7", noteId: "9" })).toEqual({
      type: "Customer",
      id: "7",
    });
    expect(targetFromRoute("/api/admin/pos/sales", {})).toBeNull();
  });
});

describe("activity capture", () => {
  it("records a staff login with actor and app, never the password", async () => {
    await login("act-owner");
    await settle();
    const [row] = await rows();
    expect(row).toMatchObject({
      actorType: "STAFF",
      actorId: ownerId,
      actorName: "act Owner",
      actorRole: "OWNER",
      method: "POST",
      route: "/api/admin/auth/login",
      category: "auth",
      status: 200,
      ok: true,
      summary: "act Owner signed in to API",
    });
    expect(JSON.stringify(await rows())).not.toContain(password);
  });

  it("records the app from the Host header", async () => {
    const old = process.env.POS_DOMAIN;
    process.env.POS_DOMAIN = "pos.act.test";
    try {
      loginIpLimiter.reset();
      await agent().post("/api/admin/auth/login").set("Host", "pos.act.test").send({ username: "act-staff", password }).expect(200);
      await settle();
      const row = (await rows()).at(-1)!;
      expect(row).toMatchObject({ app: "pos", summary: "act Staff signed in to POS" });
    } finally {
      if (old === undefined) delete process.env.POS_DOMAIN;
      else process.env.POS_DOMAIN = old;
    }
  });

  it("records an admin mutation with the route pattern, target and status summary", async () => {
    const owner = await login("act-owner");
    await owner.post("/api/admin/orders/act-NOPE-1/status").send({ status: "SHIPPED", trackingNo: "x" });
    await settle();
    const row = (await rows()).at(-1)!;
    expect(row.route).toBe("/api/admin/orders/:orderNo/status");
    expect(row.targetType).toBe("Order");
    expect(row.targetId).toBe("act-NOPE-1");
    expect(row.summary).toContain("act Owner marked order act-NOPE-1 as Shipped");
  });

  it("records a settings save with field names only", async () => {
    // Service settings are DEVELOPER only.
    const owner = await login("act-dev");
    const value = "Act Secret Sender <act-value@boonbaby.test>";
    await owner.put("/api/admin/ops/settings").send({ currentPassword: password, values: { "smtp.from": value } }).expect(200);
    await owner.put("/api/admin/ops/settings").send({ currentPassword: password, values: { "smtp.from": null } }).expect(200);
    await settle();
    const saves = (await rows()).filter((r) => r.route === "/api/admin/ops/settings");
    expect(saves).toHaveLength(2);
    expect(saves[0]).toMatchObject({ category: "settings", severity: "SECURITY", fields: ["smtp.from"] });
    const all = JSON.stringify(await rows());
    expect(all).not.toContain("act-value@boonbaby.test");
    expect(all).not.toContain(password);
  });

  it("records failed logins as security events", async () => {
    loginIpLimiter.reset();
    await agent().post("/api/admin/auth/login").send({ username: "act-owner", password: "wrong-act-pass" }).expect(401);
    await settle();
    const row = (await rows()).at(-1)!;
    expect(row).toMatchObject({ actorType: "ANONYMOUS", status: 401, ok: false, severity: "SECURITY" });
    expect(row.summary).toMatch(/^Failed staff sign-in/);
    expect(JSON.stringify(row)).not.toContain("wrong-act-pass");
  });

  it("records a customer OTP login without the OTP or phone", async () => {
    otpIpLimiter.reset();
    otpPhoneLimiter.reset();
    verifyIpLimiter.reset();
    const phone = testPhone(GROUP, 1);
    const a = agent();
    await a.post("/api/auth/request-otp").send({ name: "act Meera", phone }).expect(202);
    const { otp } = await prisma.otpRequest.findFirstOrThrow({ where: { phone } });
    await a.post("/api/auth/verify-otp").send({ phone, otp }).expect(200);
    await settle();
    const row = (await rows()).at(-1)!;
    const customer = await prisma.customer.findUniqueOrThrow({ where: { phone } });
    expect(row).toMatchObject({
      actorType: "CUSTOMER",
      customerId: customer.id,
      actorName: "act Meera",
      route: "/api/auth/verify-otp",
      summary: "act Meera signed in to the shop",
    });
    const all = JSON.stringify(await rows());
    expect(all).not.toContain(otp);
    expect(all).not.toContain(phone);
  });

  it("does not record GET requests", async () => {
    const owner = await login("act-owner");
    await settle();
    const before = (await rows()).length;
    await owner.get("/api/admin/auth/me").expect(200);
    await owner.get("/api/admin/activity").expect(200);
    await settle();
    expect((await rows()).length).toBe(before);
  });

  it("records a Cashfree webhook as a system event", async () => {
    const old = { id: process.env.CASHFREE_APP_ID, key: process.env.CASHFREE_SECRET_KEY };
    process.env.CASHFREE_APP_ID = "act-app";
    process.env.CASHFREE_SECRET_KEY = SECRET;
    try {
      const raw = JSON.stringify({
        data: {
          order: { order_id: "act-WH-1", order_amount: 10, order_currency: "INR" },
          payment: { cf_payment_id: 1, payment_status: "SUCCESS", payment_amount: 10 },
        },
        event_time: new Date().toISOString(),
        type: "PAYMENT_SUCCESS_WEBHOOK",
      });
      const ts = String(Date.now());
      await request(app)
        .post("/api/payments/cashfree/webhook")
        .set("content-type", "application/json")
        .set("x-webhook-timestamp", ts)
        .set("x-webhook-signature", signWebhook(ts, raw, SECRET))
        .send(raw)
        .expect(200);
      await settle();
      const row = await prisma.activityLog.findFirstOrThrow({ where: { targetId: "act-WH-1" } });
      expect(row).toMatchObject({ actorType: "SYSTEM", app: "system", category: "payments", targetType: "Order" });
      expect(row.summary).toContain("Cashfree reported payment success for act-WH-1");
    } finally {
      await prisma.processedWebhook.deleteMany({ where: { provider: "CASHFREE", createdAt: { gte: new Date(Date.now() - 60_000) } } });
      for (const [k, v] of [["CASHFREE_APP_ID", old.id], ["CASHFREE_SECRET_KEY", old.key]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});

describe("activity API", () => {
  it("is OWNER/DEVELOPER only", async () => {
    for (const u of ["act-staff", "act-store"]) {
      const a = await login(u);
      await a.get("/api/admin/activity").expect(403);
      await a.get("/api/admin/activity/export.csv").expect(403);
    }
    await agent().get("/api/admin/activity").expect(401);
  });

  it("summarises a refused read as an attempt to open, not an update", async () => {
    const staff = await login("act-staff");
    await staff.get("/api/admin/activity").expect(403);
    await settle();
    const row = (await rows()).filter((r) => r.method === "GET" && r.status === 403).at(-1)!;
    expect(row).toMatchObject({ ok: false, severity: "SECURITY" });
    expect(row.summary).toMatch(/ tried to open activity \(access denied\)$/);
    expect(row.summary).not.toMatch(/^Failed|updated/);
  });

  it("filters, paginates, counts KPIs and exports CSV", async () => {
    const owner = await login("act-owner");
    await settle();
    const page1 = await owner.get("/api/admin/activity").query({ range: "today", q: "act Owner", pageSize: 2 }).expect(200);
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.total).toBeGreaterThanOrEqual(3);
    const page2 = await owner.get("/api/admin/activity").query({ range: "today", q: "act Owner", pageSize: 2, page: 2 });
    expect(page2.body.items[0].id).toBeLessThan(page1.body.items[1].id);

    const failed = await owner.get("/api/admin/activity").query({ range: "today", kpi: "failedLogins", q: "staff sign-in" });
    expect(failed.body.items.length).toBeGreaterThanOrEqual(1);
    expect(failed.body.items.every((r: { ok: boolean }) => !r.ok)).toBe(true);

    const staffOnly = await owner.get("/api/admin/activity").query({ actor: `staff:${ownerId}`, category: "auth" });
    expect(staffOnly.body.items.every((r: { actorId: number }) => r.actorId === ownerId)).toBe(true);

    await owner.get("/api/admin/activity").query({ app: "nope" }).expect(400);

    const kpis = await owner.get("/api/admin/activity/kpis").query({ range: "today" }).expect(200);
    expect(kpis.body.staffLogins).toBeGreaterThanOrEqual(1);
    expect(kpis.body.failedLogins).toBeGreaterThanOrEqual(1);

    const newest = page1.body.items[0].id as number;
    const fresh = await owner.get("/api/admin/activity/new-count").query({ range: "today", afterId: newest - 1, q: "act Owner" });
    expect(fresh.body.count).toBeGreaterThanOrEqual(1);

    const csv = await owner.get("/api/admin/activity/export.csv").query({ range: "today", q: "act Owner" }).expect(200);
    expect(csv.headers["content-type"]).toMatch(/text\/csv/);
    expect(csv.text.split("\r\n")[0]).toMatch(/^Time \(UTC\),Actor type,Actor/);
    expect(csv.text).toContain("act Owner signed in");
  });
});

describe("retention", () => {
  it("deletes rows older than 180 days and keeps newer ones", async () => {
    const day = 86_400_000;
    const base = { actorType: "SYSTEM" as const, app: "system", method: "JOB", route: "act", category: "other", status: 200, ok: true, summary: "act old", userAgent: UA };
    const old = await prisma.activityLog.create({ data: { ...base, createdAt: new Date(Date.now() - 181 * day) } });
    const recent = await prisma.activityLog.create({ data: { ...base, createdAt: new Date(Date.now() - 179 * day) } });
    expect(await cleanupActivity()).toBeGreaterThanOrEqual(1);
    expect(await prisma.activityLog.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await prisma.activityLog.findUnique({ where: { id: recent.id } })).not.toBeNull();
    await flushActivity();
  });
});
