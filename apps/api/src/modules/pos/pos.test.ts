import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";
import { applyStockChange, takeOnlineStock } from "../../lib/stock.js";
import { approvalLimiter, DEFAULT_POS_SETTINGS, WALK_IN_PHONE } from "./service.js";

// Integration tests against the dev database. Every row created here is prefixed pos- / POS-TEST and removed again.
const app = createApp();
const username = "pos-cashier";
const password = "pos-correct-horse-battery";
const SLUG = "pos-test-product";
const SHOP_CODE = "POS-TEST-SHOP";
const PHONE = "+919000000101";
const ownerName = "pos-owner";
const ownerPassword = "pos-owner-staple-battery";
const POS_SETTING_KEYS = ["posMaxLineDiscountPct", "posMaxBillDiscountPct", "posRoundOff"];
let savedSettings: { key: string; value: string }[] = [];
type Agent = ReturnType<typeof request.agent>;

let agent: Agent;
let shopId = 0;
let webId = 0;
const v = { a: 0, b: 0 };

const levelOf = async (variantId: number, locationId: number) =>
  (await prisma.inventoryLevel.findUnique({ where: { variantId_locationId: { variantId, locationId } } }))?.quantity ?? 0;
const stockOf = async (id: number) => (await prisma.productVariant.findUniqueOrThrow({ where: { id } })).stock;

const sale = (body: Record<string, unknown>) => agent.post("/api/admin/pos/sales").send({ locationId: shopId, ...body });

async function cleanup() {
  const shop = await prisma.location.findUnique({ where: { code: SHOP_CODE } });
  if (shop) {
    const orders = await prisma.posSale.findMany({ where: { locationId: shop.id }, select: { orderId: true } });
    const orderIds = orders.map((o) => o.orderId);
    await prisma.posDayClose.deleteMany({ where: { locationId: shop.id } });
    await prisma.posDayOpen.deleteMany({ where: { locationId: shop.id } });
    await prisma.posReturn.deleteMany({ where: { locationId: shop.id } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  }
  await prisma.stockMovement.deleteMany({ where: { variant: { product: { slug: SLUG } } } });
  await prisma.product.deleteMany({ where: { slug: SLUG } });
  await prisma.location.deleteMany({ where: { code: SHOP_CODE } });
  await prisma.customer.deleteMany({ where: { phone: PHONE, orders: { none: {} } } });
  await prisma.auditLog.deleteMany({ where: { actor: { username: { in: [username, ownerName] } } } });
  await prisma.user.deleteMany({ where: { username: { in: [username, ownerName] } } });
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  approvalLimiter.reset();
  savedSettings = await prisma.setting.findMany({ where: { key: { in: POS_SETTING_KEYS } }, select: { key: true, value: true } });
  await prisma.setting.deleteMany({ where: { key: { in: POS_SETTING_KEYS } } });
  const cashier = await prisma.user.create({ data: { username, name: "POS Cashier", role: "STAFF", passwordHash: await argon2.hash(password) } });
  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "pos Test Romper",
      slug: SLUG,
      description: "test",
      price: 50_000,
      mrp: 60_000,
      categoryId: category.id,
      variants: {
        create: [
          { sku: "pos-test-a", label: "A", price: 50_000, mrp: 60_000, barcode: "pos-test-8901", sortOrder: 0, stock: 7 },
          { sku: "pos-test-b", label: "B", price: 25_000, mrp: 30_000, sortOrder: 1 },
        ],
      },
    },
    include: { variants: { orderBy: { sortOrder: "asc" } } },
  });
  [v.a, v.b] = product.variants.map((x) => x.id);
  webId = (await prisma.location.findUniqueOrThrow({ where: { code: "WEB" } })).id;
  const shop = await prisma.location.create({ data: { name: "pos Test Shop", code: SHOP_CODE, billPrefix: `T${SHOP_CODE}`, type: "STORE", phone: "9876500000" } });
  shopId = shop.id;
  // STAFF may only use the POS at an assigned shop.
  await prisma.staffLocation.create({ data: { userId: cashier.id, locationId: shopId } });
  await prisma.inventoryLevel.createMany({
    data: [
      { variantId: v.a, locationId: shopId, quantity: 5 },
      { variantId: v.b, locationId: shopId, quantity: 2 },
      { variantId: v.a, locationId: webId, quantity: 7 },
    ],
  });
  agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
});

