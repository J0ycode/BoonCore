import { createHash } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { DEFAULT_LAUNCH_AT, isOpen, LAUNCH_AT_KEY, LAUNCH_OPEN_NOW_KEY, resetLaunchCache } from "../../lib/launch.js";
import { prisma } from "../../lib/prisma.js";
import { flushActivity } from "../activity/log.js";
import { visitLimiter } from "../launch/routes.js";
import { namesRoughlyMatch } from "./phoneLogin.js";
import { phoneLoginIpLimiter, phoneLoginPhoneLimiter } from "./routes.js";

// Phones +916000006 9xx are this file's own (group 6, numbers 900+); cleanup is by exact prefix.
const PREFIX = "+9160000069";
const phone = (n: number) => `${PREFIX}${String(n).padStart(2, "0")}`;
const local = (n: number) => phone(n).slice(3);
const app = createApp();

async function cleanup() {
  const where = { customer: { phone: { startsWith: PREFIX } } };
  await prisma.order.deleteMany({ where });
  await prisma.activityLog.deleteMany({ where: { route: "/api/auth/phone-login", summary: { contains: PREFIX } } });
  await prisma.customer.deleteMany({ where: { phone: { startsWith: PREFIX } } });
}

async function signIn(n: number, name: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/phone-login").send({ name, phone: local(n) }).expect(200);
  return { agent, res };
}

const order = (customerId: number, orderNo: string, loginSessionId: string | null = null) =>
  prisma.order.create({
    data: {
      orderNo,
      customerId,
      loginSessionId,
      shipName: "Asha Menon",
      shipPhone: "+919876543210",
      shipLine1: "12 Rose Villa",
      shipCity: "Kochi",
      shipState: "Kerala",
      shipPincode: "682001",
      subtotal: 1000,
      total: 1000,
    },
  });

beforeAll(cleanup);
afterAll(cleanup);
beforeEach(() => {
  phoneLoginIpLimiter.reset();
  phoneLoginPhoneLimiter.reset();
  visitLimiter.reset();
});

