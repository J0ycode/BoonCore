import { randomBytes } from "node:crypto";
import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { cashfreeConfig, paymentConfigProblem } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";
import { effective, maskSecret, refreshServiceSettings, withChanges } from "../../lib/serviceSettings.js";
import { open, seal, settingsKey } from "../../lib/settingsCrypto.js";
import { cleanupTestCustomers, testPhone } from "../../test/helpers.js";
import { loginIdLimiter, loginIpLimiter } from "../admin/routes.js";
import { reauthLimiter } from "./reauth.js";
import { settingsSaveBody } from "./settings.js";

// Tests own their key; the real one (if any) is restored afterwards.
const originalKey = process.env.SETTINGS_ENCRYPTION_KEY;
process.env.SETTINGS_ENCRYPTION_KEY = randomBytes(32).toString("base64");

const app = createApp();
const GROUP = 6;
const password = "cred-test-password";
const admin = "cred-test-admin";
const B64 = (n: number) => randomBytes(n).toString("base64");

async function cleanup() {
  await cleanupTestCustomers(GROUP);
  const users = await prisma.user.findMany({ where: { username: { startsWith: "cred-" } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

async function login(username: string) {
  loginIpLimiter.reset();
  loginIdLimiter.reset();
  const agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
  return agent;
}

let adminId = 0;
let savedSettings: Awaited<ReturnType<typeof prisma.serviceSetting.findMany>> = [];
let savedVault: { meta: Awaited<ReturnType<typeof prisma.vaultMeta.findMany>>; entries: Awaited<ReturnType<typeof prisma.vaultEntry.findMany>> };

beforeAll(async () => {
  await cleanup();
  // The dev database may hold real settings and a real vault: set them aside and put them back afterwards.
  savedSettings = await prisma.serviceSetting.findMany();
  savedVault = { meta: await prisma.vaultMeta.findMany(), entries: await prisma.vaultEntry.findMany() };
  await prisma.serviceSetting.deleteMany();
  await prisma.vaultEntry.deleteMany();
  await prisma.vaultMeta.deleteMany();
  await refreshServiceSettings();
  const passwordHash = await argon2.hash(password);
  adminId = (await prisma.user.create({ data: { username: admin, name: "Cred Admin", role: "DEVELOPER", passwordHash } })).id;
  for (const role of ["OWNER", "STAFF", "STORE_STAFF"] as const) {
    await prisma.user.create({ data: { username: `cred-test-${role.toLowerCase()}`, name: `Cred ${role}`, role, passwordHash } });
  }
});

afterAll(async () => {
  await prisma.serviceSetting.deleteMany();
  await prisma.vaultEntry.deleteMany();
  await prisma.vaultMeta.deleteMany();
  if (savedSettings.length) await prisma.serviceSetting.createMany({ data: savedSettings });
  if (savedVault.meta.length) await prisma.vaultMeta.createMany({ data: savedVault.meta });
  if (savedVault.entries.length) await prisma.vaultEntry.createMany({ data: savedVault.entries });
  await cleanup();
  process.env.SETTINGS_ENCRYPTION_KEY = originalKey;
  if (originalKey === undefined) delete process.env.SETTINGS_ENCRYPTION_KEY;
});

describe("settings encryption", () => {
  const key = randomBytes(32);

  it("round-trips and detects tampering, a wrong key and a swapped row", () => {
    const sealed = seal("sk_live_secret", key, "cashfree.secretKey");
    expect(sealed.ciphertext).not.toContain("sk_live");
    expect(Buffer.from(sealed.iv, "base64")).toHaveLength(12);
    expect(open(sealed, key, "cashfree.secretKey")).toBe("sk_live_secret");
    const flipped = Buffer.from(sealed.ciphertext, "base64");
    flipped[0] ^= 1;
    expect(() => open({ ...sealed, ciphertext: flipped.toString("base64") }, key, "cashfree.secretKey")).toThrow();
    expect(() => open(sealed, randomBytes(32), "cashfree.secretKey")).toThrow();
    expect(() => open(sealed, key, "smtp.password")).toThrow();
  });

  it("rejects a malformed key", () => {
    expect(settingsKey("")).toBeNull();
    expect(() => settingsKey(B64(16))).toThrow(/32 random bytes/);
    expect(settingsKey(B64(32))).toHaveLength(32);
  });

  it("masks secrets without revealing them", () => {
    expect(maskSecret(undefined)).toBeNull();
    expect(maskSecret("short")).toBe("set");
    expect(maskSecret("abcdefghijkl9876")).toBe("set, ends 9876");
  });
});

describe("service settings", () => {
  it("prefers the database value over the env var", async () => {
    const before = process.env.MAIL_FROM;
    process.env.MAIL_FROM = "Env <env@boonbaby.test>";
    expect(effective("smtp.from")).toEqual({ value: "Env <env@boonbaby.test>", source: "environment" });
    const agent = await login(admin);
    await agent
      .put("/api/admin/ops/settings")
      .send({ currentPassword: password, values: { "smtp.from": "Db <db@boonbaby.test>" } })
      .expect(200);
    expect(effective("smtp.from")).toEqual({ value: "Db <db@boonbaby.test>", source: "database" });
    await agent.put("/api/admin/ops/settings").send({ currentPassword: password, values: { "smtp.from": null } }).expect(200);
    expect(effective("smtp.from").source).toBe("environment");
    if (before === undefined) delete process.env.MAIL_FROM;
    else process.env.MAIL_FROM = before;
  });

  it("requires the current password and rejects unknown keys", async () => {
    reauthLimiter.reset();
    const agent = await login(admin);
    await agent.put("/api/admin/ops/settings").send({ values: { "smtp.host": "smtp.test" } }).expect(400);
    const wrong = await agent
      .put("/api/admin/ops/settings")
      .send({ currentPassword: "not-it", values: { "smtp.host": "smtp.test" } })
      .expect(400);
    expect(wrong.body.error).toMatch(/password is incorrect/);
    await agent.put("/api/admin/ops/settings").send({ currentPassword: password, values: { "db.url": "x" } }).expect(400);
    expect(await prisma.serviceSetting.count()).toBe(0);
  });

  it("returns secrets masked only and audits field names without values", async () => {
    const agent = await login(admin);
    const secret = "cfsk_test_SUPERSECRET_1234";
    const res = await agent
      .put("/api/admin/ops/settings")
      .send({ currentPassword: password, values: { "cashfree.secretKey": secret, "cashfree.appId": "cred-app-id" } })
      .expect(200);
    const all = JSON.stringify(res.body);
    expect(all).not.toContain("SUPERSECRET");
    const row = res.body.settings.find((s: { key: string }) => s.key === "cashfree.secretKey");
    expect(row).toMatchObject({ isSet: true, source: "database", value: null, masked: "set, ends 1234" });
    expect(JSON.stringify(await agent.get("/api/admin/ops/settings").expect(200).then((r) => r.body))).not.toContain("SUPERSECRET");
    const stored = await prisma.serviceSetting.findUniqueOrThrow({ where: { key: "cashfree.secretKey" } });
    expect(stored.ciphertext).not.toContain("SUPERSECRET");
    const log = await prisma.auditLog.findFirstOrThrow({ where: { actorId: adminId, action: "settings.update" }, orderBy: { id: "desc" } });
    expect(log.fields.sort()).toEqual(["cashfree.appId", "cashfree.secretKey"]);
    expect(JSON.stringify(log)).not.toContain("SUPERSECRET");
    expect(cashfreeConfig()?.secretKey).toBe(secret);
    await agent
      .put("/api/admin/ops/settings")
      .send({ currentPassword: password, values: { "cashfree.secretKey": null, "cashfree.appId": null } })
      .expect(200);
  });

  it("rejects a save that breaks the production payment rules", async () => {
    const get = withChanges({ "cashfree.appId": "id", "cashfree.secretKey": "key", "cashfree.env": "sandbox" });
    expect(paymentConfigProblem(get)).toMatch(/must be production/);
    expect(paymentConfigProblem(withChanges({ "cashfree.appId": "id", "cashfree.secretKey": "key", "cashfree.env": "production" }))).toBeNull();
    const agent = await login(admin);
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const res = await agent
        .put("/api/admin/ops/settings")
        .send({ currentPassword: password, values: { "cashfree.appId": "id", "cashfree.secretKey": "key", "cashfree.env": "sandbox" } })
        .expect(400);
      expect(res.body.error).toMatch(/^Not saved: /);
    } finally {
      process.env.NODE_ENV = env;
    }
    expect(await prisma.serviceSetting.count()).toBe(0);
  });

  it("serves public settings without secrets", async () => {
    const res = await request(app).get("/api/settings/public").expect(200);
    expect(Object.keys(res.body).sort()).toEqual(["deliveryFeePaise", "freeDeliveryThresholdPaise", "social", "whatsappNumber"]);
    expect(typeof res.body.freeDeliveryThresholdPaise).toBe("number");
    expect(typeof res.body.deliveryFeePaise).toBe("number");
  });

  it("is DEVELOPER only", async () => {
    for (const u of ["cred-test-owner", "cred-test-staff", "cred-test-store_staff"]) {
      const agent = await login(u);
      await agent.get("/api/admin/ops/settings").expect(403);
      await agent.get("/api/admin/ops/vault").expect(403);
      await agent.get("/api/admin/ops/audit").expect(403);
      await agent.post("/api/admin/ops/vault/entries").send({ ciphertext: B64(40), iv: B64(12) }).expect(403);
    }
  });
});

describe("brand and SEO settings", () => {
  const parse = (values: Record<string, string>) => settingsSaveBody.safeParse({ currentPassword: "x", values });

  it("accepts https social links on the network's own hosts", () => {
    expect(parse({ "social.instagram": "https://www.instagram.com/boonbaby" }).success).toBe(true);
    expect(parse({ "social.x": "https://x.com/boonbaby" }).success).toBe(true);
    expect(parse({ "social.whatsappChannel": "https://whatsapp.com/channel/0029Va" }).success).toBe(true);
  });

  it("rejects non-https, unknown-host and credential-bearing social links", () => {
    for (const value of [
      "http://www.instagram.com/boonbaby",
      "https://instagram.com.evil.test/boonbaby",
      "https://evil.test/instagram.com",
      "javascript:alert(1)",
      "https://user:pw@instagram.com/boonbaby",
      "instagram.com/boonbaby",
    ]) {
      expect(parse({ "social.instagram": value }).success, value).toBe(false);
    }
    expect(parse({ "social.facebook": "https://www.instagram.com/boonbaby" }).success).toBe(false);
  });

  it("validates verification tokens, email and languages", () => {
    expect(parse({ "seo.googleSiteVerification": "YXPgLeDiGXsfgohiz-zy8ikwqZg5vAESZTDt9IJh5XM" }).success).toBe(true);
    expect(parse({ "seo.googleSiteVerification": '<meta name="google-site-verification" content="x">' }).success).toBe(false);
    expect(parse({ "brand.email": "not-an-email" }).success).toBe(false);
    const languages = parse({ "brand.languages": "EN, hi, en" });
    expect(languages.success && languages.data.values["brand.languages"]).toBe("en,hi");
    expect(parse({ "brand.languages": "fr" }).success).toBe(false);
  });
});

describe("staff and customer accounts", () => {
  it("records the login and force sign-out ends a copied session", async () => {
    const agent = await login("cred-test-staff");
    const user = await prisma.user.findUniqueOrThrow({ where: { username: "cred-test-staff" } });
    expect(user.lastLoginAt).toBeInstanceOf(Date);
    expect(user.lastLoginApp).toBe("other");
    await agent.get("/api/admin/auth/me").expect(200);
    const adminAgent = await login(admin);
    await adminAgent.post(`/api/admin/ops/staff/${user.id}/sign-out`).expect(204);
    await agent.get("/api/admin/auth/me").expect(401);
    expect(await prisma.auditLog.count({ where: { action: "staff.sign-out", targetId: String(user.id) } })).toBe(1);
  });

  it("edits a customer, needs the password for a phone change, 409s on a clash and audits", async () => {
    const a = await prisma.customer.create({ data: { name: "Cred A", phone: testPhone(GROUP, 1) } });
    const b = await prisma.customer.create({ data: { name: "Cred B", phone: testPhone(GROUP, 2) } });
    const agent = await login(admin);
    reauthLimiter.reset();
    await agent.patch(`/api/admin/ops/customers/${a.id}`).send({ phone: testPhone(GROUP, 3) }).expect(400);
    await agent.patch(`/api/admin/ops/customers/${a.id}`).send({ phone: b.phone.slice(-10), currentPassword: password }).expect(409);
    const ok = await agent
      .patch(`/api/admin/ops/customers/${a.id}`)
      .send({ name: "Cred A2", email: "cred-a@boonbaby.test", phone: testPhone(GROUP, 3).slice(-10), currentPassword: password })
      .expect(200);
    expect(ok.body.customer).toMatchObject({ name: "Cred A2", phone: testPhone(GROUP, 3), email: "cred-a@boonbaby.test" });
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "customer.update", targetId: String(a.id) } });
    expect(log.fields.sort()).toEqual(["email", "name", "phone"]);
    expect(JSON.stringify(log)).not.toContain("cred-a@");
    await agent.post(`/api/admin/ops/customers/${a.id}/sign-out`).expect(204);
    expect((await prisma.customer.findUniqueOrThrow({ where: { id: a.id } })).tokenVersion).toBe(1);
  });
});