afterAll(async () => {
  await cleanup();
  await prisma.setting.deleteMany({ where: { key: { in: POS_SETTING_KEYS } } });
  if (savedSettings.length > 0) await prisma.setting.createMany({ data: savedSettings });
  await prisma.$disconnect();
});

describe("pos", () => {
  let orderNo = "";

  // These sales use 10-17% discounts; run them under wider caps than the 5% defaults (caps are tested in pos v2 and attendance.test.ts).
  beforeAll(async () => {
    await prisma.setting.createMany({
      data: [
        { key: "posMaxLineDiscountPct", value: "20" },
        { key: "posMaxBillDiscountPct", value: "10" },
      ],
    });
  });
  afterAll(async () => {
    await prisma.setting.deleteMany({ where: { key: { in: POS_SETTING_KEYS } } });
  });

  it("rejects requests without a staff session", async () => {
    expect((await request(app).get("/api/admin/pos/shops")).status).toBe(401);
    expect((await request(app).post("/api/admin/pos/sales").send({})).status).toBe(401);
  });

  it("lists the shop and finds a variant by exact barcode with the shop quantity", async () => {
    const shops = await agent.get("/api/admin/pos/shops").expect(200);
    expect(shops.body.items.map((s: { id: number }) => s.id)).toContain(shopId);
    const found = await agent.get("/api/admin/pos/products").query({ locationId: shopId, q: "pos-test-8901" }).expect(200);
    expect(found.body.exactVariantId).toBe(v.a);
    expect(found.body.items[0]).toMatchObject({ variantId: v.a, quantity: 5 });
  });

  it("adds a size at once by its SKU: any case, and with spaces or dashes ignored", async () => {
    for (const q of ["pos-test-b", "POS-TEST-B", "POS TEST B", "postestb"]) {
      const found = await agent.get("/api/admin/pos/products").query({ locationId: shopId, q }).expect(200);
      expect(found.body.exactVariantId, q).toBe(v.b);
      expect(found.body.items[0].variantId).toBe(v.b);
    }
    // A partial SKU is a search, not an exact hit.
    const partial = await agent.get("/api/admin/pos/products").query({ locationId: shopId, q: "pos-test" }).expect(200);
    expect(partial.body.exactVariantId).toBeNull();
  });

  it("sells from the shop stock only, with a split payment and cash change", async () => {
    const res = await sale({
      lines: [
        { variantId: v.a, qty: 2, unitPrice: 50_000 },
        { variantId: v.b, qty: 1, unitPrice: 25_000 },
      ],
      discount: { type: "PERCENT", value: 10 },
      customer: { phone: "9000000101", name: "pos Test Parent" },
      payments: [
        { method: "CASH", amount: 50_000 },
        { method: "UPI", amount: 62_500, reference: "pos-upi-1" },
      ],
      cashTendered: 60_000,
    }).expect(201);
    expect(res.body).toMatchObject({ total: 112_500, changeGiven: 10_000 });
    // The shop's own counter: its first bill.
    expect(res.body.orderNo).toBe(`T${SHOP_CODE}-00001`);
    orderNo = res.body.orderNo;

    expect(await levelOf(v.a, shopId)).toBe(3);
    expect(await levelOf(v.b, shopId)).toBe(1);
    // The old WEB row is ignored; the website sells the pooled shop stock (3) minus the reserve of 2.
    expect(await levelOf(v.a, webId)).toBe(7);
    expect(await stockOf(v.a)).toBe(1);

    const order = await prisma.order.findUniqueOrThrow({ where: { orderNo }, include: { payments: true, events: true } });
    expect(order).toMatchObject({ channel: "POS", status: "DELIVERED", subtotal: 125_000, discount: 12_500 });
    expect(order.payments.map((p) => [p.provider, p.method, p.status])).toEqual([
      ["POS", "CASH", "SUCCESS"],
      ["POS", "UPI", "SUCCESS"],
    ]);
    expect(order.events.map((e) => e.status)).toEqual(["DELIVERED"]);

    const receipt = await agent.get(`/api/admin/pos/sales/${orderNo}/receipt`).expect(200);
    expect(receipt.body).toMatchObject({ orderNo, total: 112_500, shop: { id: shopId, name: "pos Test Shop" } });
    expect(receipt.body.customer).toMatchObject({ phone: PHONE });
  });

  it("requires payments to equal the total and refuses prices above MRP", async () => {
    const short = await sale({ lines: [{ variantId: v.b, qty: 1 }], payments: [{ method: "CARD", amount: 20_000 }] });
    expect(short.status).toBe(400);
    const overMrp = await sale({
      lines: [{ variantId: v.b, qty: 1, unitPrice: 40_000 }],
      payments: [{ method: "CARD", amount: 40_000 }],
    });
    expect(overMrp.status).toBe(400);
    expect(await levelOf(v.b, shopId)).toBe(1);
  });

  it("refuses a sale at a shop without a bill prefix, with a message telling staff to set it", async () => {
    await prisma.location.update({ where: { id: shopId }, data: { billPrefix: null } });
    try {
      const res = await sale({ lines: [{ variantId: v.a, qty: 1, unitPrice: 50_000 }], payments: [{ method: "CARD", amount: 50_000 }] });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/no bill number prefix.*Locations page/);
      expect(await levelOf(v.a, shopId)).toBe(3);
    } finally {
      await prisma.location.update({ where: { id: shopId }, data: { billPrefix: `T${SHOP_CODE}` } });
    }
  });

  it("reuses one walk-in customer for sales without a phone", async () => {
    const one = await sale({ lines: [{ variantId: v.a, qty: 1, unitPrice: 50_000 }], payments: [{ method: "CARD", amount: 50_000 }] }).expect(201);
    const two = await sale({
      lines: [{ variantId: v.a, qty: 1, unitPrice: 50_000 }],
      discount: { type: "FLAT", value: 5_000 },
      payments: [{ method: "CASH", amount: 45_000 }],
    }).expect(201);
    // Bills at a shop are numbered one after another from its own counter.
    expect(one.body.orderNo).toMatch(new RegExp(`^T${SHOP_CODE}-\\d{5}$`));
    expect(Number(two.body.orderNo.slice(-5))).toBe(Number(one.body.orderNo.slice(-5)) + 1);
    const orders = await prisma.order.findMany({ where: { orderNo: { in: [one.body.orderNo, two.body.orderNo] } } });
    const walkIn = await prisma.customer.findUniqueOrThrow({ where: { phone: WALK_IN_PHONE } });
    expect(orders.map((o) => o.customerId)).toEqual([walkIn.id, walkIn.id]);
    expect(await levelOf(v.a, shopId)).toBe(1);
  });

  it("restocks a return at the shop and never returns more than was sold", async () => {
    const receipt = await agent.get(`/api/admin/pos/sales/${orderNo}/receipt`).expect(200);
    const lineA = receipt.body.items.find((i: { sku: string }) => i.sku === "pos-test-a");
    const straight = await agent
      .post(`/api/admin/pos/sales/${orderNo}/returns`)
      .send({ lines: [{ orderItemId: lineA.id, qty: 1 }], reason: "Wrong size", unusedConfirmed: true });
    expect(straight.status).toBe(400);
    const res = await agent
      .post(`/api/admin/pos/sales/${orderNo}/exchange`)
      .send({
        lines: [{ orderItemId: lineA.id, qty: 1 }],
        reason: "Wrong size",
        unusedConfirmed: true,
        // A is valued at its MRP (600); the cashier takes back its 100 off MRP and its 50 share of the 10% bill discount.
        discountTakeBack: 15_000,
        sale: { locationId: shopId, lines: [{ variantId: v.a, qty: 1, unitPrice: 50_000 }], payments: [{ method: "CASH", amount: 5_000 }] },
      })
      .expect(201);
    expect(res.body.returnNumber).toMatch(/^POSR-\d{6}$/);
    expect(res.body).toMatchObject({ returnedValue: 45_000, netPayable: 5_000, netRefund: 0 });
    // One A back into the shop stock, one A out on the new bill.
    expect(await levelOf(v.a, shopId)).toBe(1);
    expect(await levelOf(v.a, webId)).toBe(7);

    const tooMany = await agent
      .post(`/api/admin/pos/sales/${orderNo}/returns`)
      .send({ lines: [{ orderItemId: lineA.id, qty: 2 }], damaged: true, reason: "Torn when bought" });
    expect(tooMany.status).toBe(409);
    expect(await levelOf(v.a, shopId)).toBe(1);
  });

  it("totals the day by payment method and saves the tally again", async () => {
    const day = await agent.get("/api/admin/pos/day").query({ locationId: shopId }).expect(200);
    expect(day.body.closed).toBeNull();
    expect(day.body.report).toMatchObject({
      saleCount: 4,
      grossSales: 275_000,
      discounts: 17_500,
      netSales: 257_500,
      cashSales: 100_000,
      cardSales: 50_000,
      upiSales: 62_500,
      returnCount: 1,
      refunds: 45_000,
      // The return went to the exchange bill, so no cash left the drawer.
      cashRefunds: 0,
      exchangeCredit: 45_000,
      cashInDrawer: 100_000,
    });
    await agent.post("/api/admin/pos/day/open").send({ locationId: shopId, openingFloat: 100_000 }).expect(201);
    // Expected cash = float 1,000 + cash sales 1,000 - cash refunds 0 = 2,000. Counted: 3x500 + 4x100 + 5x20 + 0.50 coins.
    const denominations = { "500": 3, "200": 0, "100": 4, "50": 0, "20": 5, "10": 0, coins: 50 };
    const closed = await agent.post("/api/admin/pos/day/tally").send({ locationId: shopId, denominations, note: "pos test" }).expect(201);
    expect(closed.body.closed).toMatchObject({
      netSales: 257_500,
      lastSavedByName: "POS Cashier",
      saveCount: 1,
      openingFloat: 100_000,
      expectedCash: 200_000,
      countedCash: 200_050,
      variance: 50,
      denominations,
    });
    await agent.post("/api/admin/pos/day/open").send({ locationId: shopId, openingFloat: 100_000 }).expect(201);
    const again = await agent.post("/api/admin/pos/day/tally").send({ locationId: shopId }).expect(201);
    expect(again.body.closed).toMatchObject({ saveCount: 2, countedCash: null, variance: null, denominations: null, finalizedAt: null });
  });
});

