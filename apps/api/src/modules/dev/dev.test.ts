import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import type { StaffRole } from "../../generated/prisma/enums.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";
import { detectApp } from "./apps.js";
import { MetricsAggregator, metrics } from "./metrics.js";
import { rumLimiter } from "./rum.js";

const app = createApp();
const password = "dev-test-password";
const users: Record<string, StaffRole> = {
  "dev-owner": "OWNER",
  "dev-developer": "DEVELOPER",
  "dev-store-staff": "STORE_STAFF",
  "dev-staff": "STAFF",
};

async function cleanup() {
  await prisma.rumSample.deleteMany({ where: { route: { startsWith: "/dev-" } } });
  await prisma.apiMetricMinute.deleteMany({ where: { route: { startsWith: "dev-" } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "dev-" } } });
}

async function login(username: string) {
  loginIpLimiter.reset();
  const agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
  return agent;
}

const beacon = (body: unknown) =>
  request(app).post("/api/rum").set("Content-Type", "text/plain;charset=UTF-8").send(JSON.stringify(body));

const sample = { metric: "LCP", value: 1834.2, rating: "good", route: "/dev-p/:slug", device: "mobile", connection: "4g", navType: "navigate" };

beforeAll(async () => {
  await cleanup();
  const passwordHash = await argon2.hash(password);
  for (const [username, role] of Object.entries(users)) {
    await prisma.user.create({ data: { username, name: username, role, passwordHash } });
  }
});

afterAll(async () => {
  await cleanup();
});

describe("POST /api/rum", () => {
  it("stores a text/plain beacon with the route pattern and no IP", async () => {
    rumLimiter.reset();
    await beacon(sample).expect(204);
    const row = await prisma.rumSample.findFirstOrThrow({ where: { route: "/dev-p/:slug" } });
    expect(row).toMatchObject({ app: "shop", metric: "LCP", value: 1834.2, device: "mobile", connection: "4g" });
    expect(Object.keys(row).sort()).toEqual(["app", "connection", "createdAt", "device", "id", "metric", "navType", "rating", "route", "value"]);
  });

  it("accepts application/json", async () => {
    rumLimiter.reset();
    await request(app).post("/api/rum").send({ ...sample, metric: "CLS", value: 0.04 }).expect(204);
  });

  it("rejects unknown metrics, raw URLs and out-of-range values", async () => {
    rumLimiter.reset();
    await beacon({ ...sample, metric: "FID" }).expect(400);
    await beacon({ ...sample, route: "/dev-p/blue-romper?utm=x" }).expect(400);
    await beacon({ ...sample, route: "https://example.com/dev-p/x" }).expect(400);
    await beacon({ ...sample, value: 10_000_000 }).expect(400);
    await beacon({ ...sample, extra: "field" }).expect(400);
    await request(app).post("/api/rum").set("Content-Type", "text/plain").send("{not json").expect(400);
  });

  it("stores the reporting app and rejects unknown apps", async () => {
    rumLimiter.reset();
    await beacon({ ...sample, app: "pos", route: "/dev-pos/sell" }).expect(204);
    expect(await prisma.rumSample.findFirstOrThrow({ where: { route: "/dev-pos/sell" } })).toMatchObject({ app: "pos" });
    await beacon({ ...sample, app: "crm" }).expect(400);
    await beacon({ ...sample, app: "other" }).expect(400);
  });

  it("rejects a body over 2 KB", async () => {
    rumLimiter.reset();
    await beacon({ ...sample, navType: "x".repeat(3000) }).expect(413);
  });
});

describe("/api/admin/dev access", () => {
  it("forbids OWNER, STORE_STAFF and STAFF", async () => {
    for (const username of ["dev-owner", "dev-store-staff", "dev-staff"]) {
      const agent = await login(username);
      await agent.get("/api/admin/dev/summary").expect(403);
      await agent.get("/api/admin/dev/health").expect(403);
    }
  });

  it("allows DEVELOPER", async () => {
    const agent = await login("dev-developer");
    const res = await agent.get("/api/admin/dev/summary").expect(200);
    expect(res.body.webVitals).toHaveLength(5);
    expect(res.body.business).toHaveProperty("checkoutSuccessPct");
  });

  it("reports RUM p75 per metric and route", async () => {
    const agent = await login("dev-developer");
    const res = await agent.get("/api/admin/dev/rum").query({ route: "/dev-p/:slug" }).expect(200);
    const lcp = res.body.metrics.find((m: { metric: string }) => m.metric === "LCP");
    expect(lcp.p75).toBe(1834);
    expect(lcp.goodPct).toBe(100);
    expect(res.body.routes[0].route).toBe("/dev-p/:slug");
  });

  it("returns the health shape", async () => {
    const agent = await login("dev-developer");
    const { body } = await agent.get("/api/admin/dev/health").expect(200);
    expect(body.health.process).toMatchObject({ nodeVersion: process.version });
    expect(body.health.process.eventLoopDelayMs).toHaveProperty("p99");
    expect(body.health.host.cpuCount).toBeGreaterThan(0);
    expect(body.health.db.sizeBytes).toBeGreaterThan(0);
    expect(body.health.db.rowCounts).toHaveProperty("orders");
    expect(Array.isArray(body.health.db.tables)).toBe(true);
  });

  it("rejects a range over 31 days", async () => {
    const agent = await login("dev-developer");
    await agent.get("/api/admin/dev/api").query({ from: "2026-01-01T00:00:00Z", to: "2026-03-01T00:00:00Z" }).expect(400);
  });
});

