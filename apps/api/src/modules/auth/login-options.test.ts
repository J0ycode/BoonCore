import { generateKeyPairSync, sign } from "node:crypto";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { setMailer, type MailMessage } from "../../lib/mailer.js";
import { prisma } from "../../lib/prisma.js";
import { clearPublicCache } from "../../lib/publicCache.js";
import { resetServiceSettingsCache } from "../../lib/serviceSettings.js";
import { cleanupTestCustomers, loginCustomer, testPhone } from "../../test/helpers.js";
import { EMAIL_OTP_MAX_ATTEMPTS, verifyEmailOtp } from "./emailOtp.js";
import { googleApi, pkceChallenge, resetJwksCache, safeReturnTo, sha256, verifyIdToken } from "./google.js";
import { emailOtpEmailLimiter, emailOtpIpLimiter, googleStartLimiter, otpIpLimiter, otpPhoneLimiter, verifyIpLimiter } from "./routes.js";

// Integration tests against the dev database. Customers use phone group 7 or emails "@login-test.boonbaby.test".
const GROUP = 7;
const DOMAIN = "@login-test.boonbaby.test";
const CLIENT_ID = "test-client.apps.googleusercontent.com";
const app = createApp();
const saved = Object.fromEntries(["SMTP_HOST", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"].map((k) => [k, process.env[k]]));
const sent: MailMessage[] = [];

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-kid", alg: "RS256", use: "sig" } as { kty: string; kid: string };

function idToken(claims: Record<string, unknown>, opts: { kid?: string; key?: typeof privateKey } = {}) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: opts.kid ?? "test-kid", typ: "JWT" })).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const body = Buffer.from(
    JSON.stringify({ iss: "https://accounts.google.com", aud: CLIENT_ID, iat: now, exp: now + 3600, sub: "g-1", email_verified: true, ...claims }),
  ).toString("base64url");
  const signature = sign("RSA-SHA256", Buffer.from(`${header}.${body}`), opts.key ?? privateKey).toString("base64url");
  return `${header}.${body}.${signature}`;
}

async function cleanup() {
  await cleanupTestCustomers(GROUP);
  await prisma.emailOtp.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.customer.deleteMany({ where: { OR: [{ email: { endsWith: DOMAIN } }, { googleSub: { startsWith: "g-" } }] } });
  await prisma.oAuthLogin.deleteMany({ where: { returnTo: { startsWith: "/login-test" } } });
}

beforeAll(async () => {
  await cleanup();
  setMailer({ name: "test", send: async (m) => void sent.push(m) });
});

beforeEach(() => {
  process.env.SMTP_HOST = "smtp.test";
  process.env.GOOGLE_CLIENT_ID = CLIENT_ID;
  process.env.GOOGLE_CLIENT_SECRET = "test-secret";
  resetServiceSettingsCache();
  clearPublicCache();
  resetJwksCache();
  for (const l of [emailOtpEmailLimiter, emailOtpIpLimiter, googleStartLimiter, otpIpLimiter, otpPhoneLimiter, verifyIpLimiter]) l.reset();
  vi.spyOn(googleApi, "fetchJwks").mockResolvedValue({ keys: [jwk], maxAgeMs: 3600_000 });
});

afterEach(() => {
  vi.restoreAllMocks();
  sent.length = 0;
});

afterAll(async () => {
  setMailer(null);
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetServiceSettingsCache();
  await cleanup();
  await prisma.$disconnect();
});

describe("Google ID token checks", () => {
  it("accepts a valid token and rejects bad issuer, audience, expiry, nonce, key and signature", async () => {
    const ok = await verifyIdToken(idToken({ nonce: "n1", email: "A" + DOMAIN }), "n1");
    expect(ok).toMatchObject({ sub: "g-1", email: "a" + DOMAIN, email_verified: true });
    const now = Math.floor(Date.now() / 1000);
    const bad = [
      idToken({ nonce: "n1", iss: "https://evil.example" }),
      idToken({ nonce: "n1", aud: "someone-else" }),
      idToken({ nonce: "n1", exp: now - 120 }),
      idToken({ nonce: "other" }),
      idToken({ nonce: "n1" }, { kid: "unknown-kid" }),
      idToken({ nonce: "n1" }, { key: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey }),
      idToken({ nonce: "n1" }).replace(/\.[^.]+$/, ".AAAA"),
      "not-a-jwt",
    ];
    for (const token of bad) await expect(verifyIdToken(token, "n1")).rejects.toMatchObject({ status: 401 });
  });

  it("only allows same-site return paths", () => {
    expect(safeReturnTo("/account?x=1")).toBe("/account?x=1");
    for (const evil of ["//evil.example", "https://evil.example", "/\\evil", "javascript:alert(1)", 42, "/\t/evil.example", "/\n/evil.example", "/ /evil.example"]) {
      expect(safeReturnTo(evil)).toBe("/");
    }
    expect(safeReturnTo("/a/../account")).toBe("/account");
  });
});

