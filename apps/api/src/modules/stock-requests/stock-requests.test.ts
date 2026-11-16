import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { applyStockChange } from "../../lib/stock.js";
import { loginIpLimiter } from "../admin/routes.js";
import { notifyOrderPicks, notifyRequestCreated, notifyRequestDecided, notifyTransferReceived, notifyTransferSent } from "./notify.js";

// Integration tests against the dev database. Every row created here is prefixed srq- / SRQ- and removed again.
const app = createApp();
const password = "srq-correct-horse-battery";
const SLUG = "srq-product";
const PHONE = "+917000000771";
const ORDER_NO = "BB-2026-977001";
const users = { owner: "srq-owner", store: "srq-store", staffA: "srq-staff-a", staffB: "srq-staff-b" };
type Agent = ReturnType<typeof request.agent>;

const agents = {} as Record<keyof typeof users, Agent>;
const ids = {} as Record<keyof typeof users, number>;
let mainId = 0;
let shopA = 0;
let shopB = 0;
const v = { a: 0, b: 0 };

const levelOf = async (variantId: number, locationId: number) =>
  (await prisma.inventoryLevel.findUnique({ where: { variantId_locationId: { variantId, locationId } } }))?.quantity ?? 0;
const stockOf = async (id: number) => (await prisma.productVariant.findUniqueOrThrow({ where: { id } })).stock;
/** Notification side effects run in the background; tests call the notifiers directly and await them. */
const alerts = (where: object) => prisma.securityAlert.findMany({ where: { summary: { contains: "SRQ" }, ...where }, orderBy: { id: "asc" } });

async function cleanup() {
  const locs = await prisma.location.findMany({ where: { code: { startsWith: "SRQ" } }, select: { id: true } });
  const locIds = locs.map((l) => l.id);
  await prisma.securityAlert.deleteMany({ where: { OR: [{ locationId: { in: locIds } }, { summary: { contains: "SRQ" } }] } });
  await prisma.order.deleteMany({ where: { orderNo: ORDER_NO } });
  await prisma.customer.deleteMany({ where: { phone: PHONE } });
  await prisma.stockRequest.deleteMany({ where: { OR: [{ fromLocationId: { in: locIds } }, { toLocationId: { in: locIds } }] } });
  await prisma.stockTransfer.deleteMany({ where: { OR: [{ fromLocationId: { in: locIds } }, { toLocationId: { in: locIds } }] } });
  await prisma.stockMovement.deleteMany({ where: { variant: { product: { slug: SLUG } } } });
  await prisma.product.deleteMany({ where: { slug: SLUG } });
  await prisma.location.deleteMany({ where: { id: { in: locIds } } });
  await prisma.user.deleteMany({ where: { username: { in: Object.values(users) } } });
}

async function seedStock(variantId: number, locationId: number, delta: number) {
  await prisma.$transaction((tx) => applyStockChange(tx, { variantId, locationId, delta, reason: "ADJUST", note: "srq seed" }));
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  const passwordHash = await argon2.hash(password);
  // Shop names carry SRQ so every notification summary about them is easy to find and remove.
  shopA = (await prisma.location.create({ data: { name: "SRQ Shop A", code: "SRQ-A", type: "STORE" } })).id;
  shopB = (await prisma.location.create({ data: { name: "SRQ Shop B", code: "SRQ-B", type: "STORE" } })).id;
  mainId = (await prisma.location.findUniqueOrThrow({ where: { code: "MAIN" } })).id;
  const roles = { owner: "OWNER", store: "STORE_STAFF", staffA: "STAFF", staffB: "STAFF" } as const;
  for (const key of Object.keys(users) as (keyof typeof users)[]) {
    ids[key] = (await prisma.user.create({ data: { username: users[key], name: `SRQ ${key}`, role: roles[key], passwordHash } })).id;
  }
  await prisma.staffLocation.createMany({ data: [{ userId: ids.staffA, locationId: shopA }, { userId: ids.staffB, locationId: shopB }] });
  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "SRQ Test Romper",
      slug: SLUG,
      description: "test",
      price: 10_000,
      mrp: 10_000,
      websiteReserve: 0,
      categoryId: category.id,
      variants: {
        create: [
          { sku: "srq-a", label: "A", price: 10_000, mrp: 10_000, sortOrder: 0, barcode: "SRQ0000000001" },
          { sku: "srq-b", label: "B", price: 10_000, mrp: 10_000, sortOrder: 1 },
        ],
      },
    },
    include: { variants: { orderBy: { sortOrder: "asc" } } },
  });
  [v.a, v.b] = product.variants.map((x) => x.id);
  await seedStock(v.a, mainId, 20);
  await seedStock(v.b, mainId, 10);
  await seedStock(v.a, shopA, 5);
  for (const key of Object.keys(users) as (keyof typeof users)[]) {
    loginIpLimiter.reset();
    agents[key] = request.agent(app);
    await agents[key].post("/api/admin/auth/login").send({ username: users[key], password }).expect(200);
  }
});

