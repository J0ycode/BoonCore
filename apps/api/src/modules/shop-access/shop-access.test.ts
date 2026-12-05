import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";
import { istYmd } from "../attendance/service.js";
import { CATEGORY_ROLES, categoriesFor, pushRateGuard } from "../security/push.js";
import { grantEnd, istDayEnd } from "./service.js";

const webpush = vi.hoisted(() => ({ sendNotification: vi.fn() }));
vi.mock("web-push", () => ({ default: webpush }));

// Integration tests against the dev database. Every row created here is prefixed sat- / SAT- and removed again.
const app = createApp();
const password = "sat-correct-horse-battery";
const SLUG = "sat-test-product";
const POS_SETTING_KEYS = ["posMaxLineDiscountPct", "posMaxBillDiscountPct", "posRoundOff"];
const users = {
  owner: "sat-owner",
  dev: "sat-dev",
  staff: "sat-staff",
  store: "sat-store",
  none: "sat-none",
  bystander: "sat-bystander",
} as const;
const roles = { owner: "OWNER", dev: "DEVELOPER", staff: "STAFF", store: "STORE_STAFF", none: "STAFF", bystander: "STAFF" } as const;
type Key = keyof typeof users;
const agents = {} as Record<Key, ReturnType<typeof request.agent>>;
const ids = {} as Record<Key, number>;
const endpoint = (who: string) => `https://fcm.googleapis.com/fcm/send/sat-test-${who}`;
const keys = { p256dh: "BPublicDeviceKey", auth: "authSecret" };
let shopA = 0;
let shopB = 0;
let variantId = 0;
let savedSettings: { key: string; value: string }[] = [];

const DAY_MS = 86_400_000;
const pushedTo = (url: string) => webpush.sendNotification.mock.calls.filter(([sub]) => sub.endpoint === url).map(([, body]) => JSON.parse(body));

async function cleanup() {
  const locIds = (await prisma.location.findMany({ where: { code: { startsWith: "SAT-" } }, select: { id: true } })).map((l) => l.id);
  const userIds = (await prisma.user.findMany({ where: { username: { in: Object.values(users) } }, select: { id: true } })).map((u) => u.id);
  const orders = await prisma.posSale.findMany({ where: { locationId: { in: locIds } }, select: { orderId: true } });
  await prisma.order.deleteMany({ where: { id: { in: orders.map((o) => o.orderId) } } });
  await prisma.stockMovement.deleteMany({ where: { variant: { product: { slug: SLUG } } } });
  await prisma.product.deleteMany({ where: { slug: SLUG } });
  await prisma.securityAlert.deleteMany({ where: { OR: [{ actorUserId: { in: userIds } }, { locationId: { in: locIds } }] } });
  await prisma.pushSubscription.deleteMany({ where: { endpoint: { contains: "sat-test-" } } });
  await prisma.attendance.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.posDayClose.deleteMany({ where: { locationId: { in: locIds } } });
  await prisma.location.deleteMany({ where: { id: { in: locIds } } });
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await prisma.activityLog.deleteMany({ where: { actorId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  // The default 5% discount caps apply while this file runs; the shared settings are put back afterwards.
  savedSettings = await prisma.setting.findMany({ where: { key: { in: POS_SETTING_KEYS } }, select: { key: true, value: true } });
  await prisma.setting.deleteMany({ where: { key: { in: POS_SETTING_KEYS } } });
  const passwordHash = await argon2.hash(password);
  shopA = (await prisma.location.create({ data: { name: "sat Shop A", code: "SAT-A", billPrefix: "TSAT-A", type: "STORE" } })).id;
  shopB = (await prisma.location.create({ data: { name: "sat Shop B", code: "SAT-B", billPrefix: "TSAT-B", type: "STORE" } })).id;
  for (const key of Object.keys(users) as Key[]) {
    ids[key] = (await prisma.user.create({ data: { username: users[key], name: `sat ${key}`, role: roles[key], passwordHash } })).id;
  }
  await prisma.staffLocation.createMany({
    data: [
      { userId: ids.staff, locationId: shopA },
      { userId: ids.store, locationId: shopA },
    ],
  });
  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "sat Test Bib",
      slug: SLUG,
      description: "test",
      price: 10_000,
      mrp: 10_000,
      categoryId: category.id,
      variants: { create: [{ sku: "sat-test-a", label: "A", price: 10_000, mrp: 10_000, sortOrder: 0, stock: 0 }] },
    },
    include: { variants: true },
  });
  variantId = product.variants[0].id;
  await prisma.inventoryLevel.createMany({
    data: [
      { variantId, locationId: shopA, quantity: 50 },
      { variantId, locationId: shopB, quantity: 50 },
    ],
  });
  for (const key of Object.keys(users) as Key[]) {
    agents[key] = request.agent(app);
    await agents[key].post("/api/admin/auth/login").send({ username: users[key], password }).expect(200);
  }
  process.env.WEB_PUSH_VAPID_PUBLIC_KEY = "BPublicKeyForTests";
  process.env.WEB_PUSH_VAPID_PRIVATE_KEY = "private-key-for-tests";
});

