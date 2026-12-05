import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A plain recorder rather than vi.fn: vitest fails a test when a vi.fn's returned promise rejects, even if it is handled.
const push = vi.hoisted(() => ({ calls: [] as unknown[][], fail: false }));
const sendPush = vi.hoisted(() => async (...args: unknown[]) => {
  push.calls.push(args);
  if (push.fail) throw new Error("push service down");
  return { sent: 1, removed: 0, held: 0, skipped: false };
});
vi.mock("../security/push.js", async (importOriginal) => ({ ...(await importOriginal<object>()), sendPush }));

const { createApp } = await import("../../app.js");
const { prisma } = await import("../../lib/prisma.js");
const { loginIpLimiter } = await import("../admin/routes.js");
const { todayYmd } = await import("./cash.js");

// Integration tests against the dev database. Every row created here is prefixed dcn- / DCN-TEST and removed again.
const app = createApp();
const username = "dcn-cashier";
const password = "dcn-correct-horse-battery";
const SHOP_CODE = "DCN-TEST-SHOP";
const today = todayYmd();
const denominations = (fiveHundreds: number) => ({ "500": fiveHundreds, "200": 0, "100": 0, "50": 0, "20": 0, "10": 0, coins: 0 });

let agent: ReturnType<typeof request.agent>;
let shopId = 0;
const tally = (fiveHundreds: number) =>
  agent.post("/api/admin/pos/day/tally").send({ locationId: shopId, denominations: denominations(fiveHundreds) }).expect(201);

async function cleanup() {
  const shop = await prisma.location.findUnique({ where: { code: SHOP_CODE } });
  if (shop) {
    const rows = await prisma.posDayClose.findMany({ where: { locationId: shop.id }, select: { id: true } });
    await prisma.securityAlert.deleteMany({ where: { key: { in: rows.map((r) => `day-close-${r.id}`) } } });
    await prisma.posDayClose.deleteMany({ where: { locationId: shop.id } });
    await prisma.posDayOpen.deleteMany({ where: { locationId: shop.id } });
  }
  await prisma.location.deleteMany({ where: { code: SHOP_CODE } });
  await prisma.auditLog.deleteMany({ where: { actor: { username } } });
  await prisma.user.deleteMany({ where: { username } });
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  const cashier = await prisma.user.create({
    data: { username, name: "Dcn Cashier", staffCode: "DCN7", role: "STAFF", passwordHash: await argon2.hash(password) },
  });
  shopId = (await prisma.location.create({ data: { name: "dcn Test Shop", code: SHOP_CODE, billPrefix: `T${SHOP_CODE}`, type: "STORE" } })).id;
  await prisma.staffLocation.create({ data: { userId: cashier.id, locationId: shopId } });
  agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
  await agent.post("/api/admin/pos/day/open").send({ locationId: shopId, openingFloat: 10_000 }).expect(201);
});

beforeEach(() => {
  push.calls = [];
  push.fail = false;
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("day close notification", () => {
  it("pushes one notification with the close amount, bills, variance and who closed", async () => {
    const res = await tally(1);
    await vi.waitFor(() => expect(push.calls).toHaveLength(1));
    const [category, payload] = push.calls[0];
    expect(category).toBe("DAY_CLOSE");
    expect(payload).toMatchObject({
      title: "Day closed · dcn Test Shop",
      body: `${today} · Closed ₹500 · 0 bills ₹0 · Variance +₹400 · by Dcn Cashier (DCN7)`,
      url: expect.stringContaining(`/reports/day-close?shop=${shopId}&day=${today}`),
    });
    expect(await prisma.auditLog.count({ where: { action: "pos.tally_saved", targetId: String(res.body.closed.id) } })).toBe(1);
  });

  it("says updated on a later close and a push failure never fails the close", async () => {
    push.fail = true;
    const res = await tally(0);
    expect(res.body.closed).toMatchObject({ saveCount: 2, countedCash: 0 });
    await vi.waitFor(() => expect(push.calls).toHaveLength(1));
    expect(push.calls[0][1]).toMatchObject({ title: "Day close updated · dcn Test Shop", body: expect.stringContaining("Variance -₹100") });
  });
});
