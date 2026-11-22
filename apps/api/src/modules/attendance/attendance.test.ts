import { readFile } from "node:fs/promises";
import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { flushActivity } from "../activity/log.js";
import { loginIpLimiter } from "../admin/routes.js";
import { reauthLimiter } from "../credentials/reauth.js";
import { DEFAULT_POS_SETTINGS } from "../pos/service.js";
import { istYmd, kioskPinLimiter, monthDays, summarise } from "./service.js";

// Integration tests against the dev database. Every row created here is prefixed att- and removed again.
const app = createApp();
const password = "att-correct-horse-battery";
const USERS = { staff: "att-staff", store: "att-store", owner: "att-owner", dev: "att-dev" } as const;
/** Marked from the kiosk only; they never sign in. */
const KIOSK_USERS = { a: "att-kiosk-a", b: "att-kiosk-b", c: "att-kiosk-c", off: "att-kiosk-off" } as const;
const SHOP = "ATT-SHOP";
const OTHER = "ATT-OTHER";
const SLUG = "att-test-product";
const POS_SETTING_KEYS = ["posMaxLineDiscountPct", "posMaxBillDiscountPct", "posRoundOff", "attendanceRequirePin"];
type Agent = ReturnType<typeof request.agent>;

const agents = {} as Record<keyof typeof USERS, Agent>;
const ids = { staff: 0, store: 0, owner: 0, dev: 0, shop: 0, other: 0, variant: 0, a: 0, b: 0, c: 0, off: 0 };
let savedSettings: { key: string; value: string }[] = [];