describe("API metrics", () => {
  it("aggregates per minute and flushes finished minutes", async () => {
    let now = Date.UTC(2026, 10, 14, 10, 0, 5);
    const agg = new MetricsAggregator(() => now);
    agg.record("admin", "GET", "dev-route", 200, 4);
    agg.record("admin", "GET", "dev-route", 200, 40);
    agg.record("admin", "GET", "dev-route", 404, 9);
    agg.record("admin", "GET", "dev-route", 503, 900);
    agg.record("ops", "GET", "dev-route", 200, 7);
    expect(await agg.flush()).toBe(0);
    now += 60_000;
    expect(await agg.flush()).toBe(2);
    const row = await prisma.apiMetricMinute.findFirstOrThrow({ where: { route: "dev-route", app: "admin" } });
    expect(row).toMatchObject({ count: 4, errors4xx: 1, errors5xx: 1, maxMs: 900, p50Ms: 12, p99Ms: 900 });
    expect(row.minute.toISOString()).toBe("2026-11-14T10:00:00.000Z");
    expect(row.sumMs).toBeCloseTo(953);
  });

  it("records route patterns, never raw ids", async () => {
    metrics.drain(true);
    await request(app).get("/api/products/dev-no-such-product");
    await request(app).get("/api/dev-nothing-here/123").expect(404);
    const routes = metrics.drain(true).map((r) => r.route);
    expect(routes).toContain("/api/products/:slug");
    expect(routes).toContain("unmatched");
    expect(routes.some((r) => r.includes("dev-no-such-product") || r.includes("123"))).toBe(false);
  });
});

describe("calling app detection", () => {
  const env = { SHOP_DOMAIN: "boon.test", ADMIN_DOMAIN: "admin.boon.test", POS_DOMAIN: "pos.boon.test", OPS_DOMAIN: "ops.boon.test" };

  it("prefers the Host header, then Origin, then Referer", () => {
    expect(detectApp({ host: "admin.boon.test" }, env)).toBe("admin");
    expect(detectApp({ host: "POS.boon.test:443" }, env)).toBe("pos");
    expect(detectApp({ host: "boon.test" }, env)).toBe("shop");
    expect(detectApp({ host: "www.boon.test" }, env)).toBe("shop");
    expect(detectApp({ host: "api.boon.test", origin: "https://ops.boon.test" }, env)).toBe("ops");
    expect(detectApp({ host: "api.boon.test", referer: "https://admin.boon.test/orders/12" }, env)).toBe("admin");
    expect(detectApp({ host: "admin.boon.test", origin: "https://ops.boon.test" }, env)).toBe("admin");
  });

  it("on the one-host test site, names the app from the page path", () => {
    const staging = { ...env, STAGING: "1" };
    expect(detectApp({ host: "test.boon.test", referer: "https://test.boon.test/pos/till" }, staging)).toBe("pos");
    expect(detectApp({ host: "test.boon.test", referer: "https://test.boon.test/shop/" }, staging)).toBe("shop");
    expect(detectApp({ host: "test.boon.test", referer: "https://test.boon.test/" }, staging)).toBe("other");
    expect(detectApp({ host: "admin.boon.test", referer: "https://admin.boon.test/pos/x" }, env)).toBe("admin");
  });

  it("maps local Vite ports and falls back to other", () => {
    expect(detectApp({ host: "localhost:5177" }, env)).toBe("ops");
    expect(detectApp({ host: "127.0.0.1:5173" }, env)).toBe("shop");
    expect(detectApp({ host: "localhost:4000" }, env)).toBe("other");
    expect(detectApp({ host: "api.boon.test", origin: "https://evil.test" }, env)).toBe("other");
    expect(detectApp({ host: "www.admin.boon.test" }, env)).toBe("other");
    expect(detectApp({ origin: "not a url" }, env)).toBe("other");
    expect(detectApp({}, {})).toBe("other");
  });

  it("tags live requests in the aggregator", async () => {
    process.env.STORE_DOMAIN = "store.dev-boon.test";
    try {
      metrics.drain(true);
      await request(app).get("/api/products/dev-no-such-product").set("Host", "store.dev-boon.test");
      await request(app).get("/api/products/dev-no-such-product");
      const rows = metrics.drain(true).filter((r) => r.route === "/api/products/:slug");
      expect(rows.map((r) => r.app).sort()).toEqual(["other", "store"]);
    } finally {
      delete process.env.STORE_DOMAIN;
    }
  });
});

