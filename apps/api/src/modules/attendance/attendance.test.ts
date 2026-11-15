import { readFile } from "node:fs/promises";
import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";
import { DEFAULT_POS_SETTINGS } from "../pos/service.js";
import { istYmd, monthDays, summarise } from "./service.js";

// Integration tests against the dev database. Every row created here is prefixed att- and removed again.
const app = createApp();
const password = "att-correct-horse-battery";
const USERS = { staff: "att-staff", store: "att-store", owner: "att-owner" } as const;
const SHOP = "ATT-SHOP";
const OTHER = "ATT-OTHER";
const SLUG = "att-test-product";
const POS_SETTING_KEYS = ["posMaxLineDiscountPct", "posMaxBillDiscountPct", "posRoundOff"];
type Agent = ReturnType<typeof request.agent>;

const agents = {} as Record<keyof typeof USERS, Agent>;
const ids = { staff: 0, store: 0, owner: 0, shop: 0, other: 0, variant: 0 };
let savedSettings: { key: string; value: string }[] = [];

/** Previous IST month as YYYY-MM, so report maths does not depend on today's date. */
const previousMonth = () => {
  const [y, m] = istYmd().slice(0, 7).split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

async function cleanup() {
  const usernames = Object.values(USERS);
  const locations = await prisma.location.findMany({ where: { code: { in: [SHOP, OTHER] } }, select: { id: true } });
  const locationIds = locations.map((l) => l.id);
  await prisma.attendance.deleteMany({ where: { OR: [{ user: { username: { in: usernames } } }, { locationId: { in: locationIds } }] } });
  const orders = await prisma.posSale.findMany({ where: { locationId: { in: locationIds } }, select: { orderId: true } });
  await prisma.order.deleteMany({ where: { id: { in: orders.map((o) => o.orderId) } } });
  await prisma.stockMovement.deleteMany({ where: { variant: { product: { slug: SLUG } } } });
  await prisma.product.deleteMany({ where: { slug: SLUG } });
  await prisma.location.deleteMany({ where: { id: { in: locationIds } } });
  await prisma.auditLog.deleteMany({ where: { actor: { username: { in: usernames } } } });
  await prisma.user.deleteMany({ where: { username: { in: usernames } } });
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  const passwordHash = await argon2.hash(password);
  ids.shop = (await prisma.location.create({ data: { name: "att Shop", code: SHOP, type: "STORE" } })).id;
  ids.other = (await prisma.location.create({ data: { name: "att Other", code: OTHER, type: "STORE" } })).id;
  ids.staff = (await prisma.user.create({ data: { username: USERS.staff, name: "att Staff", role: "STAFF", passwordHash } })).id;
  ids.store = (await prisma.user.create({ data: { username: USERS.store, name: "att Store", role: "STORE_STAFF", passwordHash } })).id;
  ids.owner = (await prisma.user.create({ data: { username: USERS.owner, name: "att Owner", role: "OWNER", passwordHash } })).id;
  await prisma.staffLocation.create({ data: { userId: ids.staff, locationId: ids.shop } });
  for (const key of Object.keys(USERS) as (keyof typeof USERS)[]) {
    agents[key] = request.agent(app);
    await agents[key].post("/api/admin/auth/login").send({ username: USERS[key], password }).expect(200);
  }
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("attendance", () => {
  let staffRecord = 0;
  let storeRecord = 0;

  it("lets staff check in once a day, only at their own shop", async () => {
    const me = await agents.staff.get("/api/admin/attendance/me").expect(200);
    expect(me.body.locations.map((l: { id: number }) => l.id)).toEqual([ids.shop]);
    expect(me.body.month).toBe(istYmd().slice(0, 7));
    expect((await agents.staff.post("/api/admin/attendance/me/check-in").send({ locationId: ids.other })).status).toBe(403);
    const first = await agents.staff.post("/api/admin/attendance/me/check-in").send({ locationId: ids.shop, note: "On time" }).expect(201);
    expect(first.body).toMatchObject({ date: istYmd(), status: "PENDING", checkOutAt: null, note: "On time" });
    staffRecord = first.body.id;
    expect((await agents.staff.post("/api/admin/attendance/me/check-in").send({ locationId: ids.shop })).status).toBe(409);
    expect(await prisma.attendance.count({ where: { userId: ids.staff } })).toBe(1);
  });

  it("checks out only after check-in, and only once", async () => {
    expect((await agents.store.post("/api/admin/attendance/me/check-out").send({})).status).toBe(409);
    const out = await agents.staff.post("/api/admin/attendance/me/check-out").send({}).expect(200);
    expect(out.body.checkOutAt).not.toBeNull();
    expect((await agents.staff.post("/api/admin/attendance/me/check-out").send({})).status).toBe(409);
  });

  it("lets store staff mark from the store app at any active location, MAIN first", async () => {
    const me = await agents.store.get("/api/admin/attendance/me").expect(200);
    const codes = me.body.locations.map((l: { code: string }) => l.code);
    expect(codes).toEqual(expect.arrayContaining([SHOP, OTHER]));
    if (codes.includes("MAIN")) expect(codes[0]).toBe("MAIN");
    const res = await agents.store.post("/api/admin/attendance/me/check-in").send({ locationId: ids.other }).expect(201);
    storeRecord = res.body.id;
  });

  it("keeps reviews to owners and owners out of marking", async () => {
    expect((await agents.staff.get("/api/admin/attendance/pending")).status).toBe(403);
    expect((await agents.store.get("/api/admin/attendance/report")).status).toBe(403);
    expect((await agents.staff.post("/api/admin/attendance/review").send({ ids: [staffRecord], status: "APPROVED" })).status).toBe(403);
    expect((await agents.owner.post("/api/admin/attendance/me/check-in").send({ locationId: ids.shop })).status).toBe(403);
    expect(await prisma.attendance.findUniqueOrThrow({ where: { id: staffRecord } })).toMatchObject({ status: "PENDING" });
  });

  it("lets owners approve and reject, audits each review and locks the record", async () => {
    const queue = await agents.owner.get("/api/admin/attendance/pending").query({ locationId: ids.shop }).expect(200);
    expect(queue.body.items.map((i: { id: number }) => i.id)).toEqual([staffRecord]);
    await agents.owner.post("/api/admin/attendance/review").send({ ids: [staffRecord], status: "APPROVED", reviewNote: "ok" }).expect(200);
    await agents.owner.post("/api/admin/attendance/review").send({ ids: [storeRecord], status: "REJECTED" }).expect(200);
    expect(await prisma.attendance.findUniqueOrThrow({ where: { id: staffRecord } })).toMatchObject({
      status: "APPROVED",
      reviewedById: ids.owner,
      reviewNote: "ok",
    });
    const logs = await prisma.auditLog.findMany({ where: { actorId: ids.owner, targetType: "Attendance" }, orderBy: { id: "asc" } });
    expect(logs.map((l) => [l.action, l.targetId, l.fields])).toEqual([
      ["attendance.approved", String(staffRecord), ["status", "reviewNote"]],
      ["attendance.rejected", String(storeRecord), ["status"]],
    ]);
    expect((await agents.owner.post("/api/admin/attendance/review").send({ ids: [staffRecord], status: "REJECTED" })).status).toBe(409);
    expect((await agents.store.post("/api/admin/attendance/me/check-out").send({})).status).toBe(409);
  });

  it("totals a month: approved days present, approved hours, absent from the join day", async () => {
    const month = previousMonth();
    const days = monthDays(month);
    await prisma.user.update({ where: { id: ids.staff }, data: { createdAt: new Date(`${days[1]}T09:00:00+05:30`) } });
    const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+05:30`);
    const base = { userId: ids.staff, locationId: ids.shop };
    await prisma.attendance.createMany({
      data: [
        { ...base, date: new Date(`${days[1]}T00:00:00Z`), checkInAt: at(days[1], "09:00"), checkOutAt: at(days[1], "17:00"), status: "APPROVED" },
        { ...base, date: new Date(`${days[2]}T00:00:00Z`), checkInAt: at(days[2], "10:00"), checkOutAt: at(days[2], "14:30"), status: "APPROVED" },
        { ...base, date: new Date(`${days[3]}T00:00:00Z`), checkInAt: at(days[3], "09:00"), checkOutAt: at(days[3], "18:00"), status: "PENDING" },
        { ...base, date: new Date(`${days[4]}T00:00:00Z`), checkInAt: at(days[4], "09:00"), status: "REJECTED" },
      ],
    });
    const expected = { present: 2, pending: 1, rejected: 1, absent: days.length - 1 - 4, hours: 12.5 };
    const report = await agents.owner.get("/api/admin/attendance/report").query({ month, locationId: ids.shop, role: "STAFF" }).expect(200);
    expect(report.body.days).toEqual(days);
    expect(report.body.staff.map((s: { id: number }) => s.id)).toEqual([ids.staff]);
    expect(report.body.staff[0].summary).toEqual(expected);
    expect(report.body.staff[0].cells).toEqual({ [days[1]]: "APPROVED", [days[2]]: "APPROVED", [days[3]]: "PENDING", [days[4]]: "REJECTED" });
    const detail = await agents.owner.get(`/api/admin/attendance/staff/${ids.staff}`).query({ month }).expect(200);
    expect(detail.body.summary).toEqual(expected);
    const mine = await agents.staff.get("/api/admin/attendance/me").query({ month }).expect(200);
    expect(mine.body.records.map((r: { hours: number }) => r.hours)).toEqual([8, 4.5, 9, 0]);
  });

  it("does not count today or future days as absent", () => {
    const sum = summarise("2026-11", [], "2026-11-03", "2026-10-01");
    expect(sum.absent).toBe(2);
  });
});

describe("pos discount cap", () => {
  const sale = (agent: Agent, unitPrice: number, approval?: Record<string, string>) =>
    agent.post("/api/admin/pos/sales").send({
      locationId: ids.shop,
      lines: [{ variantId: ids.variant, qty: 1, unitPrice }],
      payments: [{ method: "CASH", amount: unitPrice }],
      ...(approval && { approval }),
    });

  beforeAll(async () => {
    savedSettings = await prisma.setting.findMany({ where: { key: { in: POS_SETTING_KEYS } }, select: { key: true, value: true } });
    await prisma.setting.deleteMany({ where: { key: { in: POS_SETTING_KEYS } } });
    const category = await prisma.category.findFirstOrThrow();
    const product = await prisma.product.create({
      data: {
        name: "att Test Bib",
        slug: SLUG,
        description: "test",
        price: 10_000,
        mrp: 10_000,
        categoryId: category.id,
        variants: { create: [{ sku: "att-test-a", label: "A", price: 10_000, mrp: 10_000, sortOrder: 0, stock: 10 }] },
      },
      include: { variants: true },
    });
    ids.variant = product.variants[0].id;
    await prisma.inventoryLevel.create({ data: { variantId: ids.variant, locationId: ids.shop, quantity: 10 } });
  });

  afterAll(async () => {
    await prisma.setting.deleteMany({ where: { key: { in: POS_SETTING_KEYS } } });
    if (savedSettings.length > 0) await prisma.setting.createMany({ data: savedSettings });
  });

  it("defaults to 5% a line and 5% a bill", () => {
    expect(DEFAULT_POS_SETTINGS).toEqual({ maxLineDiscountPct: 5, maxBillDiscountPct: 5, roundOff: true });
  });

  it("needs approval for a STAFF 6% line discount but allows 5%; owners are uncapped", async () => {
    const over = await sale(agents.staff, 9_400);
    expect(over.status).toBe(403);
    expect(over.body.needsApproval).toBe(true);
    await sale(agents.staff, 9_500).expect(201);
    const approved = await sale(agents.staff, 9_400, { username: USERS.owner, password }).expect(201);
    expect(approved.body.approverName).toBe("att Owner");
    const owner = await sale(agents.owner, 5_000).expect(201);
    expect(owner.body.approverName).toBeNull();
  });

  it("moves rows still on the old defaults (20/10) to 5 and keeps owner-chosen values", async () => {
    const sql = await readFile(new URL("../../../prisma/migrations/20261115100000_attendance/migration.sql", import.meta.url), "utf8");
    const updates = sql.split("\n").filter((line) => line.startsWith('UPDATE "Setting"'));
    expect(updates).toHaveLength(2);
    const run = async (line: number, bill: number) => {
      await prisma.setting.deleteMany({ where: { key: { in: POS_SETTING_KEYS } } });
      await prisma.setting.createMany({
        data: [
          { key: "posMaxLineDiscountPct", value: String(line) },
          { key: "posMaxBillDiscountPct", value: String(bill) },
        ],
      });
      for (const statement of updates) await prisma.$executeRawUnsafe(statement);
      return (await agents.owner.get("/api/admin/pos/settings").expect(200)).body.settings;
    };
    expect(await run(20, 10)).toMatchObject({ maxLineDiscountPct: 5, maxBillDiscountPct: 5 });
    expect(await run(15, 8)).toMatchObject({ maxLineDiscountPct: 15, maxBillDiscountPct: 8 });
  });
});
