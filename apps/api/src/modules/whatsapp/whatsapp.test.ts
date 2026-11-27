import { createHmac, randomBytes } from "node:crypto";
import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { cleanupTestCustomers, testPhone } from "../../test/helpers.js";
import { loginIpLimiter } from "../admin/routes.js";
import { openSecret, resetConfigCache, saveConfig, sealSecret, whatsappKey } from "./config.js";
import { challengeIpLimiter, challengePhoneLimiter, pollIpLimiter } from "./routes.js";
import { extractCode, graphApi, toE164 } from "./service.js";

const GROUP = 8;
const APP_SECRET = "test-app-secret-0123456789";
const VERIFY = "verify-token-abc";
const PHONE_ID = "1112223334445";
const ENV = ["WHATSAPP_SECRET_KEY", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_NUMBER"];
const savedEnv = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
for (const k of ENV) delete process.env[k];
process.env.WHATSAPP_SECRET_KEY = randomBytes(32).toString("base64");
process.env.WHATSAPP_NUMBER = "919876500000";

const app = createApp();
const password = "wa-test-password";
let savedRow: Awaited<ReturnType<typeof prisma.whatsAppConfig.findUnique>> = null;
const graph = vi.spyOn(graphApi, "request");

const sign = (body: string, secret = APP_SECRET) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const payload = (from: string, text: string, id = `wamid.${randomBytes(6).toString("hex")}`) =>
  JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: PHONE_ID }, messages: [{ id, from, type: "text", text: { body: text } }] } }] }],
  });
const post = (body: string, sig: string | null = sign(body)) => {
  const r = request(app).post("/api/whatsapp/webhook").set("Content-Type", "application/json");
  return (sig ? r.set("X-Hub-Signature-256", sig) : r).send(body);
};
const start = (phone: string) => request(app).post("/api/auth/whatsapp/challenge").send({ name: "Asha", phone });
const poll = (id: string, secret?: string, agent = request(app)) => {
  const r = agent.get(`/api/auth/whatsapp/challenge/${id}`);
  return secret ? r.set("X-Challenge-Secret", secret) : r;
};
const fromOf = (phone: string) => phone.replace("+", "");

async function enable() {
  await saveConfig({ enabled: true, phoneNumberId: PHONE_ID, verifyToken: VERIFY, appSecret: APP_SECRET, accessToken: "EAAtesttoken1234567890", replyEnabled: true });
}

beforeAll(async () => {
  savedRow = await prisma.whatsAppConfig.findUnique({ where: { id: 1 } });
  await prisma.whatsAppConfig.deleteMany();
  await prisma.user.deleteMany({ where: { username: { startsWith: "wa-test-" } } });
  const passwordHash = await argon2.hash(password);
  await prisma.user.create({ data: { username: "wa-test-owner", name: "WA Owner", role: "OWNER", passwordHash } });
  await prisma.user.create({ data: { username: "wa-test-staff", name: "WA Staff", role: "STAFF", passwordHash } });
});

beforeEach(async () => {
  for (const l of [challengeIpLimiter, challengePhoneLimiter, pollIpLimiter]) l.reset();
  graph.mockReset();
  graph.mockResolvedValue({ ok: true, status: 200, json: {} });
  await cleanupTestCustomers(GROUP);
  await prisma.whatsAppLoginChallenge.deleteMany({ where: { phone: { startsWith: "+916000008" } } });
  await enable();
});

afterAll(async () => {
  await cleanupTestCustomers(GROUP);
  await prisma.whatsAppLoginChallenge.deleteMany({ where: { phone: { startsWith: "+916000008" } } });
  await prisma.whatsAppMessage.deleteMany({ where: { id: { startsWith: "wamid." } } });
  const users = await prisma.user.findMany({ where: { username: { startsWith: "wa-test-" } }, select: { id: true } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: users.map((u) => u.id) } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "wa-test-" } } });
  await prisma.whatsAppConfig.deleteMany();
  if (savedRow) await prisma.whatsAppConfig.create({ data: { ...savedRow, accessToken: savedRow.accessToken ?? undefined, appSecret: savedRow.appSecret ?? undefined } });
  for (const k of ENV) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  resetConfigCache();
  await prisma.$disconnect();
});

