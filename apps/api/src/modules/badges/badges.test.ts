import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";

// Integration tests against the dev database. Every row created here is prefixed bdg- / BDG- and removed again.
const app = createApp();
const password = "bdg-correct-horse-battery";
const users = { owner: "bdg-owner", dev: "bdg-dev", store: "bdg-store", staffA: "bdg-staff-a" } as const;
const roles = { owner: "OWNER", dev: "DEVELOPER", store: "STORE_STAFF", staffA: "STAFF" } as const;
type Key = keyof typeof users;
const agents = {} as Record<Key, ReturnType<typeof request.agent>>;
const ids = {} as Record<Key, number>;
let shopA = 0;
let shopB = 0;
let mainId = 0;

const badges = async (who: Key, query: string) => {
  const res = await agents[who].get(`/api/admin/badges?${query}`);
  return { status: res.status, badges: res.body.badges as Record<string, number> };
};

async function cleanup() {
  const locs = await prisma.location.findMany({ where: { code: { startsWith: "BDG" } }, select: { id: true } });
  const locIds = locs.map((l) => l.id);
  const userIds = (await prisma.user.findMany({ where: { username: { in: Object.values(users) } }, select: { id: true } })).map((u) => u.id);
  await prisma.securityAlert.deleteMany({ where: { OR: [{ locationId: { in: locIds } }, { summary: { contains: "BDG" } }] } });
  await prisma.stockTransfer.deleteMany({ where: { OR: [{ fromLocationId: { in: locIds } }, { toLocationId: { in: locIds } }] } });
  await prisma.attendance.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.location.deleteMany({ where: { id: { in: locIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  const passwordHash = await argon2.hash(password);
  shopA = (await prisma.location.create({ data: { name: "BDG Shop A", code: "BDG-A", type: "STORE" } })).id;
  shopB = (await prisma.location.create({ data: { name: "BDG Shop B", code: "BDG-B", type: "STORE" } })).id;
  mainId = (await prisma.location.findUniqueOrThrow({ where: { code: "MAIN" } })).id;
  for (const key of Object.keys(users) as Key[]) {
    ids[key] = (await prisma.user.create({ data: { username: users[key], name: `BDG ${key}`, role: roles[key], passwordHash } })).id;
  }
  await prisma.staffLocation.create({ data: { userId: ids.staffA, locationId: shopA } });
  for (const key of Object.keys(users) as Key[]) {
    agents[key] = request.agent(app);
    await agents[key].post("/api/admin/auth/login").send({ username: users[key], password }).expect(200);
  }
});

afterAll(cleanup);

describe("GET /api/admin/badges", () => {
  it("needs a staff session and a known app", async () => {
    expect((await request(app).get("/api/admin/badges?app=store")).status).toBe(401);
    expect((await badges("owner", "app=nope")).status).toBe(400);
    expect((await badges("owner", "app=pos")).status).toBe(400);
  });

  it("scopes POS counts to the shops a STAFF member is assigned to", async () => {
    expect((await badges("staffA", `app=pos&locationId=${shopA}`)).status).toBe(200);
    expect((await badges("staffA", `app=pos&locationId=${shopB}`)).status).toBe(403);
  });

  it("counts an incoming transfer for the shop and drops it once received", async () => {
    const before = (await badges("staffA", `app=pos&locationId=${shopA}`)).badges.stock;
    const transfer = await prisma.stockTransfer.create({
      data: { number: `BDG-${Date.now()}`, fromLocationId: mainId, toLocationId: shopA, status: "SENT", sentAt: new Date(), createdById: ids.owner },
    });
    expect((await badges("staffA", `app=pos&locationId=${shopA}`)).badges.stock).toBe(before + 1);
    expect((await badges("owner", `app=pos&locationId=${shopB}`)).badges.stock).toBe(0);
    await prisma.stockTransfer.update({ where: { id: transfer.id }, data: { status: "RECEIVED", receivedAt: new Date() } });
    expect((await badges("staffA", `app=pos&locationId=${shopA}`)).badges.stock).toBe(before);
  });

  it("shows the check-in dot until the staff member checks in today", async () => {
    expect((await badges("staffA", `app=pos&locationId=${shopA}`)).badges.attendance).toBe(1);
    expect((await badges("owner", `app=pos&locationId=${shopA}`)).badges.attendance).toBe(0);
    await agents.staffA.post("/api/admin/attendance/me/check-in").send({ locationId: shopA }).expect(201);
    expect((await badges("staffA", `app=pos&locationId=${shopA}`)).badges.attendance).toBe(0);
  });

  it("gives STAFF no store-side counts and STORE_STAFF no purchase bills", async () => {
    const staff = (await badges("staffA", "app=store")).badges;
    expect(staff.transfers).toBeUndefined();
    expect(staff.purchaseBills).toBeUndefined();
    const store = (await badges("store", "app=store")).badges;
    expect(typeof store.transfers).toBe("number");
    expect(store.purchaseBills).toBe(0);
  });

  it("never counts SECURITY alerts for an OWNER, but does for a DEVELOPER", async () => {
    const devBefore = (await badges("dev", "app=ops")).badges.security;
    await prisma.securityAlert.create({ data: { category: "SECURITY", kind: "test", key: "bdg", app: "ops", summary: "BDG test alert" } });
    expect((await badges("owner", "app=ops")).badges.security).toBe(0);
    expect((await badges("dev", "app=ops")).badges.security).toBe(devBefore + 1);
    expect((await badges("store", "app=ops")).badges).toEqual({});
  });
});