describe("vault", () => {
  const blob = () => ({ ciphertext: B64(64), iv: B64(12) });
  const keyBody = () => ({ salt: B64(16), iterations: 600_000, verifier: blob() });

  it("stores only ciphertext and IVs and refuses plaintext fields", async () => {
    const agent = await login(admin);
    await agent.post("/api/admin/ops/vault/entries").send(blob()).expect(409);
    await agent.post("/api/admin/ops/vault/setup").send({ ...keyBody(), iterations: 1000 }).expect(400);
    await agent.post("/api/admin/ops/vault/setup").send(keyBody()).expect(201);
    await agent.post("/api/admin/ops/vault/setup").send(keyBody()).expect(409);
    await agent.post("/api/admin/ops/vault/entries").send({ ...blob(), title: "Bluehost" }).expect(400);
    await agent.post("/api/admin/ops/vault/entries").send({ ...blob(), password: "hunter2" }).expect(400);
    await agent.post("/api/admin/ops/vault/entries").send({ ciphertext: "not base64!", iv: B64(12) }).expect(400);
    const created = await agent.post("/api/admin/ops/vault/entries").send(blob()).expect(201);
    const id = created.body.entry.id as number;
    expect(Object.keys(created.body.entry).sort()).toEqual(["ciphertext", "createdAt", "id", "iv", "updatedAt"]);
    await agent.put(`/api/admin/ops/vault/entries/${id}`).send(blob()).expect(200);

    // Re-keying must cover every entry.
    await agent.put("/api/admin/ops/vault/passphrase").send({ ...keyBody(), entries: [] }).expect(409);
    const rekeyed = await agent
      .put("/api/admin/ops/vault/passphrase")
      .send({ ...keyBody(), entries: [{ id, ...blob() }] })
      .expect(200);
    expect(rekeyed.body.entries).toHaveLength(1);
    await agent.delete(`/api/admin/ops/vault/entries/${id}`).expect(204);
    const actions = (await prisma.auditLog.findMany({ where: { actorId: adminId, targetType: { in: ["Vault", "VaultEntry"] } } })).map(
      (l) => l.action,
    );
    expect(actions).toEqual(expect.arrayContaining(["vault.setup", "vault.entry.create", "vault.entry.update", "vault.passphrase", "vault.entry.delete"]));
  });
});