afterAll(async () => {
  // Let background notifications from the last requests land before their rows are removed.
  await new Promise((resolve) => setTimeout(resolve, 500));
  await cleanup();
  await prisma.$disconnect();
});

describe("POS shop stock: access", () => {
  it("lists only the staff member's own shop and refuses another shop", async () => {
    const own = await agents.staffA.get(`/api/admin/pos/stock/levels?locationId=${shopA}`).expect(200);
    expect(own.body.items.map((r: { variant: { sku: string } }) => r.variant.sku)).toContain("srq-a");
    expect((await agents.staffA.get(`/api/admin/pos/stock/levels?locationId=${shopB}`)).status).toBe(403);
    expect((await agents.staffA.get(`/api/admin/pos/stock/notifications?locationId=${shopB}`)).status).toBe(403);
    expect((await agents.staffB.get(`/api/admin/pos/stock/incoming?locationId=${shopA}`)).status).toBe(403);
    // Owners may use any shop's till.
    await agents.owner.get(`/api/admin/pos/stock/levels?locationId=${shopB}`).expect(200);
  });

  it("finds a size by exact barcode and flags low stock", async () => {
    const found = await agents.staffA.get(`/api/admin/pos/stock/levels?locationId=${shopA}&q=SRQ0000000001`).expect(200);
    expect(found.body.items).toHaveLength(1);
    expect(found.body.items[0]).toMatchObject({ quantity: 5, low: false });
    const low = await agents.staffA.get(`/api/admin/pos/stock/levels?locationId=${shopA}&lowOnly=true&q=srq`).expect(200);
    expect(low.body.items).toHaveLength(0);
  });

  it("keeps the store side to store roles and the POS side to POS roles", async () => {
    expect((await agents.staffA.get("/api/admin/stock-requests")).status).toBe(403);
    expect((await agents.staffA.get("/api/admin/stock-requests/notifications")).status).toBe(403);
    expect((await agents.store.get(`/api/admin/pos/stock/levels?locationId=${shopA}`)).status).toBe(403);
    await agents.store.get("/api/admin/stock-requests").expect(200);
    await agents.owner.get("/api/admin/stock-requests/notifications").expect(200);
  });
});

