import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { cleanupTestCustomers, loginCustomer, testPhone } from "../test/helpers.js";
import { loginIpLimiter } from "./admin/routes.js";
import { otpIpLimiter, otpPhoneLimiter, verifyIpLimiter } from "./auth/routes.js";
import { checkoutLimiter } from "./orders/routes.js";
import { cashfreeApi } from "./payments/cashfree.js";
import { notifyOrderPicks } from "./stock-requests/notify.js";

/**
 * A whole working day, each person in their own login doing their own side, in the order it happens:
 * shop staff open up, the store manager adds and stocks a product, the owner publishes it, the shop restocks,
 * sells and closes, and a customer buys online. Ends with the stock adding up everywhere.
 */
const app = createApp();
const P = "bday-";
const PHONE_GROUP = 5;
const CUSTOMER_N = 50;
const password = "correct-horse-battery-staple";
const users = { owner: `${P}owner@boonbaby.test`, store: `${P}store@boonbaby.test`, staff: `${P}staff@boonbaby.test` };
const as = {} as Record<keyof typeof users, ReturnType<typeof request.agent>>;
const ids = {} as Record<keyof typeof users, number>;
const supplierName = `${P}Kids Wear Dealer`;
let mainId = 0;
let shopId = 0;
let categoryId = 0;
let webCategoryId = 0;
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