describe("Google sign-in flow", () => {
  async function start(agent = request.agent(app), returnTo = "/login-test/account") {
    const res = await agent.get(`/api/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`).expect(302);
    const url = new URL(res.headers.location);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const state = url.searchParams.get("state")!;
    const pending = await prisma.oAuthLogin.findUniqueOrThrow({ where: { stateHash: sha256(state) } });
    // PKCE: the challenge is S256 of the stored verifier; the raw state is never stored.
    expect(url.searchParams.get("code_challenge")).toBe(pkceChallenge(pending.codeVerifier));
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("client_id")).toBe(CLIENT_ID);
    return { agent, state, nonce: url.searchParams.get("nonce")!, verifier: pending.codeVerifier };
  }

  it("is hidden until configured", async () => {
    delete process.env.GOOGLE_CLIENT_SECRET;
    resetServiceSettingsCache();
    clearPublicCache();
    await request(app).get("/api/auth/google/start").expect(404);
    const settings = await request(app).get("/api/settings/public").expect(200);
    expect(settings.body.login.google).toBe(false);
  });

  it("signs in with a valid code, state cookie and PKCE verifier, once", async () => {
    const { agent, state, nonce, verifier } = await start();
    const exchange = vi.spyOn(googleApi, "exchangeCode").mockResolvedValue({ id_token: idToken({ nonce, sub: "g-flow", email: "flow" + DOMAIN, name: "Flow Parent" }) });
    const res = await agent.get(`/api/auth/google/callback?code=abc&state=${state}`).expect(302);
    expect(res.headers.location).toBe("/login-test/account");
    expect(exchange).toHaveBeenCalledWith("abc", verifier);
    const me = await agent.get("/api/auth/me").expect(200);
    expect(me.body.customer).toMatchObject({ name: "Flow Parent", email: "flow" + DOMAIN, phone: null });
    // The state is single use.
    const again = await agent.get(`/api/auth/google/callback?code=abc&state=${state}`).expect(302);
    expect(again.headers.location).toContain("login_error=google_failed");
  });

  it("rejects a callback without the browser's state cookie or with a wrong nonce", async () => {
    const { state } = await start();
    const res = await request(app).get(`/api/auth/google/callback?code=abc&state=${state}`).expect(302);
    expect(res.headers.location).toBe("/?login_error=google_failed");

    const second = await start();
    vi.spyOn(googleApi, "exchangeCode").mockResolvedValue({ id_token: idToken({ nonce: "wrong", sub: "g-nonce" }) });
    const bad = await second.agent.get(`/api/auth/google/callback?code=abc&state=${second.state}`).expect(302);
    expect(bad.headers.location).toContain("login_error=google_failed");
    expect(await prisma.customer.count({ where: { googleSub: "g-nonce" } })).toBe(0);
  });

  it("never merges into an account whose email was only typed in", async () => {
    const typed = await prisma.customer.create({ data: { name: "Typed", phone: testPhone(GROUP, 1), email: "victim" + DOMAIN } });
    const { agent, state, nonce } = await start();
    vi.spyOn(googleApi, "exchangeCode").mockResolvedValue({ id_token: idToken({ nonce, sub: "g-victim", email: "victim" + DOMAIN }) });
    await agent.get(`/api/auth/google/callback?code=abc&state=${state}`).expect(302);
    const me = await agent.get("/api/auth/me").expect(200);
    expect(me.body.customer.id).not.toBe(typed.id);
  });

  it("links Google to the signed-in phone account", async () => {
    const phoneAgent = await loginCustomer(app, testPhone(GROUP, 2), "Phone Parent");
    const { agent, state, nonce } = await start(phoneAgent);
    vi.spyOn(googleApi, "exchangeCode").mockResolvedValue({ id_token: idToken({ nonce, sub: "g-link", email: "link" + DOMAIN }) });
    await agent.get(`/api/auth/google/callback?code=abc&state=${state}`).expect(302);
    const linked = await prisma.customer.findUniqueOrThrow({ where: { phone: testPhone(GROUP, 2) } });
    expect(linked).toMatchObject({ googleSub: "g-link", email: "link" + DOMAIN });
    expect(linked.emailVerifiedAt).not.toBeNull();
  });
});

