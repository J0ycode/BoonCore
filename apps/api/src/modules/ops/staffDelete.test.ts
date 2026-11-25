import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import type { StaffRole } from "../../generated/prisma/enums.js";
import { prisma } from "../../lib/prisma.js";
import { cleanupTestCustomers, testPhone } from "../../test/helpers.js";
import { loginIpLimiter } from "../admin/routes.js";
import { reauthLimiter } from "../credentials/reauth.js";
import { newWidgetToken } from "../widget/service.js";

const app = createApp();
const GROUP = 12;
const password = "sdel-test-password";
/** Every test account's name starts with this, so cleanup finds them after the login ID becomes a tombstone. */
const NAME = "sdel ";

async function cleanup() {
  await cleanupTestCustomers(GROUP);
  const ids = (await prisma.user.findMany({ where: { name: { startsWith: NAME } }, select: { id: true } })).map((u) => u.id);
  await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.widgetToken.deleteMany({ where: { name: { startsWith: NAME } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.location.deleteMany({ where: { code: "SDEL-A" } });
}

async function make(key: string, role: StaffRole, lastLoginAt: Date | null = null) {
  const passwordHash = await argon2.hash(password);
  const user = await prisma.user.create({ data: { username: `sdel-${key}`, name: `${NAME}${key}`, email: `sdel-${key}@example.test`, role, passwordHash, lastLoginAt } });
  return user.id;
}

async function login(username: string) {
  loginIpLimiter.reset();
  const agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
  return agent;
}

function del(agent: ReturnType<typeof request.agent>, id: number, confirmName: string) {
  reauthLimiter.reset();
  return agent.delete(`/api/admin/ops/staff/${id}`).send({ confirm: confirmName, reason: "left the shop", password });
}

let dev: ReturnType<typeof request.agent>;
let owner: ReturnType<typeof request.agent>;
const ids: Record<string, number> = {};

beforeAll(async () => {
  await cleanup();
  ids.dev = await make("dev", "DEVELOPER");
  ids.owner = await make("owner", "OWNER");
  dev = await login("sdel-dev");
  owner = await login("sdel-owner");
});

afterAll(cleanup);

describe("deleting staff", () => {
  it("revokes the widget keys the deleted user created, on both delete paths", async () => {
    const widget = (token: string) => request(app).get("/api/widget/today-sales").set("Authorization", `Bearer ${token}`);
    for (const [key, lastLoginAt, result] of [
      ["wfresh", null, "removed"],
      ["wused", new Date(), "closed"],
    ] as const) {
      const id = await make(key, "OWNER", lastLoginAt);
      const { token, tokenHash } = newWidgetToken();
      await prisma.widgetToken.create({ data: { name: `${NAME}${key}`, tokenHash, createdById: id } });
      await widget(token).expect(200);
      await del(owner, id, `SDEL ${key.toUpperCase()} `).expect(200, { result });
      await widget(token).expect(401);
      const row = await prisma.widgetToken.findUnique({ where: { tokenHash } });
      expect(row?.revokedAt).not.toBeNull();
    }
  });

  it("removes an account with no history", async () => {
    const id = await make("fresh", "STAFF");
    await del(owner, id, "SDEL FRESH ").expect(200, { result: "removed" });
    expect(await prisma.user.findUnique({ where: { id } })).toBeNull();
    const entry = await prisma.auditLog.findFirst({ where: { action: "staff.delete", targetId: String(id) } });
    expect(entry?.fields).toEqual(["reason:left the shop", "result:removed"]);
  });

  it("closes an account with history: no login, login ID and email reusable, old bills keep the name", async () => {
    const id = await make("cashier", "STAFF", new Date());
    const cashier = await login("sdel-cashier");
    const shop = await prisma.location.create({ data: { name: "sdel Shop", code: "SDEL-A", billPrefix: "TSDEL", type: "STORE" } });
    const customer = await prisma.customer.create({ data: { name: "sdel Customer", phone: testPhone(GROUP, 1) } });
    const order = await prisma.order.create({
      data: {
        orderNo: "TSDEL-1",
        customerId: customer.id,
        channel: "POS",
        status: "DELIVERED",
        shipName: "sdel",
        shipPhone: customer.phone,
        shipLine1: "Shop",
        shipCity: "Kochi",
        shipState: "Kerala",
        shipPincode: "682001",
        subtotal: 100,
        total: 100,
        posSale: { create: { locationId: shop.id, cashierId: id, cashierName: "sdel cashier" } },
      },
    });
    await prisma.staffLocation.create({ data: { userId: id, locationId: shop.id } });

    await del(owner, id, "wrong name").expect(400);
    await del(owner, id, "sdel cashier").expect(200, { result: "closed" });

    const row = await prisma.user.findUniqueOrThrow({ where: { id }, include: { locations: true } });
    expect(row).toMatchObject({ active: false, email: null, name: "sdel cashier", locations: [] });
    expect(row.deletedAt).not.toBeNull();
    expect(row.username).not.toBe("sdel-cashier");
    // The old session is revoked and the old login no longer works.
    await cashier.get("/api/admin/auth/me").expect(401);
    loginIpLimiter.reset();
    await request(app).post("/api/admin/auth/login").send({ username: "sdel-cashier", password }).expect(401);
    // The bill keeps the cashier's name.
    const sale = await prisma.posSale.findUniqueOrThrow({ where: { orderId: order.id } });
    expect(sale).toMatchObject({ cashierId: id, cashierName: "sdel cashier" });
    // The login ID and email are free again.
    await make("cashier", "STAFF");
    // A deleted account cannot be edited back to life or deleted twice.
    reauthLimiter.reset();
    await dev.patch(`/api/admin/ops/staff/${id}`).send({ active: true, currentPassword: password }).expect(404);
    await del(owner, id, "sdel cashier").expect(400);
    const list = await dev.get("/api/admin/ops/staff").expect(200);
    expect(list.body.staff.find((s: { id: number }) => s.id === id).deletedAt).not.toBeNull();
  });

  it("enforces who may delete whom", async () => {
    const staffId = await make("plain", "STAFF");
    const staffAgent = await login("sdel-plain");
    await del(staffAgent, ids.owner, "sdel owner").expect(403);
    await del(owner, ids.owner, "sdel owner").expect(400);
    await del(dev, ids.dev, "sdel dev").expect(400);
    await del(owner, ids.dev, "sdel dev").expect(403);
    const otherDev = await make("dev2", "DEVELOPER");
    await del(dev, otherDev, "sdel dev2").expect(200);
    await del(dev, staffId, "sdel plain").expect(200);
  });

  it("keeps the last active owner", async () => {
    const others = await prisma.user.findMany({ where: { role: "OWNER", active: true, id: { not: ids.owner } }, select: { id: true } });
    const otherIds = others.map((o) => o.id);
    await prisma.user.updateMany({ where: { id: { in: otherIds } }, data: { active: false } });
    try {
      await del(dev, ids.owner, "sdel owner").expect(400, { error: "The last active owner cannot be deleted" });
      const second = await make("owner2", "OWNER");
      await del(dev, second, "sdel owner2").expect(200);
    } finally {
      await prisma.user.updateMany({ where: { id: { in: otherIds } }, data: { active: true } });
    }
  });
});