async function cleanup() {
  await cleanupTestCustomers(PHONE_GROUP);
  const shop = await prisma.location.findUnique({ where: { code: "BDAY-A" }, select: { id: true } });
  const userIds = (await prisma.user.findMany({ where: { username: { in: Object.values(users) } }, select: { id: true } })).map((u) => u.id);
  if (shop) {
    const sales = await prisma.posSale.findMany({ where: { locationId: shop.id }, select: { orderId: true } });
    await prisma.order.deleteMany({ where: { id: { in: sales.map((s) => s.orderId) } } });
    await prisma.posCashEntry.deleteMany({ where: { locationId: shop.id } });
    await prisma.posDayClose.deleteMany({ where: { locationId: shop.id } });
    await prisma.posDayOpen.deleteMany({ where: { locationId: shop.id } });
    await prisma.attendance.deleteMany({ where: { locationId: shop.id } });
    await prisma.securityAlert.deleteMany({ where: { locationId: shop.id } });
    await prisma.stockRequest.deleteMany({ where: { OR: [{ fromLocationId: shop.id }, { toLocationId: shop.id }] } });
    await prisma.stockTransfer.deleteMany({ where: { OR: [{ fromLocationId: shop.id }, { toLocationId: shop.id }] } });
  }
  await prisma.securityAlert.deleteMany({ where: { summary: { contains: P } } });
  await prisma.purchaseBill.deleteMany({ where: { uploadedById: { in: userIds } } });
  await prisma.supplier.deleteMany({ where: { name: supplierName } });
  await prisma.stockMovement.deleteMany({ where: { variant: { product: { slug: { startsWith: P } } } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: P } } });
  if (shop) {
    await prisma.inventoryLevel.deleteMany({ where: { locationId: shop.id } });
    await prisma.staffLocation.deleteMany({ where: { locationId: shop.id } });
    await prisma.location.delete({ where: { id: shop.id } });
  }
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await prisma.activityLog.deleteMany({ where: { actorType: "STAFF", actorId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

const levelAt = async (variantId: number, locationId: number) =>
  (await prisma.inventoryLevel.findUnique({ where: { variantId_locationId: { variantId, locationId } } }))?.quantity ?? 0;
const websiteQty = async (variantId: number) => (await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock;

beforeAll(async () => {
  for (const l of [otpIpLimiter, otpPhoneLimiter, verifyIpLimiter, loginIpLimiter]) l.reset();
  await cleanup();
  categoryId = (await prisma.category.findFirstOrThrow({ where: { parentId: null }, select: { id: true } })).id;
  webCategoryId = (await prisma.webCategory.findFirstOrThrow({ where: { parentId: null }, select: { id: true } })).id;
  mainId = (await prisma.location.findUniqueOrThrow({ where: { code: "MAIN" } })).id;
  shopId = (await prisma.location.create({ data: { name: "bday Kochi Shop", code: "BDAY-A", billPrefix: "TBDAY-A", type: "STORE" } })).id;
  const roles = { owner: "OWNER", store: "STORE_STAFF", staff: "STAFF" } as const;
  const passwordHash = await argon2.hash(password);
  for (const key of Object.keys(users) as (keyof typeof users)[]) {
    ids[key] = (await prisma.user.create({ data: { username: users[key], name: `bday ${key}`, role: roles[key], passwordHash } })).id;
  }
  await prisma.staffLocation.create({ data: { userId: ids.staff, locationId: shopId } });
  for (const key of Object.keys(users) as (keyof typeof users)[]) {
    as[key] = request.agent(app);
    await as[key].post("/api/admin/auth/login").send({ username: users[key], password }).expect(200);
  }
  vi.spyOn(cashfreeApi, "createOrder").mockImplementation(async (input) => ({
    order_id: input.orderId,
    order_status: "ACTIVE",
    order_amount: input.amountPaise / 100,
    payment_session_id: `session_${input.orderId}`,
  }));
  process.env.CASHFREE_APP_ID ??= "test-app-id";
  process.env.CASHFREE_SECRET_KEY ??= "test-secret";
  process.env.CASHFREE_ENV ??= "sandbox";
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("a business day, role by role", () => {
  let productId = 0;
  let slug = "";
  const size = { a: 0, b: 0 };
  let barcodeA = "";
  let orderNo = "";

  it("STAFF opens the shop: checks in and opens the till with a float", async () => {
    await as.staff.post("/api/admin/attendance/me/check-in").send({ locationId: shopId, note: "On time" }).expect(201);
    await as.staff.post("/api/admin/pos/day/open").send({ locationId: shopId, openingFloat: 50_000 }).expect(201);
  });

  it("STORE MANAGER adds a product with two sizes; each gets a barcode and it starts unlisted", async () => {
    const res = await as.store
      .post("/api/admin/store-products")
      .send({
        name: `${P}Muslin Swaddle`,
        categoryId,
        variants: [
          { sku: "BDAY-SW-S", label: "Small", mrp: 59_900, price: 50_000 },
          { sku: "BDAY-SW-L", label: "Large", mrp: 69_900, price: 60_000 },
        ],
      })
      .expect(201);
    productId = res.body.product.id;
    slug = res.body.product.slug;
    const variants = await prisma.productVariant.findMany({ where: { productId }, orderBy: { sku: "asc" } });
    size.b = variants.find((v) => v.sku === "BDAY-SW-L")!.id;
    size.a = variants.find((v) => v.sku === "BDAY-SW-S")!.id;
    barcodeA = variants.find((v) => v.id === size.a)!.barcode ?? "";
    expect(variants.every((v) => /^20\d{11}$/.test(v.barcode ?? ""))).toBe(true);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).websiteStatus).toBe("NOT_LISTED");
  });

  it("OWNER files the dealer's bill and adds its stock from Products; STAFF cannot open purchase bills", async () => {
    expect((await as.staff.get("/api/admin/purchase-bills")).status).toBe(403);
    expect((await as.store.post("/api/admin/purchase-bills/manual")).status).toBe(403);
    const bill = (await as.owner.post("/api/admin/purchase-bills/manual").expect(201)).body.bill;
    await as.owner
      .put(`/api/admin/purchase-bills/${bill.id}`)
      .send({
        newSupplier: { name: supplierName, phone: "9847000001" },
        billNumber: "BDAY-INV-7",
        billDate: today,
        total: 1_350_000,
      })
      .expect(200);
    await as.owner
      .post("/api/admin/store-products/receive")
      .send({
        locationId: mainId,
        billId: bill.id,
        productId,
        sizes: [
          { variantId: size.a, qty: 30, unitCost: 25_000 },
          { variantId: size.b, qty: 20, unitCost: 30_000 },
        ],
      })
      .expect(201);
    expect([await levelAt(size.a, mainId), await levelAt(size.b, mainId)]).toEqual([30, 20]);
  });

  it("STORE MANAGER sees the stock added, gets label data with barcodes, and sends the product to the website", async () => {
    const summary = (await as.store.get(`/api/admin/store-products/${productId}/stock-summary`).expect(200)).body;
    expect(summary.totalAdded).toBe(50);
    // Purchase bills are owner/developer only: the store manager sees "purchase bill" without its id or number.
    const fromBill = summary.recent.filter((m: { source: { kind: string } }) => m.source.kind === "PURCHASE_BILL");
    expect(fromBill.length).toBe(2);
    expect(fromBill.every((m: { source: { billId: unknown; billNo: unknown } }) => m.source.billId === null && m.source.billNo === null)).toBe(true);
    const ownerView = (await as.owner.get(`/api/admin/store-products/${productId}/stock-summary`).expect(200)).body;
    expect(ownerView.recent.find((m: { source: { kind: string } }) => m.source.kind === "PURCHASE_BILL").source.billNo).toBe("BDAY-INV-7");
    const labels = (await as.store.get("/api/admin/labels/items").query({ variantIds: `${size.a},${size.b}`, locationId: mainId }).expect(200)).body;
    expect(labels.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ variantId: size.a, mrp: 59_900, barcode: barcodeA, stock: 30 }),
        expect.objectContaining({ variantId: size.b, mrp: 69_900, stock: 20 }),
      ]),
    );
    expect((await as.store.put("/api/admin/labels/layout").send({})).status).toBe(403);
    await as.store.post("/api/admin/store-products/send-to-website").send({ productIds: [productId], note: "New swaddles" }).expect(201);
  });

  it("OWNER accepts it from the store and publishes; STAFF cannot", async () => {
    const inbox = (await as.owner.get("/api/admin/products/from-store").expect(200)).body.submissions;
    const sub = inbox.find((s: { product: { id: number } }) => s.product.id === productId);
    expect(sub.note).toBe("New swaddles");
    expect((await as.staff.post(`/api/admin/products/from-store/${sub.id}/accept`).send({ publish: true, websiteCategoryId: webCategoryId })).status).toBe(403);
    await as.owner.post(`/api/admin/products/from-store/${sub.id}/accept`).send({ publish: true, websiteCategoryId: webCategoryId }).expect(200);
    const page = await request(app).get(`/api/products/${slug}`).expect(200);
    expect(JSON.stringify(page.body)).toContain('"inStock":true');
    expect([await websiteQty(size.a), await websiteQty(size.b)]).toEqual([28, 18]);
  });

  it("STAFF requests stock; STORE MANAGER is notified and sends part; STAFF confirms receipt", async () => {
    const req = await as.staff
      .post("/api/admin/pos/stock/requests")
      .send({ locationId: shopId, note: "Weekend rush", lines: [{ variantId: size.a, qty: 10 }, { variantId: size.b, qty: 5 }] })
      .expect(201);
    // The notice is written in the background after the request is saved, so wait for it briefly.
    await vi.waitFor(async () => {
      const storeNotes = (await as.store.get("/api/admin/stock-requests/notifications").expect(200)).body;
      expect(storeNotes.items.some((n: { summary: string }) => n.summary.includes(req.body.number))).toBe(true);
    });

    const detail = (await as.store.get(`/api/admin/stock-requests/${req.body.id}`).expect(200)).body;
    const lineOf = (variantId: number) => detail.lines.find((l: { variantId?: number; variant?: { id: number } }) => (l.variantId ?? l.variant?.id) === variantId).id;
    const approved = await as.store
      .post(`/api/admin/stock-requests/${req.body.id}/approve`)
      .send({ lines: [{ lineId: lineOf(size.a), qty: 8 }, { lineId: lineOf(size.b), qty: 5 }] })
      .expect(200);
    expect(approved.body.status).toBe("PARTIAL");

    const incoming = (await as.staff.get(`/api/admin/pos/stock/incoming?locationId=${shopId}`).expect(200)).body;
    const transfer = incoming.open.find((t: { id: number }) => t.id === approved.body.transfer.id);
    const lines = transfer.items.map((i: { id: number; qty: number }) => ({ itemId: i.id, receivedQty: i.qty }));
    await as.staff.post(`/api/admin/pos/stock/transfers/${transfer.id}/receive`).send({ locationId: shopId, lines }).expect(200);
    expect([await levelAt(size.a, mainId), await levelAt(size.a, shopId), await levelAt(size.b, mainId), await levelAt(size.b, shopId)]).toEqual([22, 8, 15, 5]);
    // Moving stock between our own places never changes what the website can sell.
    expect([await websiteQty(size.a), await websiteQty(size.b)]).toEqual([28, 18]);
  });

  it("STAFF scans the barcode and bills a customer; a 10% discount needs the OWNER's approval", async () => {
    const found = (await as.staff.get("/api/admin/pos/products").query({ locationId: shopId, q: barcodeA }).expect(200)).body;
    expect(JSON.stringify(found)).toContain(`"variantId":${size.a}`);
    const bill = {
      locationId: shopId,
      lines: [{ variantId: size.a, qty: 1, unitPrice: 50_000 }],
      discount: { type: "PERCENT", value: 10 },
      payments: [{ method: "CASH", amount: 45_000 }],
      customer: { phone: testPhone(PHONE_GROUP, CUSTOMER_N).slice(3), name: "bday Parent" },
    };
    const blocked = await as.staff.post("/api/admin/pos/sales").send(bill);
    expect(blocked.status).toBe(403);
    expect(blocked.body.needsApproval).toBe(true);
    const sold = await as.staff.post("/api/admin/pos/sales").send({ ...bill, approval: { username: users.owner, password } }).expect(201);
    expect(await levelAt(size.a, shopId)).toBe(7);
    expect(await websiteQty(size.a)).toBe(27);

    const card = (await as.staff.get("/api/admin/pos/customers").query({ phone: bill.customer.phone }).expect(200)).body.customer;
    expect(card).toMatchObject({ phone: testPhone(PHONE_GROUP, CUSTOMER_N), shopVisits: 1, totalSpend: 45_000 });

    // The owner is told about the sale; security alerts never reach the owner.
    await vi.waitFor(async () => {
      const list = (await as.owner.get("/api/admin/notifications").expect(200)).body;
      expect(list.items.some((n: { summary: string }) => n.summary.includes(sold.body.orderNo))).toBe(true);
      expect(list.items.every((n: { category: string }) => n.category !== "SECURITY")).toBe(true);
    });
  });

  it("CUSTOMER finds the product online, buys more than MAIN holds, and the shop is asked to pick the rest", async () => {
    const list = (await request(app).get("/api/products").query({ q: "bday Muslin" }).expect(200)).body;
    expect(JSON.stringify(list)).toContain(slug);
    checkoutLimiter.reset();
    const customer = await loginCustomer(app, testPhone(PHONE_GROUP, CUSTOMER_N));
    const address = await customer
      .post("/api/addresses")
      .send({ name: "bday Parent", phone: "9876543210", line1: "1 MG Road", city: "Kochi", state: "Kerala", pincode: "682001" })
      .expect(201);
    await customer.put(`/api/cart/items/${size.b}`).send({ qty: 17 }).expect(200);
    const res = await customer.post("/api/checkout").send({ addressId: address.body.address.id }).expect(201);
    orderNo = res.body.orderNo;
    expect([await levelAt(size.b, mainId), await levelAt(size.b, shopId)]).toEqual([0, 3]);

    // Payment confirmation is Cashfree's; mark it paid the way the webhook does, then send pick notices.
    await prisma.order.update({ where: { orderNo }, data: { status: "PAID", paidAt: new Date() } });
    expect(await notifyOrderPicks(orderNo)).toBe(1);
    const picks = (await as.staff.get(`/api/admin/pos/stock/picks?locationId=${shopId}`).expect(200)).body;
    const mine = picks.items.find((o: { orderNo: string }) => o.orderNo === orderNo);
    expect(mine.lines).toEqual([expect.objectContaining({ qty: 2, pickedAt: null })]);
    const itemId = mine.lines[0].orderItemId;
    await as.staff.post(`/api/admin/pos/stock/picks/${itemId}/picked`).send({ locationId: shopId }).expect(200);
    await as.staff.post(`/api/admin/pos/stock/picks/${itemId}/handed-over`).send({ locationId: shopId }).expect(200);
  });

  it("STORE MANAGER asks the shop to return one piece; STAFF sends it back", async () => {
    const ask = await as.store
      .post("/api/admin/stock-requests/returns")
      .send({ fromLocationId: shopId, toLocationId: mainId, note: "Move to warehouse", lines: [{ variantId: size.a, qty: 1 }] })
      .expect(201);
    const returns = (await as.staff.get(`/api/admin/pos/stock/returns?locationId=${shopId}`).expect(200)).body;
    const req = returns.open.find((r: { id: number }) => r.id === ask.body.id);
    await as.staff
      .post(`/api/admin/pos/stock/returns/${req.id}/send`)
      .send({ locationId: shopId, lines: [{ lineId: req.lines[0].id, qty: 1 }] })
      .expect(200);
    expect(await levelAt(size.a, shopId)).toBe(6);
  });

  it("STAFF records a tea expense, saves the tally and checks out", async () => {
    await as.staff.post("/api/admin/pos/cash").send({ locationId: shopId, type: "EXPENSE", category: "TEA_SNACKS", amount: 2_000 }).expect(201);
    const day = (await as.staff.get("/api/admin/pos/day").query({ locationId: shopId }).expect(200)).body;
    expect(day.report.expectedCash).toBe(50_000 + 45_000 - 2_000);
    const denominations = { "500": 1, "200": 2, "100": 0, "50": 1, "20": 0, "10": 0, coins: 0 };
    await as.staff.post("/api/admin/pos/day/tally").send({ locationId: shopId, denominations }).expect(201);
    await as.staff.post("/api/admin/attendance/me/check-out").send({}).expect(200);
  });

  it("OWNER approves the attendance and sees the shop's sales in the reports", async () => {
    const pending = (await as.owner.get("/api/admin/attendance/pending").query({ locationId: shopId }).expect(200)).body;
    const record = pending.items.find((i: { userId?: number; user?: { id: number } }) => (i.userId ?? i.user?.id) === ids.staff);
    await as.owner.post("/api/admin/attendance/review").send({ ids: [record.id], status: "APPROVED", reviewNote: "ok" }).expect(200);
    expect((await as.staff.post("/api/admin/attendance/review").send({ ids: [record.id], status: "APPROVED" })).status).toBe(403);
    const sales = (await as.owner.get("/api/admin/ops/reports/sales").query({ from: today, to: today }).expect(200)).body;
    expect(JSON.stringify(sales.byLocation)).toContain("bday Kochi Shop");
  });

  it("at the end of the day the stock adds up everywhere", async () => {
    // Small: 30 in − 8 to shop − 1 sold − 1 returned (in transit to MAIN) ⇒ MAIN 22, shop 6. Large: 20 in − 5 to shop − 17 online.
    expect([await levelAt(size.a, mainId), await levelAt(size.a, shopId)]).toEqual([22, 6]);
    expect([await levelAt(size.b, mainId), await levelAt(size.b, shopId)]).toEqual([0, 3]);
    expect([await websiteQty(size.a), await websiteQty(size.b)]).toEqual([26, 1]);
  });
});