describe("pos v2", () => {
  let owner: Agent;
  let ownerId = 0;
  const approval = { username: ownerName, password: ownerPassword };
  const receiptLine = async (orderNo: string, sku: string) =>
    (await agent.get(`/api/admin/pos/sales/${orderNo}/receipt`).expect(200)).body.items.find((i: { sku: string }) => i.sku === sku);

  beforeAll(async () => {
    ownerId = (
      await prisma.user.create({
        data: { username: ownerName, name: "POS Owner", role: "OWNER", passwordHash: await argon2.hash(ownerPassword) },
      })
    ).id;
    owner = request.agent(app);
    await owner.post("/api/admin/auth/login").send({ username: ownerName, password: ownerPassword }).expect(200);
    await prisma.inventoryLevel.updateMany({ where: { locationId: shopId }, data: { quantity: 20 } });
  });

  it("shows settings to staff but lets only owners change them", async () => {
    const got = await agent.get("/api/admin/pos/settings").expect(200);
    expect(got.body.settings).toEqual(DEFAULT_POS_SETTINGS);
    expect(got.body.nextBillNo).toBeNull();
    const forShop = await agent.get("/api/admin/pos/settings").query({ locationId: shopId }).expect(200);
    const last = await prisma.numberSequence.findUniqueOrThrow({ where: { key: `pos-bill:${shopId}` } });
    expect(forShop.body.nextBillNo).toBe(`T${SHOP_CODE}-${String(last.value + 1).padStart(5, "0")}`);
    expect((await agent.put("/api/admin/pos/settings").send(DEFAULT_POS_SETTINGS)).status).toBe(403);
    const saved = await owner.put("/api/admin/pos/settings").send({ ...DEFAULT_POS_SETTINGS, maxLineDiscountPct: 15 }).expect(200);
    expect(saved.body.settings.maxLineDiscountPct).toBe(15);
    await owner.put("/api/admin/pos/settings").send(DEFAULT_POS_SETTINGS).expect(200);
  });

  it("lets only owners set quick items, in order, and shows them with shop stock", async () => {
    const body = { locationId: shopId, variantIds: [v.b, v.a] };
    expect((await agent.put("/api/admin/pos/favourites").send(body)).status).toBe(403);
    await owner.put("/api/admin/pos/favourites").send(body).expect(200);
    const list = await agent.get("/api/admin/pos/favourites").query({ locationId: shopId }).expect(200);
    expect(list.body.items.map((i: { variantId: number; quantity: number }) => [i.variantId, i.quantity])).toEqual([
      [v.b, 20],
      [v.a, 20],
    ]);
  });

  it("rounds the total to the nearest rupee and records the round-off", async () => {
    const lines = [{ variantId: v.b, qty: 1, unitPrice: 29_950 }];
    expect((await sale({ lines, payments: [{ method: "CARD", amount: 29_950 }] })).status).toBe(400);
    const res = await sale({ lines, payments: [{ method: "CARD", amount: 30_000 }] }).expect(201);
    expect(res.body).toMatchObject({ total: 30_000, roundOff: 50 });
    const posSale = await prisma.posSale.findFirstOrThrow({ where: { order: { orderNo: res.body.orderNo } } });
    expect(posSale.roundOff).toBe(50);
    const down = await sale({ lines: [{ variantId: v.b, qty: 1, unitPrice: 29_949 }], payments: [{ method: "CASH", amount: 29_900 }] });
    expect(down.status).toBe(201);
    expect(down.body.roundOff).toBe(-49);
  });

  it("enforces the staff discount cap server-side and records the approver", async () => {
    // Line prices have no staff cap: any price from the selling price up to MRP needs no approval.
    const atFloor = await sale({ lines: [{ variantId: v.a, qty: 1, unitPrice: 50_000 }], payments: [{ method: "CASH", amount: 50_000 }] });
    expect(atFloor.status).toBe(201);
    const overBillBody = {
      lines: [{ variantId: v.a, qty: 1, unitPrice: 50_000 }],
      discount: { type: "PERCENT" as const, value: 15 },
      payments: [{ method: "CASH" as const, amount: 42_500 }],
    };
    const overBill = await sale(overBillBody);
    expect(overBill.body.needsApproval).toBe(true);
    expect(overBill.status).toBe(403);
    expect(await levelOf(v.a, shopId)).toBe(19);

    const wrong = await sale({ ...overBillBody, approval: { username: ownerName, password: "not-the-password" } });
    expect(wrong.status).toBe(403);
    expect(wrong.body.approvalFailed).toBe(true);
    const selfApproved = await sale({ ...overBillBody, approval: { username, password } });
    expect(selfApproved.status).toBe(403);
    expect(await levelOf(v.a, shopId)).toBe(19);

    const ok = await sale({ ...overBillBody, approval }).expect(201);
    expect(ok.body.approverName).toBe("POS Owner");
    const posSale = await prisma.posSale.findFirstOrThrow({ where: { order: { orderNo: ok.body.orderNo } } });
    expect(posSale).toMatchObject({ approverId: ownerId, approverName: "POS Owner" });
    const log = await prisma.auditLog.findFirst({ where: { action: "pos.discount_approved", targetId: ok.body.orderNo } });
    expect(log).toMatchObject({ actorId: ownerId, fields: ["billDiscount"] });

    // Owners are not capped.
    const ownerSale = await owner
      .post("/api/admin/pos/sales")
      .send({ locationId: shopId, ...overBillBody })
      .expect(201);
    const ownerPos = await prisma.posSale.findFirstOrThrow({ where: { order: { orderNo: ownerSale.body.orderNo } } });
    expect(ownerPos.approverId).toBeNull();
  });

  it("starts a line at MRP and only lets the price move between the selling price and MRP", async () => {
    const atMrp = await sale({ lines: [{ variantId: v.a, qty: 2 }], payments: [{ method: "CASH", amount: 120_000 }] }).expect(201);
    expect(await receiptLine(atMrp.body.orderNo, "pos-test-a")).toMatchObject({ price: 60_000, mrp: 60_000, lineDiscount: 0 });
    const lowered = await sale({ lines: [{ variantId: v.a, qty: 2, unitPrice: 55_000 }], payments: [{ method: "CASH", amount: 110_000 }] }).expect(201);
    // lineDiscount is the saving off MRP per unit.
    expect(await receiptLine(lowered.body.orderNo, "pos-test-a")).toMatchObject({ price: 55_000, mrp: 60_000, lineDiscount: 5_000 });
    const before = await levelOf(v.a, shopId);
    const below = await sale({ lines: [{ variantId: v.a, qty: 1, unitPrice: 49_999 }], payments: [{ method: "CASH", amount: 49_999 }] });
    expect(below.status).toBe(400);
    expect(below.body.error).toMatch(/between/);
    const above = await sale({ lines: [{ variantId: v.a, qty: 1, unitPrice: 60_001 }], payments: [{ method: "CASH", amount: 60_001 }] });
    expect(above.status).toBe(400);
    // Owners cannot go below the selling price either.
    const ownerBelow = await owner
      .post("/api/admin/pos/sales")
      .send({ locationId: shopId, lines: [{ variantId: v.a, qty: 1, unitPrice: 40_000 }], payments: [{ method: "CASH", amount: 40_000 }] });
    expect(ownerBelow.status).toBe(400);
    expect(await levelOf(v.a, shopId)).toBe(before);
  });

  it("takes back only unused items: an unticked confirmation is refused", async () => {
    const sold = await sale({ lines: [{ variantId: v.b, qty: 2 }], payments: [{ method: "CASH", amount: 60_000 }] }).expect(201);
    const line = await receiptLine(sold.body.orderNo, "pos-test-b");
    const before = await levelOf(v.b, shopId);
    const url = `/api/admin/pos/sales/${sold.body.orderNo}/exchange`;
    const newBill = { locationId: shopId, lines: [{ variantId: v.b, qty: 2 }], payments: [] };
    const unticked = await agent.post(url).send({ lines: [{ orderItemId: line.id, qty: 1 }], sale: newBill });
    expect(unticked.status).toBe(400);
    expect(await levelOf(v.b, shopId)).toBe(before);
    const res = await agent
      .post(url)
      .send({ lines: [{ orderItemId: line.id, qty: 2 }], unusedConfirmed: true, sale: newBill })
      .expect(201);
    expect(res.body).toMatchObject({ netPayable: 0, netRefund: 0 });
    expect(await levelOf(v.b, shopId)).toBe(before);
    const items = await prisma.posReturnItem.findMany({ where: { return: { number: res.body.returnNumber } } });
    expect(items.map((i) => [i.condition, i.qty])).toEqual([["RESTOCK", 2]]);
  });

  it("exchanges in one step with the net amount payable or refunded", async () => {
    const sold = await sale({ lines: [{ variantId: v.b, qty: 1 }], payments: [{ method: "CARD", amount: 30_000 }] }).expect(201);
    const lineB = await receiptLine(sold.body.orderNo, "pos-test-b");
    const [a0, b0] = [await levelOf(v.a, shopId), await levelOf(v.b, shopId)];
    const up = await agent
      .post(`/api/admin/pos/sales/${sold.body.orderNo}/exchange`)
      .send({
        lines: [{ orderItemId: lineB.id, qty: 1 }],
        unusedConfirmed: true,
        sale: { locationId: shopId, lines: [{ variantId: v.a, qty: 1, unitPrice: 50_000 }], payments: [{ method: "CASH", amount: 20_000 }] },
      })
      .expect(201);
    expect(up.body).toMatchObject({ returnedValue: 30_000, total: 50_000, netPayable: 20_000, netRefund: 0 });
    expect(up.body.receipt).toMatchObject({ exchangeCredit: 30_000, exchangedFrom: up.body.returnNumber });
    expect([await levelOf(v.a, shopId), await levelOf(v.b, shopId)]).toEqual([a0 - 1, b0 + 1]);
    expect(await prisma.posReturn.findUniqueOrThrow({ where: { number: up.body.returnNumber } })).toMatchObject({ exchangeAmount: 30_000 });

    const lineA = await receiptLine(up.body.orderNo, "pos-test-a");
    const down = await agent
      .post(`/api/admin/pos/sales/${up.body.orderNo}/exchange`)
      .send({
        lines: [{ orderItemId: lineA.id, qty: 1 }],
        damaged: true,
        reason: "Button missing when bought",
        sale: { locationId: shopId, lines: [{ variantId: v.b, qty: 1 }], payments: [] },
      })
      .expect(201);
    expect(down.body).toMatchObject({ returnedValue: 50_000, total: 30_000, netPayable: 0, netRefund: 20_000 });

    const day = await agent.get("/api/admin/pos/day").query({ locationId: shopId }).expect(200);
    expect(day.body.report.exchangeCredit).toBeGreaterThanOrEqual(60_000);
  });

  describe("3-day return rule", () => {
    const DAY = 86_400_000;
    const istYmd = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
    /** A one-line bill dated `days` IST days before now. */
    const billFrom = async (days: number) => {
      const sold = await sale({ lines: [{ variantId: v.b, qty: 1 }], payments: [{ method: "CASH", amount: 30_000 }] }).expect(201);
      await prisma.order.update({ where: { orderNo: sold.body.orderNo }, data: { createdAt: new Date(Date.now() - days * DAY) } });
      return { orderNo: sold.body.orderNo as string, line: await receiptLine(sold.body.orderNo, "pos-test-b") };
    };
    const ret = (orderItemId: number, extra: Record<string, unknown> = {}) => ({
      lines: [{ orderItemId, qty: 1 }],
      damaged: true,
      reason: "Torn when bought",
      ...extra,
    });

    it("lets STAFF return a bill up to sale day + 3 and shows the last day on the receipt", async () => {
      const bill = await billFrom(3);
      const receipt = await agent.get(`/api/admin/pos/sales/${bill.orderNo}/receipt`).expect(200);
      expect(receipt.body.returnBy).toBe(istYmd(new Date()));
      await agent.post(`/api/admin/pos/sales/${bill.orderNo}/returns`).send(ret(bill.line.id)).expect(201);
    });

    it("refuses STAFF a return or exchange on day 4, even with an owner approval in the body", async () => {
      const bill = await billFrom(4);
      const before = await levelOf(v.b, shopId);
      const late = await agent.post(`/api/admin/pos/sales/${bill.orderNo}/returns`).send(ret(bill.line.id, { approval }));
      expect(late.status).toBe(403);
      expect(late.body.error).toMatch(/within 3 days/);
      const swap = await agent.post(`/api/admin/pos/sales/${bill.orderNo}/exchange`).send(
        ret(bill.line.id, { sale: { locationId: shopId, lines: [{ variantId: v.b, qty: 1 }], payments: [] } }),
      );
      expect(swap.status).toBe(403);
      expect(await levelOf(v.b, shopId)).toBe(before);
    });

    it("has no limit for the OWNER", async () => {
      const bill = await billFrom(6);
      await owner.post(`/api/admin/pos/sales/${bill.orderNo}/returns`).send(ret(bill.line.id)).expect(201);
    });
  });
});

