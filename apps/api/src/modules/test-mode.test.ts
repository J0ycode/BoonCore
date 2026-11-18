import { execSync } from "node:child_process";
import path from "node:path";
import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { sandboxTools, sandboxUrl } from "../lib/testSandbox.js";
import { loginIpLimiter } from "./admin/routes.js";

const app = createApp();
const password = "tmode-test-password";
const apiDir = path.resolve(import.meta.dirname, "../..");
let sandbox: PrismaClient;

// The test machine has no pg_dump: the "copy" builds the sandbox schema from the migrations instead.
vi.spyOn(sandboxTools, "copyDatabase").mockImplementation(async (_from, to) => {
  execSync("npx prisma migrate deploy", { cwd: apiDir, env: { ...process.env, DATABASE_URL: to }, stdio: "pipe" });
});

async function login(body: Record<string, unknown>) {
  loginIpLimiter.reset();
  const agent = request.agent(app);
  const res = await agent.post("/api/admin/auth/login").send({ password, ...body });
  return { agent, res };
}

async function cleanup() {
  await prisma.location.deleteMany({ where: { code: { startsWith: "TMODE-" } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "tmode-" } } });
}

beforeAll(async () => {
  await cleanup();
  const passwordHash = await argon2.hash(password);
  await prisma.user.create({ data: { username: "tmode-tester", name: "tmode Tester", role: "TEST", passwordHash } });
  await prisma.user.create({ data: { username: "tmode-owner", name: "tmode Owner", role: "OWNER", passwordHash } });
  sandbox = new PrismaClient({ adapter: new PrismaPg({ connectionString: sandboxUrl() }) });
}, 120_000);

afterAll(async () => {
  await cleanup();
  await sandbox.$disconnect();
});

describe("TEST role", () => {
  it("asks for a role after the password, then signs in as that role in test mode", async () => {
    const first = await login({ username: "tmode-tester" });
    expect(first.res.status).toBe(200);
    expect(first.res.body).toEqual({ chooseTestRole: true, roles: ["OWNER", "DEVELOPER", "STORE_STAFF", "STAFF"] });
    expect(first.res.headers["set-cookie"]).toBeUndefined();

    const { agent, res } = await login({ username: "tmode-tester", testRole: "STORE_STAFF" });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ role: "STORE_STAFF", testMode: true, username: "test-sandbox-store-staff" });
    const me = await agent.get("/api/admin/auth/me").expect(200);
    expect(me.body.user).toMatchObject({ role: "STORE_STAFF", testMode: true });
    // Store staff cannot reach owner areas, in test mode too.
    await agent.get("/api/admin/ops/test-sandbox").expect(403);
  }, 120_000);

  it("writes go to the test copy, never to the live database", async () => {
    const { agent } = await login({ username: "tmode-tester", testRole: "OWNER" });
    await agent.post("/api/admin/inventory/locations").send({ name: "tmode Test Shop", code: "TMODE-SHOP", type: "STORE" }).expect(201);
    expect(await prisma.location.count({ where: { code: "TMODE-SHOP" } })).toBe(0);
    expect(await sandbox.location.count({ where: { code: "TMODE-SHOP" } })).toBe(1);
    await sandbox.location.deleteMany({ where: { code: "TMODE-SHOP" } });
  }, 120_000);

  it("keeps an image upload (multer callback) in the test copy", async () => {
    const category = await sandbox.category.upsert({ where: { slug: "tmode-cat" }, create: { name: "tmode Cat", slug: "tmode-cat" }, update: {} });
    const product = await sandbox.product.create({
      data: { name: "tmode Upload", slug: `tmode-upload-${Date.now()}`, description: "t", price: 100, mrp: 100, categoryId: category.id },
    });
    const png = Buffer.from(
      "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000970485973000003e8000003e801b57b526b0000000d494441540899636060606000000005000187a14ed40000000049454e44ae426082",
      "hex",
    );
    const { agent } = await login({ username: "tmode-tester", testRole: "OWNER" });
    const res = await agent.post(`/api/admin/products/${product.id}/images`).attach("images", png, { filename: "a.png", contentType: "image/png" });
    expect(res.status).toBeLessThan(300);
    const saved = await sandbox.productImage.findMany({ where: { productId: product.id } });
    expect(saved).toHaveLength(1);
    expect(await prisma.productImage.count({ where: { url: saved[0].url } })).toBe(0);
    await sandbox.product.delete({ where: { id: product.id } });
  }, 120_000);

  it("keeps the vault, service settings and test-copy reset out of test mode", async () => {
    const { agent } = await login({ username: "tmode-tester", testRole: "DEVELOPER" });
    expect((await agent.get("/api/admin/ops/vault")).status).toBe(403);
    expect((await agent.post("/api/admin/ops/test-sandbox/reset")).status).toBe(403);
    expect((await agent.post("/api/admin/auth/password").send({ currentPassword: password, newPassword: "something-new" })).status).toBe(403);
  }, 120_000);

  it("rejects a test role on a normal login's token and a TEST login without one", async () => {
    const owner = await login({ username: "tmode-owner", testRole: "STAFF" });
    // A normal account ignores testRole and signs in as itself.
    expect(owner.res.body.user).toMatchObject({ role: "OWNER" });
    expect(owner.res.body.user.testMode).toBeUndefined();
    const me = await owner.agent.get("/api/admin/auth/me").expect(200);
    expect(me.body.user.role).toBe("OWNER");
  });

  it("lets a normal owner reset the test copy", async () => {
    const { agent } = await login({ username: "tmode-owner" });
    await sandbox.location.upsert({ where: { code: "TMODE-LEFT" }, create: { name: "tmode Leftover", code: "TMODE-LEFT", type: "STORE" }, update: {} });
    await sandbox.$disconnect();
    const res = await agent.post("/api/admin/ops/test-sandbox/reset").expect(200);
    expect(res.body.lastResetAt).toBeTruthy();
    sandbox = new PrismaClient({ adapter: new PrismaPg({ connectionString: sandboxUrl() }) });
    expect(await sandbox.location.count({ where: { code: "TMODE-LEFT" } })).toBe(0);
    expect(await sandbox.user.count({ where: { username: { startsWith: "test-sandbox-" } } })).toBe(4);
  }, 180_000);
});