/** Previous IST month as YYYY-MM, so report maths does not depend on today's date. */
const previousMonth = () => {
  const [y, m] = istYmd().slice(0, 7).split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

async function cleanup() {
  const usernames = [...Object.values(USERS), ...Object.values(KIOSK_USERS)];
  const locations = await prisma.location.findMany({ where: { code: { in: [SHOP, OTHER] } }, select: { id: true } });
  const locationIds = locations.map((l) => l.id);
  await prisma.attendance.deleteMany({ where: { OR: [{ user: { username: { in: usernames } } }, { locationId: { in: locationIds } }] } });
  const orders = await prisma.posSale.findMany({ where: { locationId: { in: locationIds } }, select: { orderId: true } });
  await prisma.order.deleteMany({ where: { id: { in: orders.map((o) => o.orderId) } } });
  await prisma.stockMovement.deleteMany({ where: { variant: { product: { slug: SLUG } } } });
  await prisma.product.deleteMany({ where: { slug: SLUG } });
  await prisma.location.deleteMany({ where: { id: { in: locationIds } } });
  await prisma.auditLog.deleteMany({ where: { actor: { username: { in: usernames } } } });
  const userIds = (await prisma.user.findMany({ where: { username: { in: usernames } }, select: { id: true } })).map((u) => u.id);
  await prisma.activityLog.deleteMany({ where: { actorId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { username: { in: usernames } } });
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  const passwordHash = await argon2.hash(password);
  ids.shop = (await prisma.location.create({ data: { name: "att Shop", code: SHOP, billPrefix: `T${SHOP}`, type: "STORE" } })).id;
  ids.other = (await prisma.location.create({ data: { name: "att Other", code: OTHER, billPrefix: `T${OTHER}`, type: "STORE" } })).id;
  ids.staff = (await prisma.user.create({ data: { username: USERS.staff, name: "att Staff", role: "STAFF", passwordHash } })).id;
  ids.store = (await prisma.user.create({ data: { username: USERS.store, name: "att Store", role: "STORE_STAFF", passwordHash } })).id;
  ids.owner = (await prisma.user.create({ data: { username: USERS.owner, name: "att Owner", role: "OWNER", passwordHash } })).id;
  ids.dev = (await prisma.user.create({ data: { username: USERS.dev, name: "att Dev", role: "DEVELOPER", passwordHash } })).id;
  const kiosk = (username: string, name: string, role: "STAFF" | "STORE_STAFF", active = true) =>
    prisma.user.create({ data: { username, name, role, active, passwordHash } }).then((u) => u.id);
  ids.a = await kiosk(KIOSK_USERS.a, "att Kiosk A", "STAFF");
  ids.b = await kiosk(KIOSK_USERS.b, "att Kiosk B", "STAFF");
  ids.c = await kiosk(KIOSK_USERS.c, "att Kiosk C", "STORE_STAFF");
  ids.off = await kiosk(KIOSK_USERS.off, "att Kiosk Off", "STAFF", false);
  await prisma.staffLocation.create({ data: { userId: ids.staff, locationId: ids.shop } });
  // STORE_STAFF mark at warehouses and their assigned shops only.
  await prisma.staffLocation.create({ data: { userId: ids.store, locationId: ids.other } });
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

  it("lets store staff mark from the store app at warehouses and their assigned shops, MAIN first", async () => {
    const me = await agents.store.get("/api/admin/attendance/me").expect(200);
    const codes = me.body.locations.map((l: { code: string }) => l.code);
    expect(codes).toContain(OTHER);
    expect(codes).not.toContain(SHOP);
    expect((await agents.store.post("/api/admin/attendance/me/check-in").send({ locationId: ids.shop })).status).toBe(403);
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

describe("attendance kiosk", () => {
  let kioskSettings: { key: string; value: string }[] = [];
  let kioskRecord = 0;
  const checkIn = (agent: Agent, body: Record<string, unknown>) => agent.post("/api/admin/attendance/kiosk/check-in").send(body);
  const checkOut = (agent: Agent, body: Record<string, unknown>) => agent.post("/api/admin/attendance/kiosk/check-out").send(body);
  const setRequirePin = (on: boolean) =>
    agents.owner.put("/api/admin/pos/settings").send({ ...DEFAULT_POS_SETTINGS, attendanceRequirePin: on }).expect(200);

  beforeAll(async () => {
    kioskSettings = await prisma.setting.findMany({ where: { key: { in: POS_SETTING_KEYS } }, select: { key: true, value: true } });
    await prisma.setting.deleteMany({ where: { key: { in: POS_SETTING_KEYS } } });
    kioskPinLimiter.reset();
    reauthLimiter.reset();
    // Assigned here, not in the top-level setup, so the shop report above only sees att-staff.
    await prisma.staffLocation.create({ data: { userId: ids.a, locationId: ids.shop } });
    // No assignment means no shop, so the kiosk people and the store caller are assigned where they are marked.
    await prisma.staffLocation.createMany({
      data: [ids.b, ids.c, ids.store].flatMap((userId) => [ids.shop, ids.other].map((locationId) => ({ userId, locationId }))),
      skipDuplicates: true,
    });
  });

  afterAll(async () => {
    await prisma.setting.deleteMany({ where: { key: { in: POS_SETTING_KEYS } } });
    if (kioskSettings.length > 0) await prisma.setting.createMany({ data: kioskSettings });
  });

  it("lists active staff for the location only, without owners, developers, inactive users or login details", async () => {
    const shop = await agents.staff.get(`/api/admin/attendance/kiosk?locationId=${ids.shop}`).expect(200);
    const shopIds = shop.body.people.map((p: { id: number }) => p.id);
    expect(shopIds).toEqual(expect.arrayContaining([ids.staff, ids.store, ids.a, ids.b, ids.c]));
    expect(shopIds.some((id: number) => [ids.owner, ids.dev, ids.off].includes(id))).toBe(false);
    expect(shop.body).toMatchObject({ location: { id: ids.shop }, requirePin: false });
    const a = shop.body.people.find((p: { id: number }) => p.id === ids.a);
    expect(a).toEqual({ id: ids.a, name: "att Kiosk A", initials: "AA", role: "STAFF", hasPin: false, today: null });
    const staff = shop.body.people.find((p: { id: number }) => p.id === ids.staff);
    expect(staff.today).toMatchObject({ status: expect.any(String), checkInAt: expect.any(String) });

    const other = await agents.store.get(`/api/admin/attendance/kiosk?locationId=${ids.other}`).expect(200);
    const otherIds = other.body.people.map((p: { id: number }) => p.id);
    expect(otherIds).toEqual(expect.arrayContaining([ids.b, ids.c, ids.store]));
    expect(otherIds.includes(ids.a) || otherIds.includes(ids.staff)).toBe(false);
  });

  it("checks the caller may work at the location", async () => {
    expect((await agents.staff.get(`/api/admin/attendance/kiosk?locationId=${ids.other}`)).status).toBe(403);
    expect((await checkIn(agents.staff, { userId: ids.c, locationId: ids.other })).status).toBe(403);
    expect((await agents.staff.get("/api/admin/attendance/kiosk")).status).toBe(400);
  });

  it("rejects owner, developer and inactive targets, and shops the target may not use", async () => {
    expect((await checkIn(agents.store, { userId: ids.owner, locationId: ids.shop })).status).toBe(403);
    expect((await checkIn(agents.store, { userId: ids.dev, locationId: ids.shop })).status).toBe(403);
    expect((await checkIn(agents.store, { userId: ids.off, locationId: ids.shop })).status).toBe(404);
    expect((await checkIn(agents.owner, { userId: ids.a, locationId: ids.other })).status).toBe(403);
    expect(await prisma.attendance.count({ where: { userId: { in: [ids.a, ids.off] } } })).toBe(0);
  });

  it("checks in the target, records who marked it, audits it and logs the activity", async () => {
    const res = await checkIn(agents.staff, { userId: ids.a, locationId: ids.shop, note: "Bus late" }).expect(201);
    expect(res.body).toMatchObject({ status: "PENDING", markedVia: "kiosk", markedByName: "att Staff", note: "Bus late" });
    kioskRecord = res.body.id;
    expect(await prisma.attendance.findUniqueOrThrow({ where: { id: kioskRecord } })).toMatchObject({
      userId: ids.a,
      locationId: ids.shop,
      markedById: ids.staff,
      markedVia: "kiosk",
    });
    const dup = await checkIn(agents.store, { userId: ids.a, locationId: ids.shop });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toContain("already checked in");
    expect(
      await prisma.auditLog.count({ where: { action: "attendance.kiosk_check_in", actorId: ids.staff, targetId: String(kioskRecord) } }),
    ).toBe(1);
    await flushActivity();
    const row = await prisma.activityLog.findFirstOrThrow({
      where: { actorId: ids.staff, route: "/api/admin/attendance/kiosk/check-in", status: 201 },
    });
    expect(row.summary).toBe("att Staff marked att Kiosk A checked in at att Shop");
    expect(row.category).toBe("attendance");
  });

  it("checks out once, only after check-in and only while pending", async () => {
    expect((await checkOut(agents.store, { userId: ids.b })).status).toBe(409);
    const out = await checkOut(agents.store, { userId: ids.a }).expect(200);
    expect(out.body.checkOutAt).not.toBeNull();
    expect((await checkOut(agents.store, { userId: ids.a })).status).toBe(409);
    // att-staff's day was reviewed in the tests above.
    expect((await checkOut(agents.store, { userId: ids.staff })).status).toBe(409);
    expect(await prisma.auditLog.count({ where: { action: "attendance.kiosk_check_out", actorId: ids.store } })).toBe(1);
    await flushActivity();
    const row = await prisma.activityLog.findFirstOrThrow({
      where: { actorId: ids.store, route: "/api/admin/attendance/kiosk/check-out", status: 200 },
    });
    expect(row.summary).toBe("att Store marked att Kiosk A checked out at att Shop");
  });

  it("ignores the PIN while the setting is off", async () => {
    expect((await checkIn(agents.staff, { userId: ids.c, locationId: ids.shop, pin: "0000" })).status).toBe(201);
  });

  it("lets only a developer set or clear a PIN, with their password, and never returns it", async () => {
    const path = `/api/admin/ops/staff/${ids.b}`;
    expect((await agents.owner.patch(path).send({ attendancePin: "1357", currentPassword: password })).status).toBe(403);
    expect((await agents.dev.patch(path).send({ attendancePin: "1357" })).status).toBe(400);
    expect((await agents.dev.patch(path).send({ attendancePin: "12", currentPassword: password })).status).toBe(400);
    const set = await agents.dev.patch(path).send({ attendancePin: "1357", currentPassword: password }).expect(200);
    expect(set.body.staff.hasAttendancePin).toBe(true);
    expect(JSON.stringify(set.body)).not.toContain("attendancePinHash");
    const ownerPin = await agents.dev.patch(`/api/admin/ops/staff/${ids.owner}`).send({ attendancePin: "1357", currentPassword: password });
    expect(ownerPin.status).toBe(400);
    const cleared = await agents.dev.patch(`/api/admin/ops/staff/${ids.a}`).send({ attendancePin: "2468", currentPassword: password });
    expect(cleared.body.staff.hasAttendancePin).toBe(true);
    const off = await agents.dev.patch(`/api/admin/ops/staff/${ids.a}`).send({ attendancePin: null, currentPassword: password }).expect(200);
    expect(off.body.staff.hasAttendancePin).toBe(false);
    expect(await prisma.auditLog.count({ where: { action: "staff.update", actorId: ids.dev, fields: { has: "attendancePin" } } })).toBe(3);
  });

  it("requires the target's PIN when the setting is on, and rate limits wrong tries", async () => {
    await setRequirePin(true);
    const list = await agents.staff.get(`/api/admin/attendance/kiosk?locationId=${ids.shop}`).expect(200);
    expect(list.body.requirePin).toBe(true);
    const noPin = await checkOut(agents.staff, { userId: ids.c, pin: "1111" });
    expect(noPin.status).toBe(409);
    expect(noPin.body.error).toContain("no attendance PIN");
    expect((await checkIn(agents.staff, { userId: ids.b, locationId: ids.shop })).status).toBe(400);
    expect((await checkIn(agents.staff, { userId: ids.b, locationId: ids.shop, pin: "9999" })).status).toBe(403);
    expect((await checkIn(agents.staff, { userId: ids.b, locationId: ids.shop, pin: "1357" })).status).toBe(201);
    for (let i = 0; i < 3; i++) expect((await checkOut(agents.store, { userId: ids.b, pin: "0000" })).status).toBe(403);
    expect((await checkOut(agents.store, { userId: ids.b, pin: "1357" })).status).toBe(429);
    expect(await prisma.attendance.findUniqueOrThrow({ where: { userId_date: { userId: ids.b, date: new Date(`${istYmd()}T00:00:00Z`) } } })).toMatchObject({
      checkOutAt: null,
    });
    await setRequirePin(false);
  });

  it("keeps the self endpoints marking as self", async () => {
    const own = await prisma.attendance.findFirstOrThrow({ where: { userId: ids.staff } });
    expect(own).toMatchObject({ markedVia: "self", markedById: ids.staff });
  });
});

describe("pos discount cap", () => {
  const sale = (agent: Agent, pct: number, approval?: Record<string, string>) =>
    agent.post("/api/admin/pos/sales").send({
      locationId: ids.shop,
      lines: [{ variantId: ids.variant, qty: 1 }],
      discount: { type: "PERCENT", value: pct },
      payments: [{ method: "CASH", amount: 10_000 - pct * 100 }],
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
    expect(DEFAULT_POS_SETTINGS).toEqual({ maxLineDiscountPct: 5, maxBillDiscountPct: 5, roundOff: true, attendanceRequirePin: false });
  });

  it("needs approval for a STAFF 6% bill discount but allows 5%; owners are uncapped", async () => {
    const over = await sale(agents.staff, 6);
    expect(over.status).toBe(403);
    expect(over.body.needsApproval).toBe(true);
    await sale(agents.staff, 5).expect(201);
    const approved = await sale(agents.staff, 6, { username: USERS.owner, password }).expect(201);
    expect(approved.body.approverName).toBe("att Owner");
    const owner = await sale(agents.owner, 50).expect(201);
    expect(owner.body.approverName).toBeNull();
  });

  it("never lets a line go below its selling price, even for the owner", async () => {
    const below = { locationId: ids.shop, lines: [{ variantId: ids.variant, qty: 1, unitPrice: 9_400 }], payments: [{ method: "CASH", amount: 9_400 }] };
    expect((await agents.staff.post("/api/admin/pos/sales").send(below)).status).toBe(400);
    expect((await agents.owner.post("/api/admin/pos/sales").send(below)).status).toBe(400);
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