// Runs last: it takes a shop level below zero.
describe("pos sale below zero stock", () => {
  it("bills a size with no shop stock, taking the level to -1, while other paths still refuse", async () => {
    await prisma.inventoryLevel.update({ where: { variantId_locationId: { variantId: v.a, locationId: shopId } }, data: { quantity: 0 } });
    await prisma.inventoryLevel.update({ where: { variantId_locationId: { variantId: v.a, locationId: webId } }, data: { quantity: 0 } });

    await sale({ lines: [{ variantId: v.a, qty: 1, unitPrice: 50_000 }], payments: [{ method: "CASH", amount: 50_000 }] }).expect(201);
    expect(await levelOf(v.a, shopId)).toBe(-1);
    // The website pool counts a negative level as 0, never below.
    expect(await stockOf(v.a)).toBe(0);

    const transfer = prisma.$transaction((tx) => applyStockChange(tx, { variantId: v.a, locationId: shopId, delta: -1, reason: "TRANSFER_OUT" }));
    await expect(transfer).rejects.toMatchObject({ status: 409 });
    const adjust = prisma.$transaction((tx) => applyStockChange(tx, { variantId: v.a, locationId: shopId, delta: -1, reason: "ADJUST", allowNegative: true }));
    await expect(adjust).rejects.toMatchObject({ status: 409 });
    const online = await prisma.$transaction((tx) => takeOnlineStock(tx, { variantId: v.a, qty: 1, orderId: 0 }));
    expect(online).toBeNull();
    expect(await levelOf(v.a, shopId)).toBe(-1);
  });
});