describe("phone + name sign-in", () => {
  it("rejects numbers that are not Indian mobiles and normalises to +91", async () => {
    for (const bad of ["12345", "5123456789", "+14155550100"]) {
      await request(app).post("/api/auth/phone-login").send({ name: "A", phone: bad }).expect(400);
    }
    const { res } = await signIn(1, "Asha Menon");
    expect(res.body.customer).toMatchObject({ phone: phone(1), name: "Asha Menon", limited: true });
  });

  it("signs in to an existing account without revealing its stored name, and logs a security event", async () => {
    await prisma.customer.create({ data: { name: "Real Owner", phone: phone(2), email: "owner@example.test" } });
    const { agent, res } = await signIn(2, "Someone Else");
    expect(JSON.stringify(res.body)).not.toMatch(/Real Owner|owner@example/);
    const me = await agent.get("/api/auth/me").expect(200);
    expect(me.body.customer).toMatchObject({ name: "Someone Else", email: null, limited: true });
    await agent.patch("/api/auth/me").send({ name: "Hijack" }).expect(403);
    await flushActivity();
    const log = await prisma.activityLog.findFirst({ where: { route: "/api/auth/phone-login", summary: { contains: phone(2) } }, orderBy: { id: "desc" } });
    expect(log).toMatchObject({ severity: "SECURITY", category: "auth" });
    expect(log?.summary).not.toContain("Real Owner");
  });

  it("rate-limits by phone", async () => {
    for (let i = 0; i < 5; i++) await signIn(3, "Asha");
    await request(app).post("/api/auth/phone-login").send({ name: "Asha", phone: local(3) }).expect(429);
  });

  it("masks saved addresses, blocks editing them, and hides credits", async () => {
    const owner = await prisma.customer.create({ data: { name: "Asha Menon", phone: phone(4) } });
    const addr = await prisma.address.create({
      data: { customerId: owner.id, name: "Asha Menon", phone: "+919876543210", line1: "12 Rose Villa", line2: "MG Road", city: "Kochi", state: "Kerala", pincode: "682001" },
    });
    const { agent } = await signIn(4, "Asha");
    const { body } = await agent.get("/api/addresses").expect(200);
    expect(body.addresses[0]).toMatchObject({ line1: "•••• (hidden)", line2: null, phone: "••••••3210", city: "Kochi", pincode: "682001", masked: true });
    expect(JSON.stringify(body)).not.toMatch(/Rose Villa|MG Road|9876543210/);
    await agent.delete(`/api/addresses/${addr.id}`).expect(403);
    await agent.get("/api/credits").expect(403);
    await agent.post("/api/checkout").send({ addressId: addr.id, useCredits: true }).expect(403);
  });

  it("shows other orders as summaries only, and its own orders in full", async () => {
    const owner = await prisma.customer.create({ data: { name: "Asha Menon", phone: phone(5) } });
    await order(owner.id, "BB-2099-969001");
    const { agent } = await signIn(5, "Asha");
    const list = await agent.get("/api/orders").expect(200);
    expect(list.body.items[0]).toMatchObject({ orderNo: "BB-2099-969001", total: 1000, itemCount: null, firstItemName: null, detailsHidden: true });
    await agent.get("/api/orders/BB-2099-969001").expect(403);

    const token = agent.jar.getCookie("bb_session", { path: "/api", domain: "127.0.0.1", secure: false, script: false });
    const sid = JSON.parse(Buffer.from(String(token?.value).split(".")[1], "base64url").toString()).pl as string;
    await order(owner.id, "BB-2099-969002", sid);
    const mine = await agent.get("/api/orders/BB-2099-969002").expect(200);
    expect(mine.body.order.shippingAddress).toMatchObject({ line1: "•••• (hidden)", city: "Kochi" });
  });

  it("matches names loosely", () => {
    expect(namesRoughlyMatch("Anu Joseph", "anu")).toBe(true);
    expect(namesRoughlyMatch("Anupama", "Anu")).toBe(true);
    expect(namesRoughlyMatch("Real Owner", "Someone Else")).toBe(false);
  });

  it("keeps the OTP sign-in switched off unless CUSTOMER_OTP_LOGIN=true", async () => {
    vi.stubEnv("CUSTOMER_OTP_LOGIN", "");
    try {
      await request(app).post("/api/auth/request-otp").send({ name: "A", phone: local(6) }).expect(404);
      const s = await request(app).get("/api/settings/public").expect(200);
      expect(s.body.login.otp).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("launch", () => {
  afterAll(async () => {
    await prisma.setting.deleteMany({ where: { key: { in: [LAUNCH_AT_KEY, LAUNCH_OPEN_NOW_KEY] } } });
    resetLaunchCache();
  });

  it("defaults to 15 Dec 2026 00:00 IST and opens at that instant", () => {
    vi.stubEnv("LAUNCH_FORCE_OPEN", "");
    try {
      expect(DEFAULT_LAUNCH_AT.toISOString()).toBe("2026-12-14T18:30:00.000Z");
      const s = { launchAt: DEFAULT_LAUNCH_AT, openNow: false };
      expect(isOpen(s, DEFAULT_LAUNCH_AT.getTime() - 1)).toBe(false);
      expect(isOpen(s, DEFAULT_LAUNCH_AT.getTime())).toBe(true);
      expect(isOpen({ ...s, openNow: true }, 0)).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("refuses checkout before launch, and the admin switch opens it", async () => {
    vi.stubEnv("LAUNCH_FORCE_OPEN", "");
    try {
      await prisma.setting.upsert({ where: { key: LAUNCH_AT_KEY }, create: { key: LAUNCH_AT_KEY, value: "2099-01-01T00:00:00.000Z" }, update: { value: "2099-01-01T00:00:00.000Z" } });
      await prisma.setting.deleteMany({ where: { key: LAUNCH_OPEN_NOW_KEY } });
      resetLaunchCache();
      const { agent } = await signIn(7, "Asha");
      const res = await agent.post("/api/checkout").send({ addressId: 1 }).expect(403);
      expect(res.body.error ?? res.body.message).toMatch(/open for orders/);
      expect((await request(app).get("/api/launch").expect(200)).body).toMatchObject({ open: false, launchAt: "2099-01-01T00:00:00.000Z" });

      await prisma.setting.create({ data: { key: LAUNCH_OPEN_NOW_KEY, value: "true" } });
      resetLaunchCache();
      expect((await request(app).get("/api/launch").expect(200)).body).toMatchObject({ open: true, openNow: true });
      const after = await agent.post("/api/checkout").send({ addressId: 1 });
      expect(after.body.error ?? after.body.message ?? "").not.toMatch(/open for orders/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("records anonymous visits and skips bots", async () => {
    await request(app).post("/api/visit").send({ id: "short" }).expect(400);
    await request(app).post("/api/visit").set("User-Agent", "Googlebot/2.1").send({ id: "bot-visitor-id-123456" }).expect(204);
    await request(app).post("/api/visit").set("User-Agent", "Mozilla/5.0").send({ id: "test-visitor-id-123456" }).expect(204);
    const hash = (id: string) => createHash("sha256").update(id).digest("hex");
    expect(await prisma.siteVisitor.findUnique({ where: { id: hash("bot-visitor-id-123456") } })).toBeNull();
    expect(await prisma.siteVisitor.findUnique({ where: { id: hash("test-visitor-id-123456") } })).not.toBeNull();
    await prisma.siteVisitor.deleteMany({ where: { id: hash("test-visitor-id-123456") } });
  });
});