beforeEach(() => {
  pushRateGuard.reset();
  webpush.sendNotification.mockReset();
  webpush.sendNotification.mockResolvedValue({ statusCode: 201 });
});

afterAll(async () => {
  await cleanup();
  await prisma.setting.deleteMany({ where: { key: { in: POS_SETTING_KEYS } } });
  if (savedSettings.length > 0) await prisma.setting.createMany({ data: savedSettings });
  delete process.env.WEB_PUSH_VAPID_PUBLIC_KEY;
  delete process.env.WEB_PUSH_VAPID_PRIVATE_KEY;
});

const saleAt = (who: Key, locationId: number, discountPct = 0) =>
  agents[who].post("/api/admin/pos/sales").send({
    locationId,
    lines: [{ variantId, qty: 1 }],
    ...(discountPct > 0 && { discount: { type: "PERCENT", value: discountPct } }),
    payments: [{ method: "CASH", amount: 10_000 - discountPct * 100 }],
  });

/** Status codes of one sales, cash, stock and attendance call each at a shop. */
async function shopStatuses(who: Key, locationId: number) {
  const a = agents[who];
  const marking = (await a.get("/api/admin/attendance/me")).body.locations as { id: number }[] | undefined;
  return {
    sales: (await a.get("/api/admin/pos/sales").query({ locationId })).status,
    cash: (await a.get("/api/admin/pos/cash").query({ locationId })).status,
    stock: (await a.get("/api/admin/pos/stock/overview").query({ locationId })).status,
    kiosk: (await a.get("/api/admin/attendance/kiosk").query({ locationId })).status,
    attendance: marking?.some((l) => l.id === locationId) ?? false,
  };
}
const allowed = { sales: 200, cash: 200, stock: 200, kiosk: 200, attendance: true };
const blocked = { sales: 403, cash: 403, stock: 403, kiosk: 403, attendance: false };

const ask = (who: Key, locationId: number, hours: number | null = null) =>
  agents[who].post("/api/admin/pos/access-requests").send({ locationId, note: "sat covering a colleague", hours });

describe("shop access rules", () => {
  it("limits STAFF and STORE_STAFF to their assigned shops on sales, cash, stock and attendance", async () => {
    for (const who of ["staff", "store"] as const) {
      expect(await shopStatuses(who, shopA)).toEqual(allowed);
      expect(await shopStatuses(who, shopB)).toEqual(blocked);
      expect((await saleAt(who, shopB)).status).toBe(403);
      expect((await agents[who].post("/api/admin/attendance/me/check-in").send({ locationId: shopB })).status).toBe(403);
    }
    expect(await shopStatuses("owner", shopB)).toMatchObject({ sales: 200, cash: 200, stock: 200, kiosk: 200 });
  });

  it("gives STAFF with no assignment no shop at all", async () => {
    expect((await agents.none.get("/api/admin/pos/shops")).body.items).toEqual([]);
    expect((await agents.none.get("/api/admin/auth/me")).body.user.allowedLocationIds).toEqual([]);
    expect(await shopStatuses("none", shopA)).toEqual(blocked);
    expect((await saleAt("none", shopA)).status).toBe(403);
  });

  it("lets STORE_STAFF bill at an assigned shop with the 5% staff discount cap", async () => {
    expect((await saleAt("store", shopA, 4)).status).toBe(201);
    const over = await saleAt("store", shopA, 6);
    expect(over.status).toBe(403);
    expect(over.body.needsApproval).toBe(true);
  });
});

