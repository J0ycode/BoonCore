import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";

// Integration tests against the dev database. Rows are prefixed p7pr- / P7PR- and are removed again.
const app = createApp();
const API = "/api/admin/purchase-returns";
const password = "p7pr-correct-horse-battery";
const roles = { owner: "OWNER", developer: "DEVELOPER", storeStaff: "STORE_STAFF", staff: "STAFF" } as const;
type Agent = ReturnType<typeof request.agent>;
const agents = {} as Record<keyof typeof roles, Agent>;
const uid = {} as Record<keyof typeof roles, number>;
let mainId = 0;
let variantId = 0;
let supplierId = 0;
let billId = 0;
const line = { stocked: 0, notStocked: 0 };

const levelOf = async () =>
  (await prisma.inventoryLevel.findUnique({ where: { variantId_locationId: { variantId, locationId: mainId } } }))?.quantity ?? 0;

async function cleanup() {
  const where = { variant: { product: { slug: { startsWith: "p7pr" } } } };
  await prisma.stockMovement.deleteMany({ where });
  await prisma.purchaseReturnItem.deleteMany({ where });
  await prisma.purchaseReturn.deleteMany({ where: { createdBy: { username: { startsWith: "p7pr-" } } } });
  await prisma.purchaseBill.deleteMany({ where: { uploadedBy: { username: { startsWith: "p7pr-" } } } });
  await prisma.supplier.deleteMany({ where: { name: { startsWith: "p7pr" } } });
  await prisma.inventoryLevel.deleteMany({ where });
  await prisma.product.deleteMany({ where: { slug: { startsWith: "p7pr" } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "p7pr-" } } });
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  const passwordHash = await argon2.hash(password);
  for (const key of Object.keys(roles) as (keyof typeof roles)[]) {
    uid[key] = (await prisma.user.create({ data: { username: `p7pr-${key.toLowerCase()}`, name: `p7pr ${key}`, role: roles[key], passwordHash } })).id;
    agents[key] = request.agent(app);
    await agents[key].post("/api/admin/auth/login").send({ username: `p7pr-${key.toLowerCase()}`, password }).expect(200);
  }
  mainId = (await prisma.location.findUniqueOrThrow({ where: { code: "MAIN" } })).id;
  supplierId = (await prisma.supplier.create({ data: { name: "p7pr Lotus" } })).id;
  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "p7pr Romper",
      slug: "p7pr-product",
      description: "test",
      price: 50_000,
      mrp: 60_000,
      categoryId: category.id,
      variants: { create: [{ sku: "p7pr-romper", label: "0-3M", price: 50_000, mrp: 60_000, sortOrder: 0 }] },
    },
    include: { variants: true },
  });
  variantId = product.variants[0].id;
  await prisma.inventoryLevel.create({ data: { variantId, locationId: mainId, quantity: 10 } });
  const bill = await prisma.purchaseBill.create({
    data: {
      uploadedById: uid.owner,
      files: [],
      extractStatus: "DONE",
      supplierId,
      billNumber: "P7PR-1",
      total: 200_000,
      locationId: mainId,
      items: {
        create: [
          { line: 1, description: "Romper", qty: 10, unitCost: 20_000, discountPct: 10, taxPct: 5, variantId, received: true, locationId: mainId },
          { line: 2, description: "Not stocked", qty: 3, unitCost: 10_000 },
        ],
      },
    },
    include: { items: { orderBy: { line: "asc" } } },
  });
  billId = bill.id;
  [line.stocked, line.notStocked] = bill.items.map((i) => i.id);
});

afterAll(cleanup);

const body = (items: { billItemId: number; qty: number }[]) => ({ billId, returnDate: "2026-12-01", reason: "DAMAGED", note: "torn", items });

describe("purchase returns", () => {
  it("refuses STORE_STAFF and STAFF, and anyone signed out", async () => {
    for (const a of [agents.storeStaff, agents.staff, request(app)]) {
      const expected = a === agents.storeStaff || a === agents.staff ? 403 : 401;
      expect((await a.get(API)).status).toBe(expected);
      expect((await a.post(API).send(body([{ billItemId: line.stocked, qty: 1 }]))).status).toBe(expected);
    }
    expect(await levelOf()).toBe(10);
  });

  it("returns stock, records the movement and lowers what is owed", async () => {
    const res = await agents.owner.post(API).send(body([{ billItemId: line.stocked, qty: 4 }])).expect(201);
    // 4 x 18,000 = 72,000 + 5% tax 3,600.
    expect(res.body.return).toMatchObject({ number: expect.stringMatching(/^DN-\d{5}$/), subtotal: 72_000, tax: 3_600, total: 75_600 });
    expect(await levelOf()).toBe(6);
    const moves = await prisma.stockMovement.findMany({ where: { refType: "PURCHASE_RETURN", refId: res.body.return.id } });
    expect(moves).toMatchObject([{ variantId, locationId: mainId, delta: -4, reason: "PURCHASE_RETURN", userId: uid.owner }]);
    expect((await prisma.purchaseBill.findUniqueOrThrow({ where: { id: billId } })).returnedTotal).toBe(75_600);
    const audit = await prisma.auditLog.findFirst({ where: { action: "purchase.return_created", targetId: String(res.body.return.id) } });
    expect(audit?.actorId).toBe(uid.owner);

    const bill = (await agents.developer.get(`/api/admin/purchase-bills/${billId}`).expect(200)).body.bill;
    expect(bill.items.find((i: { id: number }) => i.id === line.stocked).returnedQty).toBe(4);
    expect(bill.returns).toHaveLength(1);
  });

  it("refuses more than purchased minus already returned", async () => {
    const res = await agents.owner.post(API).send(body([{ billItemId: line.stocked, qty: 7 }]));
    expect(res.status).toBe(400);
    expect(res.body.error ?? res.body.message).toMatch(/only 6/);
    expect(await levelOf()).toBe(6);
  });

  it("refuses when the shelf has less than the return, changing nothing", async () => {
    await prisma.inventoryLevel.update({ where: { variantId_locationId: { variantId, locationId: mainId } }, data: { quantity: 2 } });
    expect((await agents.owner.post(API).send(body([{ billItemId: line.stocked, qty: 3 }]))).status).toBe(409);
    expect(await levelOf()).toBe(2);
    expect(await prisma.purchaseReturn.count({ where: { billId } })).toBe(1);
  });

  it("refuses lines that never went into stock and bad input", async () => {
    expect((await agents.owner.post(API).send(body([{ billItemId: line.notStocked, qty: 1 }]))).status).toBe(409);
    expect((await agents.owner.post(API).send(body([{ billItemId: line.stocked, qty: 0 }]))).status).toBe(400);
    expect((await agents.owner.post(API).send(body([]))).status).toBe(400);
  });

  it("lists with supplier, bill number and date filters", async () => {
    expect((await agents.owner.get(API).query({ supplierId }).expect(200)).body.total).toBe(1);
    expect((await agents.owner.get(API).query({ billNumber: "p7pr-1" }).expect(200)).body.total).toBe(1);
    expect((await agents.owner.get(API).query({ supplierId, from: "2026-12-02" }).expect(200)).body.total).toBe(0);
  });
});
