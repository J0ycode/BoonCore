import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { flushActivity } from "../activity/log.js";
import { loginIpLimiter } from "../admin/routes.js";
import { metrics } from "../dev/metrics.js";
import { widgetIpLimiter, widgetKeyLimiter } from "./routes.js";
import { hashWidgetToken } from "./service.js";

const app = createApp();
const password = "widget-test-password";
const URL = "/api/widget/today-sales";

async function cleanup() {
  await prisma.widgetToken.deleteMany({ where: { name: { startsWith: "widget-" } } });
  await prisma.location.deleteMany({ where: { code: { startsWith: "widget-" } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "widget-" } } });
}

async function login(username: string) {
  loginIpLimiter.reset();
  const agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
  return agent;
}

async function createKey(name: string) {
  const owner = await login("widget-owner");
  const res = await owner.post("/api/admin/ops/widget-keys").send({ name }).expect(201);
  return { id: res.body.key.id as number, token: res.body.token as string, owner };
}

beforeAll(async () => {
  await cleanup();
  const passwordHash = await argon2.hash(password);
  for (const role of ["OWNER", "DEVELOPER", "STAFF", "STORE_STAFF"] as const) {
    await prisma.user.create({ data: { username: `widget-${role.toLowerCase()}`, name: `Widget ${role}`, role, passwordHash } });
  }
  await prisma.location.create({ data: { name: "Widget Shop", code: "widget-a", type: "STORE" } });
  await prisma.location.create({ data: { name: "Widget Closed", code: "widget-closed", type: "STORE", active: false } });
  await prisma.location.create({ data: { name: "Widget Store", code: "widget-wh", type: "WAREHOUSE" } });
});

beforeEach(() => {
  widgetKeyLimiter.reset();
  widgetIpLimiter.reset();
});

afterAll(cleanup);