describe("per-app reports", () => {
  beforeAll(async () => {
    const minute = new Date(Math.floor(Date.now() / 60_000) * 60_000 - 5 * 60_000);
    const base = { minute, method: "GET", count: 10, errors4xx: 0, sumMs: 100, maxMs: 30, p50Ms: 8, p95Ms: 20, p99Ms: 30 };
    await prisma.apiMetricMinute.createMany({
      data: [
        { ...base, app: "pos", route: "dev-pos-route", errors5xx: 1 },
        { ...base, app: "store", route: "dev-store-route", errors5xx: 0 },
      ],
    });
  });

  it("filters API, RUM and error reports by app", async () => {
    const agent = await login("dev-developer");
    const pos = await agent.get("/api/admin/dev/api").query({ app: "pos" }).expect(200);
    const posRoutes = pos.body.routes.map((r: { route: string }) => r.route);
    expect(pos.body.app).toBe("pos");
    expect(posRoutes).toContain("dev-pos-route");
    expect(posRoutes).not.toContain("dev-store-route");
    const rum = await agent.get("/api/admin/dev/rum").query({ app: "pos" }).expect(200);
    expect(rum.body.routes.map((r: { route: string }) => r.route)).toContain("/dev-pos/sell");
    expect(rum.body.routes.map((r: { route: string }) => r.route)).not.toContain("/dev-p/:slug");
    await agent.get("/api/admin/dev/errors").query({ app: "ops" }).expect(200);
    const summary = await agent.get("/api/admin/dev/summary").query({ app: "store" }).expect(200);
    expect(summary.body.api.requests).toBeGreaterThanOrEqual(10);
    await agent.get("/api/admin/dev/api").query({ app: "crm" }).expect(400);
  });

  it("breaks every system down side by side", async () => {
    const agent = await login("dev-developer");
    const { body } = await agent.get("/api/admin/dev/apps").expect(200);
    expect(body.apps.map((a: { app: string }) => a.app)).toEqual(["shop", "admin", "store", "pos", "ops", "other"]);
    const pos = body.apps.find((a: { app: string }) => a.app === "pos");
    expect(pos.api.requests).toBeGreaterThanOrEqual(10);
    expect(pos.api.errors5xx).toBeGreaterThanOrEqual(1);
    expect(pos.rum.samples).toBeGreaterThanOrEqual(1);
    expect(pos.rum.p75).toHaveProperty("LCP");
    expect(Object.keys(pos.rum.samplesByMetric)).toEqual(["LCP", "INP", "CLS", "FCP", "TTFB"]);
  });

  it("returns cross-system business analytics", async () => {
    const agent = await login("dev-developer");
    const { body } = await agent.get("/api/admin/dev/business").expect(200);
    expect(body.periods.map((p: { period: string }) => p.period)).toEqual(["today", "7d", "30d"]);
    for (const p of body.periods) {
      expect(p.website).toEqual({ orders: expect.any(Number), revenue: expect.any(Number) });
      expect(p.pos).toMatchObject({ orders: expect.any(Number), revenue: expect.any(Number) });
      expect(Array.isArray(p.pos.byShop)).toBe(true);
      expect(p.transfers).toEqual({ sent: expect.any(Number), received: expect.any(Number) });
      expect(typeof p.newCustomers).toBe("number");
      expect(typeof p.otpRequests).toBe("number");
    }
    expect(body.periods[0].website.orders).toBeLessThanOrEqual(body.periods[2].website.orders);
    expect(Array.isArray(body.lowStock)).toBe(true);
    expect(body.cms.posts).toEqual({ total: expect.any(Number), published: expect.any(Number) });
  });

  it("forbids business analytics to STORE_STAFF", async () => {
    const agent = await login("dev-store-staff");
    await agent.get("/api/admin/dev/business").expect(403);
    await agent.get("/api/admin/dev/apps").expect(403);
  });
});