describe("helpers", () => {
  it("normalises numbers to E.164 and extracts codes", () => {
    expect(toE164("919876543210")).toBe("+919876543210");
    expect(toE164("09876543210")).toBe("+919876543210");
    expect(toE164("14155550100")).toBe("+14155550100");
    expect(extractCode("Boon Baby login code: AB2C3D")).toBe("AB2C3D");
    expect(extractCode("  ab2c3d ")).toBe("AB2C3D");
    expect(extractCode("hello there")).toBeNull();
  });

  it("encrypts secrets round-trip and binds them to their name", () => {
    const key = whatsappKey()!;
    const sealed = sealSecret("appSecret", "s3cret-value", key);
    expect(sealed.ciphertext).not.toContain("s3cret");
    expect(openSecret("appSecret", sealed, key)).toBe("s3cret-value");
    expect(() => openSecret("accessToken", sealed, key)).toThrow();
  });
});

describe("webhook", () => {
  it("answers Meta's verification GET only with the right token", async () => {
    const ok = await request(app).get("/api/whatsapp/webhook").query({ "hub.mode": "subscribe", "hub.verify_token": VERIFY, "hub.challenge": "12345" });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe("12345");
    const bad = await request(app).get("/api/whatsapp/webhook").query({ "hub.mode": "subscribe", "hub.verify_token": "nope", "hub.challenge": "1" });
    expect(bad.status).toBe(403);
  });

  it("rejects missing and bad signatures with 401", async () => {
    const body = payload("919999999999", "hi");
    expect((await post(body, null)).status).toBe(401);
    expect((await post(body, sign(body, "wrong-secret"))).status).toBe(401);
    expect((await post(body, "sha256=zz")).status).toBe(401);
  });

  it("verifies the matching challenge, signs in once, and replies", async () => {
    const phone = testPhone(GROUP, 1);
    const c = (await start(phone.slice(3))).body;
    expect(c.code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
    expect(c.link.startsWith("https://wa.me/")).toBe(true);
    expect(c.qr.length).toBeGreaterThan(20);
    expect(c.qr[0]).toMatch(/^[01]+$/);
    expect(c.link.endsWith(`?text=${encodeURIComponent(`Boon Baby login code: ${c.code}`)}`)).toBe(true);
    expect((await poll(c.id, c.secret)).body.status).toBe("pending");

    const res = await post(payload(fromOf(phone), `Boon Baby login code: ${c.code}`));
    expect(res.status).toBe(200);
    const agent = request.agent(app);
    const done = await poll(c.id, c.secret, agent as unknown as ReturnType<typeof request>);
    expect(done.body).toMatchObject({ status: "verified", customer: { phone, name: "Asha" } });
    expect(done.headers["set-cookie"]?.length).toBeGreaterThan(0);
    expect((await poll(c.id, c.secret)).body.status).toBe("used");
    await vi.waitFor(() => expect(graph).toHaveBeenCalledWith(`${PHONE_ID}/messages`, expect.any(String), expect.objectContaining({ method: "POST" })));
    const sent = graph.mock.calls[0]![2]!.body as { text: { body: string } };
    expect(sent.text.body).toBe("You're logged in to Boon Baby ✅");
  });

  it("a different sender does not verify the challenge", async () => {
    const c = (await start(testPhone(GROUP, 2))).body;
    await post(payload("919111111111", c.code)).expect(200);
    expect((await poll(c.id, c.secret)).body.status).toBe("mismatch");
  });

  it("an expired or already used code does not verify, and replies once", async () => {
    const phone = testPhone(GROUP, 3);
    const c = (await start(phone)).body;
    await prisma.whatsAppLoginChallenge.update({ where: { id: c.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await post(payload(fromOf(phone), c.code)).expect(200);
    expect((await poll(c.id, c.secret)).body.status).toBe("expired");
    await vi.waitFor(() => expect(graph).toHaveBeenCalledTimes(1));
    expect((graph.mock.calls[0]![2]!.body as { text: { body: string } }).text.body).toBe("Code expired, please try again on the website");

    const used = (await start(phone)).body;
    await post(payload(fromOf(phone), used.code)).expect(200);
    await post(payload(fromOf(phone), used.code)).expect(200);
    expect((await poll(used.id, used.secret)).body.status).toBe("verified");
    expect((await poll(used.id, used.secret)).body.status).toBe("used");
  });

  it("a replayed message id is processed once", async () => {
    const phone = testPhone(GROUP, 4);
    const c = (await start(phone)).body;
    const body = payload("919222222222", c.code, `wamid.replay${Date.now()}`);
    await post(body).expect(200);
    await vi.waitFor(() => expect(graph).toHaveBeenCalledTimes(1));
    await post(body).expect(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(graph).toHaveBeenCalledTimes(1);
  });

  it("ignores unknown messages and counts them", async () => {
    const before = (await prisma.whatsAppConfig.findUniqueOrThrow({ where: { id: 1 } })).ignoredMessages;
    await post(payload("919333333333", "Do you have size 2 diapers?")).expect(200);
    const row = await prisma.whatsAppConfig.findUniqueOrThrow({ where: { id: 1 } });
    expect(row.ignoredMessages).toBe(before + 1);
    expect(row.lastWebhookAt).not.toBeNull();
    expect(graph).not.toHaveBeenCalled();
  });
});

describe("challenge API", () => {
  it("polling needs the per-challenge secret", async () => {
    const c = (await start(testPhone(GROUP, 5))).body;
    expect((await poll(c.id)).status).toBe(401);
    expect((await poll(c.id, "wrong")).status).toBe(404);
    expect((await poll(c.id, c.secret)).status).toBe(200);
    const row = await prisma.whatsAppLoginChallenge.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.codeHash).not.toContain(c.code);
    expect(row.secretHash).not.toBe(c.secret);
  });

  it("rate-limits challenge creation per phone", async () => {
    const phone = testPhone(GROUP, 6);
    for (let i = 0; i < 5; i++) expect((await start(phone)).status).toBe(201);
    expect((await start(phone)).status).toBe(429);
  });

  it("rate-limits challenge creation per IP", async () => {
    for (let i = 0; i < 20; i++) expect((await start(testPhone(GROUP, 100 + i))).status).toBe(201);
    expect((await start(testPhone(GROUP, 200))).status).toBe(429);
  });

  it("feature off: no shop flag and 404 for challenges", async () => {
    await saveConfig({ enabled: false });
    expect((await start(testPhone(GROUP, 7))).status).toBe(404);
    expect((await poll("00000000-0000-4000-8000-000000000000", "x")).status).toBe(404);
    const { publicSettings } = await import("../credentials/settings.js");
    expect(publicSettings().login.whatsapp).toBe(false);
  });
});

describe("admin settings", () => {
  async function login(username: string) {
    loginIpLimiter.reset();
    const agent = request.agent(app);
    await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
    return agent;
  }

  it("never returns secrets, audits changes, and is owner/developer only", async () => {
    const staff = await login("wa-test-staff");
    await staff.get("/api/admin/whatsapp").expect(403);
    const owner = await login("wa-test-owner");
    const res = await owner.get("/api/admin/whatsapp").expect(200);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(APP_SECRET);
    expect(text).not.toContain("EAAtesttoken1234567890");
    expect(res.body.settings.appSecret).toMatchObject({ isSet: true, masked: "set, ends 6789", fromEnv: false });
    expect(res.body.status.webhookUrl).toBe("https://www.boonbaby.in/api/whatsapp/webhook");

    await owner.put("/api/admin/whatsapp").send({ replyEnabled: false, appSecret: "another-secret-value-99" }).expect(200);
    const log = await prisma.auditLog.findFirst({ where: { action: "whatsapp.settings.update" }, orderBy: { id: "desc" } });
    expect(log?.fields).toEqual(["replyEnabled", "appSecret"]);
    const row = await prisma.whatsAppConfig.findUniqueOrThrow({ where: { id: 1 } });
    expect(JSON.stringify(row.appSecret)).not.toContain("another-secret");
  });

  it("refuses to save secrets without WHATSAPP_SECRET_KEY", async () => {
    const owner = await login("wa-test-owner");
    const key = process.env.WHATSAPP_SECRET_KEY;
    delete process.env.WHATSAPP_SECRET_KEY;
    try {
      const res = await owner.put("/api/admin/whatsapp").send({ accessToken: "EAAanother" });
      expect(res.status).toBe(503);
      expect(res.body.error ?? res.body.message).toMatch(/WHATSAPP_SECRET_KEY/);
    } finally {
      process.env.WHATSAPP_SECRET_KEY = key;
    }
  });

  it("test connection calls the mocked Graph API", async () => {
    graph.mockResolvedValueOnce({ ok: true, status: 200, json: { display_phone_number: "+91 98765 00000", quality_rating: "GREEN" } });
    const owner = await login("wa-test-owner");
    const res = await owner.post("/api/admin/whatsapp/test").expect(200);
    expect(res.body).toMatchObject({ ok: true, displayNumber: "+91 98765 00000", qualityRating: "GREEN" });
    expect(graph.mock.calls[0]![0]).toContain(PHONE_ID);
  });
});
