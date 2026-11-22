import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { flushActivity } from "../activity/log.js";
import { loginIpLimiter } from "../admin/routes.js";
import { cashTotals, expectedCashFor, todayYmd } from "./cash.js";
import { approvalLimiter } from "./service.js";

const app = createApp();
type Agent = ReturnType<typeof request.agent>;
const SHOP_A = "CASH-TEST-A";
const SHOP_B = "CASH-TEST-B";
const users = {
  staff: { username: "cash-staff", password: "cash-staff-horse-battery", name: "Cash Staff", role: "STAFF" as const },
  staffB: { username: "cash-staff-b", password: "cash-staffb-horse-battery", name: "Cash Staff B", role: "STAFF" as const },
  owner: { username: "cash-owner", password: "cash-owner-staple-battery", name: "Cash Owner", role: "OWNER" as const },
  store: { username: "cash-store", password: "cash-store-staple-battery", name: "Cash Store", role: "STORE_STAFF" as const },
};
const usernames = Object.values(users).map((u) => u.username);
const approval = { username: users.owner.username, password: users.owner.password };

const today = todayYmd();
const shift = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const zeroClose = {
  saleCount: 0,
  grossSales: 0,
  discounts: 0,
  netSales: 0,
  cashSales: 0,
  cardSales: 0,
  upiSales: 0,
  returnCount: 0,
  refunds: 0,
  cashRefunds: 0,
  cardRefunds: 0,
  upiRefunds: 0,
  cashInDrawer: 0,
  saveCount: 1,
  lastSavedById: 0,
  lastSavedByName: "test",
  finalizedAt: new Date(),
};

let shopA = 0;
let shopB = 0;
let ownerId = 0;
const as: Record<keyof typeof users, Agent> = {} as Record<keyof typeof users, Agent>;