describe("email code sign-in", () => {
  const codeFrom = (m: MailMessage) => /\b(\d{6})\b/.exec(m.text)![1];

  it("is hidden without SMTP", async () => {
    delete process.env.SMTP_HOST;
    resetServiceSettingsCache();
    clearPublicCache();
    await request(app).post("/api/auth/email/request").send({ email: "nosmtp" + DOMAIN }).expect(404);
    expect((await request(app).get("/api/settings/public")).body.login.email).toBe(false);
  });

  it("stores only a hash, signs in with the code once, and creates a verified account", async () => {
    const email = "code" + DOMAIN;
    await request(app).post("/api/auth/email/request").send({ email: email.toUpperCase() }).expect(202);
    const code = codeFrom(sent[0]);
    const row = await prisma.emailOtp.findFirstOrThrow({ where: { email } });
    expect(row.codeHash).not.toContain(code);
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(10 * 60_000);
    const agent = request.agent(app);
    const res = await agent.post("/api/auth/email/verify").send({ email, code }).expect(200);
    expect(res.body.customer).toMatchObject({ email, phone: null });
    await request(app).post("/api/auth/email/verify").send({ email, code }).expect(400);
    // The same verified email signs in to the same account next time.
    await prisma.emailOtp.deleteMany({ where: { email } });
    await request(app).post("/api/auth/email/request").send({ email }).expect(202);
    const again = await request(app).post("/api/auth/email/verify").send({ email, code: codeFrom(sent[1]) }).expect(200);
    expect(again.body.customer.id).toBe(res.body.customer.id);
  });

  it("limits wrong attempts, rejects expired codes and rate-limits requests", async () => {
    const email = "tries" + DOMAIN;
    await request(app).post("/api/auth/email/request").send({ email }).expect(202);
    const code = codeFrom(sent[0]);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 1; i < EMAIL_OTP_MAX_ATTEMPTS; i++) {
      const res = await request(app).post("/api/auth/email/verify").send({ email, code: wrong }).expect(400);
      expect(res.body.attemptsLeft).toBe(EMAIL_OTP_MAX_ATTEMPTS - i);
    }
    await request(app).post("/api/auth/email/verify").send({ email, code: wrong }).expect(400);
    // Locked out: even the right code no longer works.
    await request(app).post("/api/auth/email/verify").send({ email, code }).expect(400);

    await prisma.emailOtp.create({ data: { email, codeHash: "x", expiresAt: new Date(Date.now() - 1000), ip: "t" } });
    const expired = await request(app).post("/api/auth/email/verify").send({ email, code }).expect(400);
    expect(expired.body.error).toMatch(/expired/i);

    // 60-second cooldown per email, then the hourly per-email limit.
    const other = "limit" + DOMAIN;
    await request(app).post("/api/auth/email/request").send({ email: other }).expect(202);
    await request(app).post("/api/auth/email/request").send({ email: other }).expect(429);
    emailOtpEmailLimiter.reset();
    for (let i = 0; i < 5; i++) emailOtpEmailLimiter.consume("burst" + DOMAIN);
    await request(app).post("/api/auth/email/request").send({ email: "burst" + DOMAIN }).expect(429);
    emailOtpIpLimiter.reset();
    for (let i = 0; i < 20; i++) await request(app).post("/api/auth/email/request").send({ email: `ip${i}${DOMAIN}` }).expect(202);
    await request(app).post("/api/auth/email/request").send({ email: "ip-last" + DOMAIN }).expect(429);
  });

  it("spends an attempt before comparing, so parallel guesses cannot pass the limit", async () => {
    const email = "race" + DOMAIN;
    await request(app).post("/api/auth/email/request").send({ email }).expect(202);
    const code = codeFrom(sent[0]);
    const wrong = code === "000000" ? "111111" : "000000";
    const guesses = Array.from({ length: 12 }, () => verifyEmailOtp(email, wrong, null).catch((e: unknown) => e));
    await Promise.all(guesses);
    const row = await prisma.emailOtp.findFirst({ where: { email } });
    expect(row === null || row.attempts <= EMAIL_OTP_MAX_ATTEMPTS).toBe(true);
    // The budget is used up: the right code no longer signs in.
    await expect(verifyEmailOtp(email, code, null)).rejects.toThrow();
  });

  it("drops verification when the customer edits their email", async () => {
    const email = "edit" + DOMAIN;
    await request(app).post("/api/auth/email/request").send({ email }).expect(202);
    const agent = request.agent(app);
    const res = await agent.post("/api/auth/email/verify").send({ email, code: codeFrom(sent[0]) }).expect(200);
    await agent.patch("/api/auth/me").send({ email: "edited" + DOMAIN }).expect(200);
    const row = await prisma.customer.findUniqueOrThrow({ where: { id: res.body.customer.id } });
    expect(row.emailVerifiedAt).toBeNull();
  });
});
