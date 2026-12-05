import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The browser/authenticator side cannot run here: verification is simulated, everything else (challenges, sessions,
// role checks) is real.
const verifyReg = vi.fn();
const verifyAuth = vi.fn();
vi.mock("@simplewebauthn/server", async (orig) => ({
  ...(await orig<typeof import("@simplewebauthn/server")>()),
  verifyRegistrationResponse: (...a: unknown[]) => verifyReg(...a),
  verifyAuthenticationResponse: (...a: unknown[]) => verifyAuth(...a),
}));

const { createApp } = await import("../../app.js");
const { prisma } = await import("../../lib/prisma.js");
const { loginIpLimiter, passwordChangeLimiter } = await import("../admin/routes.js");
const { passkeyEnrolLimiter, passkeyOptionsLimiter } = await import("./routes.js");
const { passkeyConfig } = await import("../../lib/config.js");

const app = createApp();
const password = "correct-horse-battery-staple";
const owner = "passkey-test-owner@boonbaby.test";
const staff = "passkey-test-staff@boonbaby.test";
const users = [owner, staff];

const fakeCredential = (id: string) => ({ id, rawId: id, type: "public-key", response: { clientDataJSON: "x" }, clientExtensionResults: {} });

async function signIn(username: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/admin/auth/login").send({ username, password });
  expect(res.status).toBe(200);
  return agent;
}

async function enrol(agent: ReturnType<typeof request.agent>, credentialId: string) {
  expect((await agent.post("/api/admin/auth/passkey/register/options").send({ password })).status).toBe(200);
  verifyReg.mockResolvedValueOnce({
    verified: true,
    registrationInfo: { credential: { id: credentialId, publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: ["internal"] } },
  });
  return agent.post("/api/admin/auth/passkey/register/verify").send({ response: fakeCredential(credentialId) });
}

beforeAll(async () => {
  await prisma.user.deleteMany({ where: { username: { in: users } } });
  const hash = await argon2.hash(password);
  await prisma.user.create({ data: { username: owner, name: "Passkey Owner", role: "OWNER", passwordHash: hash } });
  await prisma.user.create({ data: { username: staff, name: "Passkey Staff", role: "STAFF", passwordHash: hash } });
});
beforeEach(() => {
  loginIpLimiter.reset();
  passwordChangeLimiter.reset();
  passkeyEnrolLimiter.reset();
  passkeyOptionsLimiter.reset();
  verifyReg.mockReset();
  verifyAuth.mockReset();
});
afterAll(async () => {
  await prisma.user.deleteMany({ where: { username: { in: users } } });
  await prisma.$disconnect();
});

describe("passkey config", () => {
  it("uses the registrable domain and the staff app origins", () => {
    const env = { SHOP_DOMAIN: "boonbaby.in", ADMIN_DOMAIN: "admin.boonbaby.in", OPS_DOMAIN: "ops.boonbaby.in" };
    expect(passkeyConfig(env)).toEqual({ rpID: "boonbaby.in", origins: ["https://admin.boonbaby.in", "https://ops.boonbaby.in"] });
    expect(passkeyConfig({ ...env, STAGING: "1" }).origins).toEqual(["https://test.boonbaby.in"]);
    expect(passkeyConfig({}).rpID).toBe("localhost");
  });
});

describe("passkey enrol", () => {
  it("rejects STAFF accounts", async () => {
    const agent = await signIn(staff);
    const res = await agent.post("/api/admin/auth/passkey/register/options").send({ password });
    expect(res.status).toBe(403);
  });

  it("requires the correct password", async () => {
    const agent = await signIn(owner);
    expect((await agent.post("/api/admin/auth/passkey/register/options").send({ password: "wrong" })).status).toBe(400);
  });

  it("requires a signed-in user", async () => {
    expect((await request(app).post("/api/admin/auth/passkey/register/options").send({ password })).status).toBe(401);
  });

  it("enrols an owner's phone and lists it", async () => {
    const agent = await signIn(owner);
    const res = await enrol(agent, "cred-owner-1");
    expect(res.status).toBe(201);
    expect(verifyReg.mock.calls[0][0]).toMatchObject({ requireUserVerification: true, expectedRPID: "localhost" });
    const list = await agent.get("/api/admin/auth/passkey");
    expect(list.body.allowed).toBe(true);
    expect(list.body.passkeys).toHaveLength(1);
  });

  it("rejects reusing an enrol challenge", async () => {
    const agent = await signIn(owner);
    await agent.post("/api/admin/auth/passkey/register/options").send({ password });
    const cookie = (await prisma.webAuthnChallenge.findFirst({ orderBy: { createdAt: "desc" } }))!.id;
    verifyReg.mockResolvedValue({
      verified: true,
      registrationInfo: { credential: { id: "cred-owner-reuse", publicKey: new Uint8Array([1]), counter: 0 } },
    });
    const first = await agent.post("/api/admin/auth/passkey/register/verify").set("Cookie", `bb_wa=${cookie}`).send({ response: fakeCredential("cred-owner-reuse") });
    expect(first.status).toBe(201);
    const again = await agent.post("/api/admin/auth/passkey/register/verify").set("Cookie", `bb_wa=${cookie}`).send({ response: fakeCredential("cred-owner-reuse2") });
    expect(again.status).toBe(400);
  });
});

describe("passkey login", () => {
  async function loginWith(credentialId: string, verified = true) {
    const agent = request.agent(app);
    const opts = await agent.post("/api/admin/auth/passkey/login/options").send({});
    expect(opts.status).toBe(200);
    expect(opts.body.options.userVerification).toBe("required");
    verifyAuth.mockResolvedValueOnce({ verified, authenticationInfo: { newCounter: 5 } });
    const res = await agent.post("/api/admin/auth/passkey/login/verify").send({ response: fakeCredential(credentialId) });
    return { agent, res };
  }

  it("issues the same staff session as a password login", async () => {
    const { agent, res } = await loginWith("cred-owner-1");
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ username: owner, role: "OWNER" });
    expect((await agent.get("/api/admin/auth/me")).body.user.username).toBe(owner);
    const pk = await prisma.staffPasskey.findUnique({ where: { credentialId: "cred-owner-1" } });
    expect(Number(pk!.counter)).toBe(5);
    expect(pk!.lastUsedAt).not.toBeNull();
  });

  it("rejects a failed verification", async () => {
    expect((await loginWith("cred-owner-1", false)).res.status).toBe(401);
  });

  it("rejects an unknown passkey", async () => {
    expect((await loginWith("cred-unknown")).res.status).toBe(401);
  });

  it("rejects a login challenge used twice", async () => {
    const agent = request.agent(app);
    await agent.post("/api/admin/auth/passkey/login/options").send({});
    const cookie = (await prisma.webAuthnChallenge.findFirst({ where: { purpose: "LOGIN" }, orderBy: { createdAt: "desc" } }))!.id;
    verifyAuth.mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 6 } });
    const send = () => request(app).post("/api/admin/auth/passkey/login/verify").set("Cookie", `bb_wa=${cookie}`).send({ response: fakeCredential("cred-owner-1") });
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(400);
  });

  it("rejects a demoted user and removes their passkeys", async () => {
    await prisma.user.update({ where: { username: owner }, data: { role: "STAFF" } });
    try {
      const { res } = await loginWith("cred-owner-1");
      expect(res.status).toBe(403);
      expect(verifyAuth).not.toHaveBeenCalled();
      const left = await prisma.staffPasskey.count({ where: { user: { username: owner } } });
      expect(left).toBe(0);
    } finally {
      await prisma.user.update({ where: { username: owner }, data: { role: "OWNER" } });
    }
  });
});

describe("passkey admin list", () => {
  it("lets owners see and revoke any passkey, not STAFF", async () => {
    const ownerAgent = await signIn(owner);
    expect((await enrol(ownerAgent, "cred-owner-2")).status).toBe(201);
    const staffAgent = await signIn(staff);
    expect((await staffAgent.get("/api/admin/passkeys")).status).toBe(403);
    const list = await ownerAgent.get("/api/admin/passkeys");
    const mine = list.body.passkeys.find((p: { user: { username: string } }) => p.user.username === owner);
    expect(mine).toBeTruthy();
    expect((await ownerAgent.delete(`/api/admin/passkeys/${mine.id}`)).status).toBe(204);
  });
});
