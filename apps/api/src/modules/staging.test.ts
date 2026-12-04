import argon2 from "argon2";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { cleanupTestCustomers, testPhone } from "../test/helpers.js";

const app = createApp();
const password = "staging-test-password-123";
const tester = "staging-test-tester";
const plain = "staging-test-plain";
let shopId = 0;

async function cleanup() {
  await prisma.user.deleteMany({ where: { username: { in: [tester, plain] } } });
  await prisma.location.deleteMany({ where: { code: "STG-A" } });
  await cleanupTestCustomers(8);
}

beforeAll(async () => {
  await cleanup();
  const passwordHash = await argon2.hash(password);
  await prisma.user.create({ data: { username: tester, name: "Stg Tester", role: "STAFF", isTester: true, passwordHash } });
  await prisma.user.create({ data: { username: plain, name: "Stg Plain", role: "OWNER", passwordHash } });
  shopId = (await prisma.location.create({ data: { name: "stg Shop A", code: "STG-A", billPrefix: "TSTG-A", type: "STORE" } })).id;
});
afterEach(() => {
  delete process.env.STAGING;
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

async function login(username: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/admin/auth/login").send({ username, password });
  return { agent, res };
}

describe("live site (STAGING unset)", () => {
  it("lets testers and others sign in with their real role, and has no role switch", async () => {
    expect((await login(plain)).res.status).toBe(200);
    const { agent, res } = await login(tester);
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe("STAFF");
    expect(res.body.user.tester).toBeUndefined();
    expect((await agent.post("/api/admin/auth/act-as").send({ role: "OWNER" })).status).toBe(404);
    expect((await agent.get("/api/admin/auth/act-as/shops")).status).toBe(404);
    expect((await agent.get("/api/admin/ops/testers")).status).toBe(403);
  });
});

describe("test site (STAGING=1)", () => {
  it("refuses non-testers", async () => {
    process.env.STAGING = "1";
    const { res } = await login(plain);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("Test site: tester accounts only");
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("ends a non-tester session made before the site was staging", async () => {
    const { agent } = await login(plain);
    process.env.STAGING = "1";
    expect((await agent.get("/api/admin/auth/me")).status).toBe(403);
  });

  it("refuses customer sign-in", async () => {
    process.env.STAGING = "1";
    const phone = testPhone(8, 1);
    const agent = request.agent(app);
    await agent.post("/api/auth/request-otp").send({ name: "Stg", phone });
    const otp = await prisma.otpRequest.findFirst({ where: { phone }, select: { otp: true } });
    const res = await agent.post("/api/auth/verify-otp").send({ phone, otp: otp?.otp ?? "000000" });
    expect(res.status).toBe(403);
  });

  it("lets a tester switch role and shops, and access follows the switch", async () => {
    process.env.STAGING = "1";
    const { agent, res } = await login(tester);
    expect(res.status).toBe(200);
    expect(res.body.user.tester).toEqual({ realRole: "STAFF", actingAs: null });
    expect((await agent.get("/api/admin/ops/testers")).status).toBe(403);

    const owner = await agent.post("/api/admin/auth/act-as").send({ role: "OWNER" });
    expect(owner.status).toBe(200);
    expect(owner.body.user).toMatchObject({ role: "OWNER", tester: { realRole: "STAFF", actingAs: "OWNER" } });
    expect((await agent.get("/api/admin/ops/testers")).status).toBe(200);

    const staff = await agent.post("/api/admin/auth/act-as").send({ role: "STAFF", shops: [shopId] });
    expect(staff.status).toBe(200);
    const me = (await agent.get("/api/admin/auth/me")).body.user;
    expect(me).toMatchObject({ role: "STAFF", allowedLocationIds: [shopId] });
    expect(me.shops).toBeUndefined();
    expect((await agent.get("/api/admin/ops/testers")).status).toBe(403);

    expect((await agent.post("/api/admin/auth/act-as").send({ role: "TEST" })).status).toBe(400);
    expect((await agent.post("/api/admin/auth/act-as").send({ role: "STAFF", shops: [999999999] })).status).toBe(400);
  });

  it("owner can mark a tester from ops", async () => {
    const { agent } = await login(plain);
    const target = await prisma.user.findUniqueOrThrow({ where: { username: plain } });
    expect((await agent.put(`/api/admin/ops/testers/${target.id}`).send({ isTester: true })).status).toBe(200);
    process.env.STAGING = "1";
    expect((await login(plain)).res.status).toBe(200);
    delete process.env.STAGING;
    await agent.put(`/api/admin/ops/testers/${target.id}`).send({ isTester: false });
    process.env.STAGING = "1";
    expect((await login(plain)).res.status).toBe(403);
  });
});