describe("shop access requests", () => {
  let requestId = 0;

  it("creates one pending request per user and shop, and notifies only owners and developers", async () => {
    await prisma.pushSubscription.createMany({
      data: [
        { userId: ids.owner, endpoint: endpoint("owner"), ...keys, sessionExpiresAt: new Date(Date.now() + 3600_000) },
        { userId: ids.dev, endpoint: endpoint("dev"), ...keys, deviceClass: "MOBILE" },
        { userId: ids.bystander, endpoint: endpoint("bystander"), ...keys, categories: ["APPROVAL"], deviceClass: "MOBILE" },
      ],
    });
    expect((await ask("staff", shopA)).status).toBe(409);
    expect((await ask("owner", shopB)).status).toBe(400);
    expect((await agents.staff.post("/api/admin/pos/access-requests").send({ locationId: shopB, note: "", hours: null })).status).toBe(400);
    expect((await ask("staff", shopB, 13)).status).toBe(400);
    const res = await ask("staff", shopB, 2);
    expect(res.status).toBe(201);
    requestId = res.body.request.id;
    expect((await ask("staff", shopB)).status).toBe(409);

    await vi.waitFor(() => expect(pushedTo(endpoint("dev"))).toHaveLength(1));
    await vi.waitFor(() => expect(pushedTo(endpoint("owner"))).toHaveLength(1));
    expect(pushedTo(endpoint("owner"))[0]).toMatchObject({ title: "Boon Baby approval needed", url: expect.stringContaining("/shop-access") });
    expect(pushedTo(endpoint("bystander"))).toHaveLength(0);
    expect(CATEGORY_ROLES.APPROVAL).toEqual(["DEVELOPER", "OWNER"]);
    expect(categoriesFor("OWNER")).not.toContain("SECURITY");
    expect(categoriesFor("STAFF")).toEqual([]);

    const ownerList = (await agents.owner.get("/api/admin/notifications?category=APPROVAL").expect(200)).body;
    expect(ownerList.categories).toEqual(["SALE", "LOGIN", "APPROVAL", "DAY_CLOSE"]);
    expect(ownerList.items.some((n: { summary: string }) => n.summary.includes("sat staff") && n.summary.includes("sat Shop B"))).toBe(true);
    expect((await agents.staff.get("/api/admin/notifications")).status).toBe(403);

    const mine = (await agents.staff.get("/api/admin/pos/access-requests").expect(200)).body.items;
    expect(mine.find((s: { id: number }) => s.id === shopB)).toMatchObject({ assigned: false, grant: null, pending: { id: requestId, requestedHours: 2 } });
    expect(await prisma.auditLog.count({ where: { action: "shop_access.requested", actorId: ids.staff } })).toBe(1);
  });

  it("lets only OWNER and DEVELOPER see and decide requests", async () => {
    for (const who of ["staff", "store", "none"] as const) {
      expect((await agents[who].get("/api/admin/shop-access")).status).toBe(403);
      expect((await agents[who].post(`/api/admin/shop-access/${requestId}/approve`).send({})).status).toBe(403);
      expect((await agents[who].post(`/api/admin/shop-access/${requestId}/deny`).send({ reason: "nope" })).status).toBe(403);
    }
    const pending = (await agents.dev.get("/api/admin/shop-access?view=pending").expect(200)).body.items;
    const row = pending.find((r: { id: number }) => r.id === requestId);
    expect(row).toMatchObject({ user: { name: "sat staff", role: "STAFF" }, location: { id: shopB }, assignedShops: [{ id: shopA }], requestedHours: 2 });
    expect((await agents.owner.get("/api/admin/badges?app=ops")).body.badges.shopAccess).toBeGreaterThanOrEqual(1);
  });

  it("allows the shop after approval and blocks it again once validUntil passes", async () => {
    expect(await shopStatuses("staff", shopB)).toEqual(blocked);
    const approved = await agents.owner.post(`/api/admin/shop-access/${requestId}/approve`).send({ hours: 3 }).expect(200);
    const until = Date.parse(approved.body.validUntil);
    expect(until).toBeGreaterThan(Date.now() + 2.9 * 3600_000);
    expect(until).toBeLessThan(Date.now() + 3.1 * 3600_000);
    expect((await agents.owner.post(`/api/admin/shop-access/${requestId}/approve`).send({})).status).toBe(409);

    expect(await shopStatuses("staff", shopB)).toEqual(allowed);
    expect((await agents.staff.get("/api/admin/pos/shops")).body.items.map((s: { id: number }) => s.id)).toEqual([shopA, shopB]);
    expect((await saleAt("staff", shopB)).status).toBe(201);
    expect((await ask("staff", shopB)).status).toBe(409);

    // The grant ends: the very next request is refused and the grant is marked EXPIRED and audited.
    await prisma.shopAccessRequest.update({ where: { id: requestId }, data: { validUntil: new Date(Date.now() - 1000) } });
    expect((await agents.staff.get("/api/admin/pos/sales").query({ locationId: shopB })).status).toBe(403);
    expect(await prisma.shopAccessRequest.findUniqueOrThrow({ where: { id: requestId } })).toMatchObject({ status: "EXPIRED" });
    expect(await prisma.auditLog.count({ where: { action: "shop_access.expired", targetId: String(requestId) } })).toBe(1);
    expect(await shopStatuses("staff", shopB)).toEqual(blocked);
    const history = (await agents.owner.get("/api/admin/shop-access?view=history").expect(200)).body.items;
    expect(history.some((r: { id: number; status: string }) => r.id === requestId && r.status === "EXPIRED")).toBe(true);
  });

  it("blocks the shop straight after a revoke, and lets the requester cancel or be denied", async () => {
    const id = (await ask("store", shopB)).body.request.id;
    await agents.dev.post(`/api/admin/shop-access/${id}/approve`).send({}).expect(200);
    expect(await prisma.shopAccessRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ requestedHours: null, validUntil: istDayEnd() });
    expect(await shopStatuses("store", shopB)).toEqual(allowed);
    expect((await agents.store.post(`/api/admin/shop-access/${id}/revoke`).send({})).status).toBe(403);
    const active = (await agents.owner.get("/api/admin/shop-access?view=active").expect(200)).body.items;
    expect(active.some((r: { id: number }) => r.id === id)).toBe(true);
    await agents.owner.post(`/api/admin/shop-access/${id}/revoke`).send({ reason: "Shift over" }).expect(204);
    expect(await shopStatuses("store", shopB)).toEqual(blocked);
    expect((await agents.owner.post(`/api/admin/shop-access/${id}/revoke`).send({})).status).toBe(409);
    const view = (await agents.store.get("/api/admin/pos/access-requests").expect(200)).body.items.find((s: { id: number }) => s.id === shopB);
    expect(view).toMatchObject({ grant: null, pending: null, lastDecision: { status: "REVOKED", decisionNote: "Shift over" } });

    const again = (await ask("store", shopB)).body.request.id;
    await agents.store.post(`/api/admin/pos/access-requests/${again}/cancel`).expect(204);
    expect((await agents.store.post(`/api/admin/pos/access-requests/${again}/cancel`)).status).toBe(404);
    const third = (await ask("none", shopA)).body.request.id;
    expect((await agents.staff.post(`/api/admin/pos/access-requests/${third}/cancel`)).status).toBe(404);
    expect((await agents.owner.post(`/api/admin/shop-access/${third}/deny`).send({ reason: "" })).status).toBe(400);
    await agents.owner.post(`/api/admin/shop-access/${third}/deny`).send({ reason: "Not needed today" }).expect(204);
    expect(await shopStatuses("none", shopA)).toEqual(blocked);
    for (const action of ["approved", "denied", "revoked"]) {
      expect(await prisma.auditLog.count({ where: { action: `shop_access.${action}`, actorId: { in: [ids.owner, ids.dev] } } })).toBeGreaterThanOrEqual(1);
    }
  });

  it("works out grant ends: N hours, or 23:59:59.999 IST today", () => {
    const from = new Date("2026-11-16T10:00:00Z"); // 15:30 IST
    expect(grantEnd(from, 4).toISOString()).toBe("2026-11-16T14:00:00.000Z");
    expect(grantEnd(from, null).toISOString()).toBe("2026-11-16T18:29:59.999Z");
    expect(istDayEnd(new Date("2026-11-16T19:00:00Z")).toISOString()).toBe("2026-11-17T18:29:59.999Z");
  });
});