describe("widget today-sales", () => {
  it("rejects a missing key", async () => {
    const res = await request(app).get(URL).expect(401);
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("rejects a wrong key", async () => {
    await request(app).get(URL).set("Authorization", "Bearer bbw_not-a-real-key").expect(401);
    await request(app).get(URL).query({ key: "bbw_not-a-real-key" }).expect(401);
  });

  it("rejects a revoked key", async () => {
    const { id, token, owner } = await createKey("widget-revoked");
    await request(app).get(URL).set("Authorization", `Bearer ${token}`).expect(200);
    await owner.post(`/api/admin/ops/widget-keys/${id}/revoke`).expect(200);
    await request(app).get(URL).set("Authorization", `Bearer ${token}`).expect(401);
    const log = await prisma.auditLog.findFirst({ where: { action: "widget_key.revoke", targetId: String(id) } });
    expect(log).not.toBeNull();
  });

  it("rejects a key once its creator is deactivated, demoted or deleted", async () => {
    const passwordHash = await argon2.hash(password);
    const changes = [{ active: false }, { role: "STAFF" as const }, { deletedAt: new Date() }];
    for (const [i, data] of changes.entries()) {
      const username = `widget-creator-${i}`;
      await prisma.user.create({ data: { username, name: `Widget creator ${i}`, role: "OWNER", passwordHash } });
      const agent = await login(username);
      const res = await agent.post("/api/admin/ops/widget-keys").send({ name: `widget-creator-${i}` }).expect(201);
      const token = res.body.token as string;
      await request(app).get(URL).set("Authorization", `Bearer ${token}`).expect(200);
      await prisma.user.update({ where: { username }, data });
      await request(app).get(URL).set("Authorization", `Bearer ${token}`).expect(401);
    }
  });

  it("rejects a key whose creator is gone", async () => {
    const { id, token } = await createKey("widget-orphan");
    await prisma.widgetToken.update({ where: { id }, data: { createdById: null } });
    await request(app).get(URL).set("Authorization", `Bearer ${token}`).expect(401);
  });

  it("returns only the totals shape, by header or ?key=", async () => {
    const { id, token } = await createKey("widget-valid");
    const res = await request(app).get(URL).set("Authorization", `Bearer ${token}`).expect(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["set-cookie"]).toBeUndefined();
    const body = res.body;
    expect(Object.keys(body).sort()).toEqual(["currency", "date", "shops", "total", "updatedAt", "updatedText", "website"]);
    expect(body.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body.updatedText).toMatch(/^\d{2}:\d{2}$/);
    expect(body.currency).toBe("INR");
    const shop = body.shops.find((s: { code: string }) => s.code === "widget-a");
    expect(shop).toEqual({
      code: "widget-a",
      name: "Widget Shop",
      bills: 0,
      sales: 0,
      salesText: "₹0",
      returns: 0,
      returnsText: "₹0",
      net: 0,
      netText: "₹0",
    });
    const codes = body.shops.map((s: { code: string }) => s.code);
    expect(codes).not.toContain("widget-closed");
    expect(codes).not.toContain("widget-wh");
    expect(Object.keys(body.website).sort()).toEqual(["orders", "sales", "salesText"]);
    expect(Object.keys(body.total).sort()).toEqual(["net", "netText"]);
    expect(body.total.netText).toMatch(/^-?₹[\d,]+$/);

    const byQuery = await request(app).get(URL).query({ key: token, date: "yesterday" }).expect(200);
    expect(byQuery.body.date < body.date).toBe(true);
    const row = await prisma.widgetToken.findUniqueOrThrow({ where: { id } });
    expect(row.lastUsedAt).not.toBeNull();
  });

  it("rate limits each key to 60 a minute", async () => {
    const { token } = await createKey("widget-limit");
    widgetKeyLimiter.reset();
    for (let i = 0; i < 60; i++) await request(app).get(URL).set("Authorization", `Bearer ${token}`).expect(200);
    await request(app).get(URL).set("Authorization", `Bearer ${token}`).expect(429);
  }, 60_000);
});

describe("widget key redaction in our request logs", () => {
  it("keeps ?key= out of the API metrics and the activity log", async () => {
    const { token } = await createKey("widget-logs");
    const wrong = "bbw_wrong-key-for-log-test";
    const record = vi.spyOn(metrics, "record");
    const since = new Date();
    try {
      await request(app).get(URL).query({ key: token }).expect(200);
      await request(app).get(URL).query({ key: wrong }).expect(401);
      const routes = record.mock.calls.map((c) => c[2]);
      expect(routes).toContain("/api/widget/today-sales");
      for (const route of routes) expect(route).not.toContain("key=");
    } finally {
      record.mockRestore();
    }
    await flushActivity();
    // Widget reads are not activity; whatever was recorded meanwhile must not hold the key either.
    const rows = await prisma.activityLog.findMany({ where: { createdAt: { gte: since } } });
    const logged = JSON.stringify(rows);
    expect(logged).not.toContain(token);
    expect(logged).not.toContain(wrong);
    expect(logged).not.toContain("key=");
  });
});

describe("ops widget keys", () => {
  it("is refused to roles other than OWNER and DEVELOPER", async () => {
    for (const username of ["widget-staff", "widget-store_staff"]) {
      const agent = await login(username);
      await agent.get("/api/admin/ops/widget-keys").expect(403);
      await agent.post("/api/admin/ops/widget-keys").send({ name: "widget-nope" }).expect(403);
    }
    const dev = await login("widget-developer");
    await dev.get("/api/admin/ops/widget-keys").expect(200);
  });

  it("shows the key only once and stores only its hash", async () => {
    const { id, token, owner } = await createKey("widget-once");
    expect(token).toMatch(/^bbw_[\w-]{43}$/);
    const row = await prisma.widgetToken.findUniqueOrThrow({ where: { id } });
    expect(row.tokenHash).toBe(hashWidgetToken(token));
    expect(row.tokenHash).not.toContain(token);
    const list = await owner.get("/api/admin/ops/widget-keys").expect(200);
    expect(JSON.stringify(list.body)).not.toContain(token);
    expect(JSON.stringify(list.body)).not.toContain(row.tokenHash);
    const item = list.body.items.find((k: { id: number }) => k.id === id);
    expect(item).toMatchObject({ name: "widget-once", revokedAt: null, createdByName: "Widget OWNER" });
    const log = await prisma.auditLog.findFirst({ where: { action: "widget_key.create", targetId: String(id) } });
    expect(log).not.toBeNull();
  });
});