async function cleanup() {
  const shops = await prisma.location.findMany({ where: { code: { in: [SHOP_A, SHOP_B] } }, select: { id: true } });
  const ids = shops.map((s) => s.id);
  await prisma.securityAlert.deleteMany({ where: { kind: "pos-withdrawal", summary: { startsWith: "Cash withdrawal at Cash Test " } } });
  await prisma.posCashEntry.deleteMany({ where: { locationId: { in: ids } } });
  await prisma.posDayClose.deleteMany({ where: { locationId: { in: ids } } });
  await prisma.posDayOpen.deleteMany({ where: { locationId: { in: ids } } });
  await prisma.location.deleteMany({ where: { id: { in: ids } } });
  await prisma.auditLog.deleteMany({ where: { actor: { username: { in: usernames } } } });
  await prisma.activityLog.deleteMany({ where: { route: { startsWith: "/api/admin/pos/cash" }, actorName: { in: Object.values(users).map((u) => u.name) } } });
  await prisma.user.deleteMany({ where: { username: { in: usernames } } });
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  approvalLimiter.reset();
  shopA = (await prisma.location.create({ data: { name: "Cash Test A", code: SHOP_A, billPrefix: `T${SHOP_A}`, type: "STORE" } })).id;
  shopB = (await prisma.location.create({ data: { name: "Cash Test B", code: SHOP_B, billPrefix: `T${SHOP_B}`, type: "STORE" } })).id;
  for (const [key, u] of Object.entries(users) as [keyof typeof users, (typeof users)[keyof typeof users]][]) {
    const created = await prisma.user.create({
      data: { username: u.username, name: u.name, role: u.role, passwordHash: await argon2.hash(u.password) },
    });
    if (key === "owner") ownerId = created.id;
    if (key === "staff") await prisma.staffLocation.create({ data: { userId: created.id, locationId: shopA } });
    if (key === "store") await prisma.staffLocation.create({ data: { userId: created.id, locationId: shopA } });
    if (key === "staffB") await prisma.staffLocation.create({ data: { userId: created.id, locationId: shopB } });
    as[key] = request.agent(app);
    await as[key].post("/api/admin/auth/login").send({ username: u.username, password: u.password }).expect(200);
  }
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

const add = (who: Agent, body: Record<string, unknown>) => who.post("/api/admin/pos/cash").send({ locationId: shopA, ...body });
const suggestion = (day?: string) =>
  as.staff.get("/api/admin/pos/day/opening-suggestion").query({ locationId: shopA, ...(day && { day }) }).expect(200);

describe("pos cash drawer", () => {
  it("cash-first day needs a manual float", async () => {
    expect((await suggestion()).body.suggestion).toBeNull();
    const carried = await as.staff.post("/api/admin/pos/day/open").send({ locationId: shopA, floatSource: "CARRIED" });
    expect(carried.status).toBe(409);
    expect((await as.staff.post("/api/admin/pos/day/open").send({ locationId: shopA })).status).toBe(400);
    const manual = await as.staff.post("/api/admin/pos/day/open").send({ locationId: shopA, openingFloat: 100_000 }).expect(201);
    expect(manual.body.opened).toMatchObject({ openingFloat: 100_000, floatSource: "MANUAL", overrideReason: null, carriedFromDay: null });
  });

  it("cash-suggests the last closed day's counted cash and needs a reason to override", async () => {
    await prisma.posDayClose.create({
      data: { ...zeroClose, locationId: shopA, day: shift(-3), openingFloat: 70_000, expectedCash: 81_000, countedCash: 80_000, variance: -1_000 },
    });
    // A day opened but never closed is skipped.
    await prisma.posDayOpen.create({ data: { locationId: shopA, day: shift(-2), openingFloat: 5, openedById: 0, openedByName: "test" } });
    expect((await suggestion()).body.suggestion).toEqual({ amount: 80_000, fromDay: shift(-3), counted: true });

    const noReason = await as.staff.post("/api/admin/pos/day/open").send({ locationId: shopA, openingFloat: 90_000 });
    expect(noReason.status).toBe(400);
    expect(noReason.body.overrideReasonRequired).toBe(true);
    const overridden = await as.staff
      .post("/api/admin/pos/day/open")
      .send({ locationId: shopA, openingFloat: 90_000, overrideReason: "Owner added change" })
      .expect(201);
    expect(overridden.body.opened).toMatchObject({ openingFloat: 90_000, floatSource: "MANUAL", overrideReason: "Owner added change" });
    expect(await prisma.auditLog.count({ where: { action: "pos.float_overridden", targetId: String(shopA) } })).toBe(1);

    const carried = await as.staff.post("/api/admin/pos/day/open").send({ locationId: shopA, floatSource: "CARRIED", openingFloat: 1 }).expect(201);
    expect(carried.body.opened).toMatchObject({ openingFloat: 80_000, floatSource: "CARRIED", carriedFromDay: shift(-3), overrideReason: null });
  });

  it("cash-staff add expenses and cash in, validated per category", async () => {
    const expense = await add(as.staff, { type: "EXPENSE", category: "TEA_SNACKS", amount: 12_000 }).expect(201);
    expect(expense.body.entry).toMatchObject({ type: "EXPENSE", categoryLabel: "Tea & snacks", createdByName: "Cash Staff", day: today });
    await add(as.staff, { type: "PAY_IN", category: "CHANGE_TOP_UP", amount: 50_000 }).expect(201);
    expect((await add(as.staff, { type: "EXPENSE", category: "BANK_DEPOSIT", amount: 100 })).status).toBe(400);
    expect((await add(as.staff, { type: "EXPENSE", category: "OTHER", amount: 100 })).status).toBe(400);
    expect((await add(as.staff, { type: "EXPENSE", category: "CLEANING", amount: 0 })).status).toBe(400);
    expect((await add(as.staff, { type: "EXPENSE", category: "OTHER", amount: 100, note: "x".repeat(301) })).status).toBe(400);
    await add(as.staff, { type: "EXPENSE", category: "OTHER", amount: 3_000, note: "Batteries" }).expect(201);
    expect(await prisma.auditLog.count({ where: { action: "pos.cash_expense", actor: { username: users.staff.username } } })).toBe(2);
    // Let the response "finish" handler queue the feed row before flushing.
    await new Promise((r) => setTimeout(r, 50));
    await flushActivity();
    const feed = await prisma.activityLog.findFirst({ where: { route: "/api/admin/pos/cash", targetId: String(shopA), status: 201 }, orderBy: { id: "asc" } });
    expect(feed?.summary).toBe("Cash Staff recorded ₹120 expense (Tea & snacks) at Cash Test A");
  });

  it("cash-withdrawals need no approver and notify the owners only", async () => {
    const approved = await add(as.staff, { type: "WITHDRAWAL", category: "OWNER_WITHDRAWAL", amount: 20_000, note: "Rent" }).expect(201);
    expect(approved.body.entry.approverName).toBeNull();
    const row = await prisma.posCashEntry.findUniqueOrThrow({ where: { id: approved.body.entry.id } });
    expect(row.approverId).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: "pos.cash_withdrawal", actor: { username: users.staff.username } } })).toBe(1);
    // An old POS that still sends approver credentials is not refused.
    const store = await add(as.store, { type: "WITHDRAWAL", category: "BANK_DEPOSIT", amount: 5_000, approval }).expect(201);
    expect((await add(as.store, { type: "WITHDRAWAL", category: "BANK_DEPOSIT", amount: 5_000, locationId: shopB })).status).toBe(403);
    expect((await add(as.staffB, { type: "WITHDRAWAL", category: "BANK_DEPOSIT", amount: 5_000 })).status).toBe(403);
    const direct = await add(as.owner, { type: "WITHDRAWAL", category: "BANK_DEPOSIT", amount: 10_000 }).expect(201);
    expect(direct.body.entry.approverName).toBeNull();

    const keys = [approved, store, direct].map((r) => `pos-withdrawal-${r.body.entry.id}`);
    await expect.poll(() => prisma.securityAlert.count({ where: { dedupeKey: { in: keys } } })).toBe(3);
    const alert = await prisma.securityAlert.findUniqueOrThrow({ where: { dedupeKey: keys[0] } });
    expect(alert).toMatchObject({ category: "SALE", kind: "pos-withdrawal", app: "pos", actorUserId: row.createdById });
    expect(alert.summary).toMatch(/^Cash withdrawal at Cash Test A: ₹200 \(Owner withdrawal: Rent\), by Cash Staff at .+ IST$/);
    const ownerList = await as.owner.get("/api/admin/notifications").expect(200);
    const seen = ownerList.body.items.filter((n: { kind: string }) => n.kind === "pos-withdrawal").map((n: { summary: string }) => n.summary);
    expect(seen).toContain(alert.summary);
    // The owner's own withdrawal is not announced back to them.
    expect(seen.some((t: string) => t.includes("₹100 "))).toBe(false);
    for (const agent of [as.staff, as.staffB, as.store]) expect((await agent.get("/api/admin/notifications")).status).toBe(403);
    await prisma.posCashEntry.delete({ where: { id: store.body.entry.id } });
  });

  it("cash-blocks other shops", async () => {
    expect((await add(as.staffB, { type: "EXPENSE", category: "CLEANING", amount: 500 })).status).toBe(403);
    expect((await as.staffB.get("/api/admin/pos/cash").query({ locationId: shopA })).status).toBe(403);
    const entry = await prisma.posCashEntry.findFirstOrThrow({ where: { locationId: shopA } });
    expect((await as.staffB.post(`/api/admin/pos/cash/${entry.id}/void`).send({ reason: "not mine" })).status).toBe(403);
  });

  it("cash-void rules: own within 15 minutes, owner any time, reason required", async () => {
    const own = (await add(as.staff, { type: "EXPENSE", category: "TRANSPORT", amount: 7_000 }).expect(201)).body.entry;
    expect((await as.staff.post(`/api/admin/pos/cash/${own.id}/void`).send({})).status).toBe(400);
    const voided = await as.staff.post(`/api/admin/pos/cash/${own.id}/void`).send({ reason: "Typed twice" }).expect(200);
    expect(voided.body.entry).toMatchObject({ voidedByName: "Cash Staff", voidReason: "Typed twice" });
    expect((await as.staff.post(`/api/admin/pos/cash/${own.id}/void`).send({ reason: "again" })).status).toBe(409);

    const ownerEntry = (await add(as.owner, { type: "EXPENSE", category: "SUPPLIES", amount: 4_000 }).expect(201)).body.entry;
    expect((await as.staff.post(`/api/admin/pos/cash/${ownerEntry.id}/void`).send({ reason: "not mine" })).status).toBe(403);

    const old = (await add(as.staff, { type: "EXPENSE", category: "REPAIRS", amount: 9_000 }).expect(201)).body.entry;
    await prisma.posCashEntry.update({ where: { id: old.id }, data: { createdAt: new Date(Date.now() - 16 * 60_000) } });
    expect((await as.staff.post(`/api/admin/pos/cash/${old.id}/void`).send({ reason: "too late" })).status).toBe(403);
    await as.owner.post(`/api/admin/pos/cash/${old.id}/void`).send({ reason: "Wrong shop" }).expect(200);
  });

  it("cash-expected cash counts every type and leaves out voided entries", async () => {
    const { body } = await as.staff.get("/api/admin/pos/day").query({ locationId: shopA }).expect(200);
    // Live: expenses 120 + 30 + 40 = 190, cash in 500, withdrawals 200 + 100 = 300. Voided 70 and 90 are left out.
    expect(body.report).toMatchObject({ openingFloat: 80_000, expensesTotal: 19_000, payInsTotal: 50_000, withdrawalsTotal: 30_000 });
    expect(body.report.expectedCash).toBe(80_000 + 50_000 - 19_000 - 30_000);
    expect(body.cashEntries).toHaveLength(8);
  });

  it("cash-tally save stores the totals and blocks no entries or voids", async () => {
    const denominations = { "500": 1, "200": 0, "100": 0, "50": 0, "20": 0, "10": 0, coins: 0 };
    await as.staff.post("/api/admin/pos/day/tally").send({ locationId: shopA, denominations: { ...denominations, "500": 3 } }).expect(201);
    const late = await add(as.staff, { type: "EXPENSE", category: "CLEANING", amount: 500 }).expect(201);
    await as.staff.post(`/api/admin/pos/cash/${late.body.entry.id}/void`).send({ reason: "typed twice" }).expect(200);
    const closed = await as.staff.post("/api/admin/pos/day/tally").send({ locationId: shopA, denominations }).expect(201);
    expect(closed.body.closed).toMatchObject({
      saveCount: 2,
      lastSavedByName: "Cash Staff",
      finalizedAt: null,
      openingFloat: 80_000,
      expensesTotal: 19_000,
      withdrawalsTotal: 30_000,
      payInsTotal: 50_000,
      expectedCash: 81_000,
      countedCash: 50_000,
      variance: -31_000,
    });
    expect(await prisma.auditLog.count({ where: { action: "pos.tally_saved", targetId: String(closed.body.closed.id) } })).toBe(2);
    // Tomorrow starts with what was counted, which already reflects today's withdrawals.
    expect((await suggestion(shift(1))).body.suggestion).toEqual({ amount: 50_000, fromDay: today, counted: true });
  });

  it("cash-ops report totals per category and shop, with CSV, owners only", async () => {
    const query = { from: shift(-3), to: today, locationId: shopA };
    const { body } = await as.owner.get("/api/admin/ops/reports/cash").query(query).expect(200);
    expect(body.totals).toEqual({ expenses: 19_000, withdrawals: 30_000, payIns: 50_000, count: 6, voidedCount: 3 });
    expect(body.byCategory.find((c: { category: string }) => c.category === "TEA_SNACKS")).toMatchObject({ amount: 12_000, count: 1 });
    expect(body.byShop).toEqual([{ locationId: shopA, name: "Cash Test A", expenses: 19_000, withdrawals: 30_000, payIns: 50_000 }]);
    expect(body.daily.find((d: { day: string }) => d.day === today)).toMatchObject({ closed: false, tallySaved: true, countedCash: 50_000, variance: -31_000 });
    expect(body.entries).toHaveLength(9);
    const expensesOnly = await as.owner.get("/api/admin/ops/reports/cash").query({ ...query, type: "EXPENSE" }).expect(200);
    expect(expensesOnly.body.totals).toMatchObject({ expenses: 19_000, withdrawals: 0, payIns: 0 });

    const csv = await as.owner.get("/api/admin/ops/reports/cash/export.csv").query(query).expect(200);
    expect(csv.headers["content-type"]).toMatch(/text\/csv/);
    expect(csv.text).toContain("Tea & snacks");
    expect(csv.text.trim().split("\r\n")).toHaveLength(10);

    expect((await as.staff.get("/api/admin/ops/reports/cash").query(query)).status).toBe(403);
    expect((await as.store.get("/api/admin/ops/reports/cash").query(query)).status).toBe(403);
  });
});

describe("cash math", () => {
  it("cash-totals skip voided entries", () => {
    const t = cashTotals([
      { type: "EXPENSE", amount: 100, voidedAt: null },
      { type: "EXPENSE", amount: 999, voidedAt: new Date() },
      { type: "WITHDRAWAL", amount: 50, voidedAt: null },
      { type: "PAY_IN", amount: 30, voidedAt: null },
    ]);
    expect(t).toEqual({ expensesTotal: 100, withdrawalsTotal: 50, payInsTotal: 30 });
    expect(expectedCashFor(1_000, 200, t)).toBe(1_000 + 200 + 30 - 100 - 50);
  });
});