describe("last 7 days of sales for shop staff", () => {
  const bills = { recent: "", old: "" };
  const ymdDaysAgo = (n: number) => istYmd(new Date(Date.now() - n * DAY_MS));

  beforeAll(async () => {
    for (const [key, days] of [["recent", 6], ["old", 8]] as const) {
      const res = await saleAt("owner", shopA).expect(201);
      bills[key] = res.body.orderNo;
      await prisma.order.update({ where: { orderNo: res.body.orderNo }, data: { createdAt: new Date(Date.now() - days * DAY_MS) } });
    }
  });

  const listed = async (who: Key, day: string) => {
    const res = await agents[who].get("/api/admin/pos/sales").query({ locationId: shopA, day }).expect(200);
    return { orderNos: res.body.items.map((i: { orderNo: string }) => i.orderNo) as string[], window: res.body.window };
  };

  it("shows STAFF and STORE_STAFF a 6-day-old bill but not an 8-day-old one", async () => {
    for (const who of ["staff", "store"] as const) {
      const recent = await listed(who, ymdDaysAgo(6));
      expect(recent.orderNos).toContain(bills.recent);
      expect(recent.window).toEqual({ first: ymdDaysAgo(6), last: istYmd() });
      // An older day is clamped to the first day of the window, not refused.
      const old = await listed(who, ymdDaysAgo(8));
      expect(old.orderNos).toContain(bills.recent);
      expect(old.orderNos).not.toContain(bills.old);
      expect((await agents[who].get(`/api/admin/pos/sales/${bills.recent}/receipt`)).status).toBe(200);
      const hidden = await agents[who].get(`/api/admin/pos/sales/${bills.old}/receipt`);
      expect(hidden.status).toBe(404);
      expect(hidden.body.error).toBe("Sale not found");
      expect((await agents[who].post(`/api/admin/pos/sales/${bills.old}/returns`).send({ lines: [], refundMethod: "CASH" })).status).toBe(404);
    }
    const future = await listed("staff", "2099-01-01");
    expect(future.window.last).toBe(istYmd());
  });

  it("refuses STAFF and STORE_STAFF an older day's report, cash and close, but not OWNER", async () => {
    const old = ymdDaysAgo(8);
    for (const who of ["staff", "store"] as const) {
      expect((await agents[who].get("/api/admin/pos/day").query({ locationId: shopA, day: old })).status).toBe(403);
      expect((await agents[who].get("/api/admin/pos/day/opening-suggestion").query({ locationId: shopA, day: old })).status).toBe(403);
      expect((await agents[who].get("/api/admin/pos/cash").query({ locationId: shopA, day: old })).status).toBe(403);
      expect((await agents[who].post("/api/admin/pos/day/tally").send({ locationId: shopA, day: old })).status).toBe(403);
      expect((await agents[who].get("/api/admin/pos/day").query({ locationId: shopA, day: ymdDaysAgo(6) })).status).toBe(200);
      expect((await agents[who].get("/api/admin/pos/cash").query({ locationId: shopA })).status).toBe(200);
    }
    expect((await agents.owner.get("/api/admin/pos/day").query({ locationId: shopA, day: old })).status).toBe(200);
  });

  it("lets OWNER read any past day close, and refuses a future or malformed day", async () => {
    const past = await agents.owner.get("/api/admin/pos/day").query({ locationId: shopA, day: ymdDaysAgo(40) }).expect(200);
    expect(past.body).toHaveProperty("tallySaves");
    expect((await agents.staff.get("/api/admin/pos/day").query({ locationId: shopA, day: ymdDaysAgo(40) })).status).toBe(403);
    expect((await agents.owner.get("/api/admin/pos/day").query({ locationId: shopA, day: ymdDaysAgo(-1) })).status).toBe(400);
    expect((await agents.owner.get("/api/admin/pos/day").query({ locationId: shopA, day: "2026-13-40" })).status).toBe(400);
  });

  it("does not limit OWNER", async () => {
    const old = await listed("owner", ymdDaysAgo(8));
    expect(old.orderNos).toContain(bills.old);
    expect(old.window).toBeNull();
    expect((await agents.owner.get(`/api/admin/pos/sales/${bills.old}/receipt`)).status).toBe(200);
  });
});