describe("shop request to the store", () => {
  let requestId = 0;
  let transferId = 0;

  it("creates a request, notifies the store only, and the shop cannot touch another shop's request", async () => {
    const created = await agents.staffA
      .post("/api/admin/pos/stock/requests")
      .send({ locationId: shopA, note: "SRQ weekend", lines: [{ variantId: v.a, qty: 4 }, { variantId: v.b, qty: 3 }] })
      .expect(201);
    requestId = created.body.id;
    expect(created.body).toMatchObject({ type: "SHOP_REQUEST", status: "OPEN", fromLocation: { id: mainId }, toLocation: { id: shopA } });
    expect((await agents.staffA.post("/api/admin/pos/stock/requests").send({ locationId: shopB, lines: [{ variantId: v.a, qty: 1 }] })).status).toBe(403);
    expect((await agents.staffB.post(`/api/admin/pos/stock/requests/${requestId}/cancel`).send({ locationId: shopB })).status).toBe(404);

    // The route already queued it in the background; a repeat is deduped either way.
    await notifyRequestCreated(requestId, ids.staffA);
    expect(await notifyRequestCreated(requestId, ids.staffA)).toBe(false);
    expect(await prisma.securityAlert.count({ where: { dedupeKey: `request-new-${requestId}` } })).toBe(1);
    const store = await agents.store.get("/api/admin/stock-requests/notifications").expect(200);
    expect(store.body.items.some((n: { summary: string }) => n.summary.includes(created.body.number))).toBe(true);
    const shop = await agents.staffA.get(`/api/admin/pos/stock/notifications?locationId=${shopA}`).expect(200);
    expect(shop.body.items.some((n: { summary: string }) => n.summary.includes(created.body.number))).toBe(false);
  });

  it("approves part of it from MAIN: a SENT transfer leaves MAIN, website stock drops while in transit", async () => {
    const detail = await agents.store.get(`/api/admin/stock-requests/${requestId}`).expect(200);
    const [lineA, lineB] = detail.body.lines;
    expect((await agents.store.post(`/api/admin/stock-requests/${requestId}/approve`).send({ lines: [{ lineId: lineA.id, qty: 9 }] })).status).toBe(400);
    const approved = await agents.store
      .post(`/api/admin/stock-requests/${requestId}/approve`)
      .send({ lines: [{ lineId: lineA.id, qty: 4 }, { lineId: lineB.id, qty: 1 }] })
      .expect(200);
    expect(approved.body.status).toBe("PARTIAL");
    transferId = approved.body.transfer.id;
    expect(await levelOf(v.a, mainId)).toBe(16);
    expect(await levelOf(v.b, mainId)).toBe(9);
    expect(await stockOf(v.a)).toBe(16 + 5);
    // A second decision is refused.
    expect((await agents.owner.post(`/api/admin/stock-requests/${requestId}/approve`).send({ lines: [{ lineId: lineA.id, qty: 1 }] })).status).toBe(409);
    expect((await agents.owner.post(`/api/admin/stock-requests/${requestId}/decline`).send({ reason: "too late" })).status).toBe(409);

    await notifyRequestDecided(requestId, ids.store);
    await notifyTransferSent(transferId, ids.store);
    const shopA_ = await agents.staffA.get(`/api/admin/pos/stock/notifications?locationId=${shopA}`).expect(200);
    expect(shopA_.body.unread).toBeGreaterThanOrEqual(2);
    const shopB_ = await agents.staffB.get(`/api/admin/pos/stock/notifications?locationId=${shopB}`).expect(200);
    expect(shopB_.body.items).toHaveLength(0);
  });

  it("another shop cannot receive the transfer; the shop confirms a shortage with a note; a repeat gets 409", async () => {
    const incoming = await agents.staffA.get(`/api/admin/pos/stock/incoming?locationId=${shopA}`).expect(200);
    const transfer = incoming.body.open.find((t: { id: number }) => t.id === transferId);
    const itemA = transfer.items.find((i: { variant: { id: number } }) => i.variant.id === v.a);
    const itemB = transfer.items.find((i: { variant: { id: number } }) => i.variant.id === v.b);
    const lines = [{ itemId: itemA.id, receivedQty: 3 }, { itemId: itemB.id, receivedQty: 1 }];

    // Owner may use both shops but the transfer is addressed to shop A.
    expect((await agents.owner.post(`/api/admin/pos/stock/transfers/${transferId}/receive`).send({ locationId: shopB, lines })).status).toBe(403);
    expect((await agents.staffB.post(`/api/admin/pos/stock/transfers/${transferId}/receive`).send({ locationId: shopA, lines })).status).toBe(403);
    expect((await agents.staffA.post(`/api/admin/pos/stock/transfers/${transferId}/receive`).send({ locationId: shopA, lines })).status).toBe(400);
    expect(
      (await agents.staffA.post(`/api/admin/pos/stock/transfers/${transferId}/receive`).send({ locationId: shopA, lines: [{ itemId: itemA.id, receivedQty: 5 }] })).status,
    ).toBe(400);

    const ok = await agents.staffA
      .post(`/api/admin/pos/stock/transfers/${transferId}/receive`)
      .send({ locationId: shopA, lines, note: "SRQ one piece torn" })
      .expect(200);
    expect(ok.body.short).toBe(1);
    expect(await levelOf(v.a, shopA)).toBe(8);
    expect(await levelOf(v.b, shopA)).toBe(1);
    // The torn piece is written off: pooled website stock = MAIN 16 + shop A 8.
    expect(await stockOf(v.a)).toBe(24);
    const again = await agents.staffA.post(`/api/admin/pos/stock/transfers/${transferId}/receive`).send({ locationId: shopA, lines, note: "x" });
    expect(again.status).toBe(409);

    const saved = await prisma.stockTransfer.findUniqueOrThrow({ where: { id: transferId }, include: { items: true } });
    expect(saved).toMatchObject({ status: "RECEIVED", receivedById: ids.staffA, receiveNote: "SRQ one piece torn" });
    expect((await prisma.stockRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe("FULFILLED");
    expect(await prisma.auditLog.count({ where: { action: "transfer.received", targetId: saved.number } })).toBe(1);

    await notifyTransferReceived(transferId, ids.staffA);
    const store = await agents.store.get("/api/admin/stock-requests/notifications").expect(200);
    expect(store.body.items.some((n: { kind: string; summary: string }) => n.kind === "transfer-short" && n.summary.includes("1 short"))).toBe(true);
  });

  it("declines with a reason and lets the shop see the outcome", async () => {
    const created = await agents.staffA.post("/api/admin/pos/stock/requests").send({ locationId: shopA, lines: [{ variantId: v.b, qty: 2 }] }).expect(201);
    expect((await agents.store.post(`/api/admin/stock-requests/${created.body.id}/decline`).send({ reason: "" })).status).toBe(400);
    await agents.store.post(`/api/admin/stock-requests/${created.body.id}/decline`).send({ reason: "SRQ none left" }).expect(200);
    await notifyRequestDecided(created.body.id, ids.store);
    const mine = await agents.staffA.get(`/api/admin/pos/stock/requests?locationId=${shopA}`).expect(200);
    expect(mine.body.recent.find((r: { id: number }) => r.id === created.body.id)).toMatchObject({ status: "DECLINED", decisionNote: "SRQ none left" });
    const shop = await agents.staffA.get(`/api/admin/pos/stock/notifications?locationId=${shopA}`).expect(200);
    expect(shop.body.items.some((n: { summary: string }) => n.summary.includes("declined: SRQ none left"))).toBe(true);
  });
});

describe("return request from the store", () => {
  it("the shop sends an adjusted quantity (never more than on hand), stock moves, MAIN receives", async () => {
    const created = await agents.store
      .post("/api/admin/stock-requests/returns")
      .send({ fromLocationId: shopA, toLocationId: mainId, note: "SRQ end of season", lines: [{ variantId: v.a, qty: 6 }] })
      .expect(201);
    await notifyRequestCreated(created.body.id, ids.store);
    const shopNotes = await agents.staffA.get(`/api/admin/pos/stock/notifications?locationId=${shopA}`).expect(200);
    expect(shopNotes.body.items.some((n: { kind: string }) => n.kind === "return-request")).toBe(true);

    const list = await agents.staffA.get(`/api/admin/pos/stock/returns?locationId=${shopA}`).expect(200);
    const req = list.body.open.find((r: { id: number }) => r.id === created.body.id);
    const lineId = req.lines[0].id;
    expect((await agents.staffB.post(`/api/admin/pos/stock/returns/${req.id}/send`).send({ locationId: shopB, lines: [{ lineId, qty: 1 }] })).status).toBe(404);

    // Shop A has 8; ask for 6 but pretend more is asked than on hand by draining stock first.
    await seedStock(v.a, shopA, -4);
    const tooMany = await agents.staffA.post(`/api/admin/pos/stock/returns/${req.id}/send`).send({ locationId: shopA, lines: [{ lineId, qty: 6 }] });
    expect(tooMany.status).toBe(409);
    expect((await prisma.stockRequest.findUniqueOrThrow({ where: { id: req.id } })).status).toBe("OPEN"); // rolled back
    expect(await levelOf(v.a, shopA)).toBe(4);

    const sent = await agents.staffA.post(`/api/admin/pos/stock/returns/${req.id}/send`).send({ locationId: shopA, lines: [{ lineId, qty: 4 }], note: "SRQ all we have" }).expect(200);
    expect(sent.body.status).toBe("PARTIAL");
    expect(await levelOf(v.a, shopA)).toBe(0);
    expect((await agents.staffA.post(`/api/admin/pos/stock/returns/${req.id}/send`).send({ locationId: shopA, lines: [{ lineId, qty: 1 }] })).status).toBe(409);

    await agents.store.post(`/api/admin/inventory/transfers/${sent.body.transfer.id}/receive`).expect(200);
    expect(await levelOf(v.a, mainId)).toBe(20);
    expect((await prisma.stockRequest.findUniqueOrThrow({ where: { id: req.id } })).status).toBe("FULFILLED");
    expect(await stockOf(v.a)).toBe(20);

    await notifyRequestDecided(req.id, ids.staffA);
    const store = await agents.store.get("/api/admin/stock-requests/notifications").expect(200);
    expect(store.body.items.some((n: { kind: string; summary: string }) => n.kind === "return-outcome" && n.summary.includes("partly sent"))).toBe(true);
  });

  it("a shop declines a move to another shop with a reason; the store can cancel an open one", async () => {
    const move = await agents.owner
      .post("/api/admin/stock-requests/returns")
      .send({ fromLocationId: shopA, toLocationId: shopB, lines: [{ variantId: v.b, qty: 1 }] })
      .expect(201);
    expect((await agents.staffA.post(`/api/admin/pos/stock/returns/${move.body.id}/decline`).send({ locationId: shopA, reason: "" })).status).toBe(400);
    await agents.staffA.post(`/api/admin/pos/stock/returns/${move.body.id}/decline`).send({ locationId: shopA, reason: "SRQ needed here" }).expect(200);
    expect((await agents.store.post(`/api/admin/stock-requests/${move.body.id}/cancel`)).status).toBe(409);

    const other = await agents.store.post("/api/admin/stock-requests/returns").send({ fromLocationId: shopA, toLocationId: mainId, lines: [{ variantId: v.b, qty: 1 }] }).expect(201);
    await agents.store.post(`/api/admin/stock-requests/${other.body.id}/cancel`).expect(200);
    expect((await agents.store.post("/api/admin/stock-requests/returns").send({ fromLocationId: mainId, toLocationId: shopA, lines: [{ variantId: v.b, qty: 1 }] })).status).toBe(400);
  });
});

describe("website order picks", () => {
  let itemId = 0;

  beforeAll(async () => {
    const customer = await prisma.customer.create({ data: { name: "SRQ Parent", phone: PHONE } });
    const order = await prisma.order.create({
      data: {
        orderNo: ORDER_NO,
        customerId: customer.id,
        channel: "ONLINE",
        status: "PAID",
        shipName: "SRQ",
        shipPhone: PHONE,
        shipLine1: "x",
        shipCity: "Kochi",
        shipState: "Kerala",
        shipPincode: "682001",
        subtotal: 20_000,
        total: 20_000,
        items: {
          create: [
            {
              variantId: v.b,
              productName: "SRQ Test Romper",
              variantLabel: "B",
              sku: "srq-b",
              price: 10_000,
              mrp: 10_000,
              qty: 2,
              pickFrom: [{ locationId: mainId, name: "Main", qty: 1 }, { locationId: shopA, name: "SRQ Shop A", qty: 1 }],
            },
          ],
        },
      },
      include: { items: true },
    });
    itemId = order.items[0].id;
  });

  it("lists the line only for the shop it is picked from and notifies only that shop", async () => {
    const a = await agents.staffA.get(`/api/admin/pos/stock/picks?locationId=${shopA}`).expect(200);
    const mine = a.body.items.find((o: { orderNo: string }) => o.orderNo === ORDER_NO);
    expect(mine.lines).toEqual([expect.objectContaining({ orderItemId: itemId, qty: 1, pickedAt: null })]);
    const b = await agents.staffB.get(`/api/admin/pos/stock/picks?locationId=${shopB}`).expect(200);
    expect(b.body.items.some((o: { orderNo: string }) => o.orderNo === ORDER_NO)).toBe(false);

    expect(await notifyOrderPicks(ORDER_NO)).toBe(1); // MAIN is not a shop
    expect(await notifyOrderPicks(ORDER_NO)).toBe(0);
    const notes = await prisma.securityAlert.findMany({ where: { kind: "web-pick", summary: { contains: ORDER_NO } } });
    expect(notes.map((n) => n.locationId)).toEqual([shopA]);
  });

  it("marks picked then handed over with who and when; repeats and other shops are refused", async () => {
    expect((await agents.staffA.post(`/api/admin/pos/stock/picks/${itemId}/handed-over`).send({ locationId: shopA })).status).toBe(409);
    expect((await agents.owner.post(`/api/admin/pos/stock/picks/${itemId}/picked`).send({ locationId: shopB })).status).toBe(404);
    await agents.staffA.post(`/api/admin/pos/stock/picks/${itemId}/picked`).send({ locationId: shopA }).expect(200);
    expect((await agents.staffA.post(`/api/admin/pos/stock/picks/${itemId}/picked`).send({ locationId: shopA })).status).toBe(409);
    await agents.staffA.post(`/api/admin/pos/stock/picks/${itemId}/handed-over`).send({ locationId: shopA }).expect(200);
    const pick = await prisma.orderPick.findUniqueOrThrow({ where: { orderItemId_locationId: { orderItemId: itemId, locationId: shopA } } });
    expect(pick).toMatchObject({ pickedById: ids.staffA, handedOverById: ids.staffA, qty: 1 });
    // Status only: the stock was taken at checkout.
    expect(await levelOf(v.b, shopA)).toBe(1);

    const order = await agents.owner.get(`/api/admin/orders/${ORDER_NO}`).expect(200);
    expect(order.body.order.items[0].picks).toEqual([expect.objectContaining({ locationId: shopA, handedOverBy: { name: "SRQ staffA" } })]);
  });
});

describe("stock notifications", () => {
  it("never show in the ops bell and mark read per user", async () => {
    const ops = await agents.owner.get("/api/admin/notifications").expect(200);
    expect(ops.body.items.some((n: { category: string }) => n.category === "SHOP_STOCK" || n.category === "STORE_STOCK")).toBe(false);

    const before = await agents.staffA.get(`/api/admin/pos/stock/notifications?locationId=${shopA}`).expect(200);
    expect(before.body.unread).toBeGreaterThan(0);
    const first = before.body.items[0].id;
    await agents.staffA.post(`/api/admin/pos/stock/notifications/${first}/read?locationId=${shopA}`).expect(204);
    // Another shop's staff cannot mark it.
    expect((await agents.staffB.post(`/api/admin/pos/stock/notifications/${first}/read?locationId=${shopB}`)).status).toBe(404);
    await agents.staffA.post(`/api/admin/pos/stock/notifications/read-all?locationId=${shopA}`).expect(204);
    expect((await agents.staffA.get(`/api/admin/pos/stock/notifications?locationId=${shopA}`).expect(200)).body.unread).toBe(0);
    // The owner reads the same shop independently.
    expect((await agents.owner.get(`/api/admin/pos/stock/notifications?locationId=${shopA}`).expect(200)).body.unread).toBeGreaterThan(0);
    expect((await alerts({ category: "STORE_STOCK" })).every((a) => a.locationId === shopA)).toBe(true);
  });
});
