import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { flushActivity } from "../activity/log.js";
import { loginIpLimiter } from "../admin/routes.js";
import { creditSummary } from "../credits/service.js";
import { createStaff, nextStaffCode, updateStaff } from "../ops/staff.js";

// Integration tests against the dev database. Every row created here is prefixed posedit- / POSEDIT-TEST and removed again.
// Every bill comes to whole rupees, so the round-off setting never changes the figures.
const app = createApp();
const SLUG = "posedit-test-product";
const SHOP_CODE = "POSEDIT-TEST-SHOP";
const PHONE = "+919000000881";
const users = {
  owner: { username: "posedit-owner", password: "posedit-owner-horse-battery", name: "Posedit Owner", role: "OWNER" as const },
  developer: { username: "posedit-dev", password: "posedit-dev-horse-battery", name: "Posedit Dev", role: "DEVELOPER" as const },
  staff: { username: "posedit-staff", password: "posedit-staff-horse-battery", name: "Posedit Staff", role: "STAFF" as const },
};
const NEW_STAFF = "posedit-new-staff";
const usernames = [...Object.values(users).map((u) => u.username), NEW_STAFF];
type Agent = ReturnType<typeof request.agent>;

const as = {} as Record<keyof typeof users, Agent>;
let shopId = 0;
const v = { a: 0, b: 0, c: 0 };

async function cleanup() {
  const shop = await prisma.location.findUnique({ where: { code: SHOP_CODE } });
  if (shop) {
    const orders = await prisma.posSale.findMany({ where: { locationId: shop.id }, select: { orderId: true } });
    await prisma.securityAlert.deleteMany({ where: { summary: { contains: shop.name } } });
    await prisma.posReturn.deleteMany({ where: { locationId: shop.id } });
    await prisma.posEdit.deleteMany({ where: { locationId: shop.id } });
    await prisma.order.deleteMany({ where: { id: { in: orders.map((o) => o.orderId) } } });
    await prisma.posCashEntry.deleteMany({ where: { locationId: shop.id } });
  }
  await prisma.order.deleteMany({ where: { customer: { phone: PHONE } } });
  await prisma.customer.deleteMany({ where: { phone: PHONE } });
  await prisma.stockMovement.deleteMany({ where: { variant: { product: { slug: SLUG } } } });
  await prisma.product.deleteMany({ where: { slug: SLUG } });
  await prisma.location.deleteMany({ where: { code: SHOP_CODE } });
  await prisma.auditLog.deleteMany({ where: { actor: { username: { in: usernames } } } });
  await prisma.activityLog.deleteMany({ where: { actorName: { in: Object.values(users).map((u) => u.name) } } });
  await prisma.user.deleteMany({ where: { username: { in: usernames } } });
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "posedit Test Romper",
      slug: SLUG,
      description: "test",
      price: 60_000,
      mrp: 60_000,
      categoryId: category.id,
      variants: {
        create: [
          { sku: "posedit-test-a", label: "A", price: 60_000, mrp: 60_000, sortOrder: 0 },
          { sku: "posedit-test-b", label: "B", price: 40_000, mrp: 40_000, sortOrder: 1 },
          { sku: "posedit-test-c", label: "C", price: 30_000, mrp: 30_000, sortOrder: 2 },
        ],
      },
    },
    include: { variants: { orderBy: { sortOrder: "asc" } } },
  });
  [v.a, v.b, v.c] = product.variants.map((x) => x.id);
  shopId = (await prisma.location.create({ data: { name: "posedit Test Shop", code: SHOP_CODE, billPrefix: `T${SHOP_CODE}`, type: "STORE" } })).id;
  await prisma.inventoryLevel.createMany({ data: [v.a, v.b, v.c].map((variantId) => ({ variantId, locationId: shopId, quantity: 50 })) });
  for (const [key, u] of Object.entries(users) as [keyof typeof users, (typeof users)[keyof typeof users]][]) {
    const created = await prisma.user.create({ data: { username: u.username, name: u.name, role: u.role, passwordHash: await argon2.hash(u.password) } });
    if (key === "staff") await prisma.staffLocation.create({ data: { userId: created.id, locationId: shopId } });
    as[key] = request.agent(app);
    await as[key].post("/api/admin/auth/login").send({ username: u.username, password: u.password }).expect(200);
  }
});

/** Sale and withdrawal alerts are sent in the background: let them all land before cleaning up, so none outlive this file. */
async function settleAlerts() {
  const shop = await prisma.location.findUniqueOrThrow({ where: { code: SHOP_CODE } });
  const [sales, saleEdits, withdrawals] = await Promise.all([
    prisma.posSale.count({ where: { locationId: shop.id } }),
    prisma.posEdit.count({ where: { locationId: shop.id, kind: "SALE" } }),
    prisma.posCashEntry.count({ where: { locationId: shop.id, type: "WITHDRAWAL" } }),
  ]);
  // One withdrawal amount edit in these tests is announced again.
  const expected = sales + saleEdits + withdrawals + 1;
  const landed = () => prisma.securityAlert.count({ where: { kind: { in: ["pos-sale", "pos-withdrawal"] }, summary: { contains: shop.name } } });
  for (let tries = 0; tries < 50 && (await landed()) < expected; tries++) await new Promise((r) => setTimeout(r, 200));
}

afterAll(async () => {
  await settleAlerts();
  await flushActivity();
  await cleanup();
  await prisma.$disconnect();
});

type Line = { variantId: number; qty: number };
const sell = async (lines: Line[], cash: number, extra: Record<string, unknown> = {}) => {
  const res = await as.staff.post("/api/admin/pos/sales").send({ locationId: shopId, lines, payments: [{ method: "CASH", amount: cash }], ...extra }).expect(201);
  return res.body.orderNo as string;
};
const edit = (orderNo: string, body: Record<string, unknown>, agent: Agent = as.owner) => agent.put(`/api/admin/pos/sales/${orderNo}`).send(body);
const level = async (variantId: number) =>
  (await prisma.inventoryLevel.findUniqueOrThrow({ where: { variantId_locationId: { variantId, locationId: shopId } } })).quantity;
const ageBill = (orderNo: string, minutes: number) =>
  prisma.order.update({ where: { orderNo }, data: { createdAt: new Date(Date.now() - minutes * 60_000) } });

describe("POS bill edits", () => {
  it("owners edit lines, payment and staff; stock moves by the difference and the number stays", async () => {
    const before = { a: await level(v.a), b: await level(v.b), c: await level(v.c) };
    const orderNo = await sell([{ variantId: v.a, qty: 2 }, { variantId: v.b, qty: 1 }], 160_000);
    expect(await level(v.a)).toBe(before.a - 2);

    const listed = await as.staff.get("/api/admin/pos/sales").query({ locationId: shopId }).expect(200);
    const row = listed.body.items.find((i: { orderNo: string }) => i.orderNo === orderNo);
    expect(row.editable).toBe(true);

    const loaded = await as.owner.get(`/api/admin/pos/sales/${orderNo}/edit`).expect(200);
    expect(loaded.body.lines.map((l: { sku: string; qty: number; unitPrice: number }) => [l.sku, l.qty, l.unitPrice])).toEqual([
      ["posedit-test-a", 2, 60_000],
      ["posedit-test-b", 1, 40_000],
    ]);

    // B removed, A from 2 to 3, C added; paid by UPI now.
    const res = await edit(orderNo, {
      lines: [{ variantId: v.a, qty: 3 }, { variantId: v.c, qty: 1 }],
      payments: [{ method: "UPI", amount: 210_000, reference: "UTR1" }],
    }).expect(200);
    expect(res.body).toMatchObject({ orderNo, total: 210_000 });
    expect(await level(v.a)).toBe(before.a - 3);
    expect(await level(v.b)).toBe(before.b);
    expect(await level(v.c)).toBe(before.c - 1);
    const moves = await prisma.stockMovement.findMany({ where: { refType: "ORDER", refId: (await prisma.order.findUniqueOrThrow({ where: { orderNo } })).id }, orderBy: { id: "asc" } });
    expect(moves.slice(2).map((m) => [m.variantId, m.delta, m.reason])).toEqual([
      [v.a, -1, "POS_SALE"],
      [v.b, 1, "POS_SALE_EDIT"],
      [v.c, -1, "POS_SALE"],
    ]);

    const receipt = await as.staff.get(`/api/admin/pos/sales/${orderNo}/receipt`).expect(200);
    expect(receipt.body.items.map((i: { sku: string; qty: number }) => [i.sku, i.qty])).toEqual([["posedit-test-a", 3], ["posedit-test-c", 1]]);
    expect(receipt.body.payments).toEqual([{ method: "UPI", amount: 210_000, reference: "UTR1" }]);
    expect(receipt.body).toMatchObject({ total: 210_000, editedByName: users.owner.name });
    expect(receipt.body.editedAt).toBeTruthy();

    // The day summary follows the edited bill.
    const day = await as.owner.get("/api/admin/pos/day").query({ locationId: shopId }).expect(200);
    expect(day.body.report.upiSales).toBeGreaterThanOrEqual(210_000);

    const audit = await prisma.posEdit.findFirstOrThrow({ where: { orderNo } });
    expect(audit).toMatchObject({ kind: "SALE", editedByName: users.owner.name, locationId: shopId });
    expect((audit.before as { total: number }).total).toBe(160_000);
    expect((audit.after as { total: number }).total).toBe(210_000);
  });

  it("owners edit a 3-day-old bill (no time limit); STAFF still get 403", async () => {
    const orderNo = await sell([{ variantId: v.a, qty: 1 }], 60_000);
    await ageBill(orderNo, 3 * 24 * 60);
    const body = { lines: [{ variantId: v.a, qty: 2 }], payments: [{ method: "CASH", amount: 120_000 }] };
    await edit(orderNo, body, as.staff).expect(403);
    const loaded = await as.owner.get(`/api/admin/pos/sales/${orderNo}/edit`).expect(200);
    expect(loaded.body).toMatchObject({ editable: true, blockedReason: null });
    const res = await edit(orderNo, body).expect(200);
    expect(res.body).toMatchObject({ orderNo, total: 120_000 });
    const receipt = await as.staff.get(`/api/admin/pos/sales/${orderNo}/receipt`).expect(200);
    expect(receipt.body).toMatchObject({ editable: true, editedByName: users.owner.name });
  });

  it("rejects an edit of a bill with a return against it", async () => {
    const orderNo = await sell([{ variantId: v.a, qty: 2 }], 120_000);
    const receipt = await as.owner.get(`/api/admin/pos/sales/${orderNo}/receipt`).expect(200);
    await as.owner
      .post(`/api/admin/pos/sales/${orderNo}/returns`)
      .send({ lines: [{ orderItemId: receipt.body.items[0].id, qty: 1 }], damaged: true, reason: "Torn seam when bought" })
      .expect(201);
    const res = await edit(orderNo, { lines: [{ variantId: v.a, qty: 1 }], payments: [{ method: "CASH", amount: 60_000 }] }).expect(409);
    expect(res.body.error).toMatch(/return or exchange/);
  });

  it("recalculates Boon Credits used and earned, and keeps the no-discount-with-credits rule", async () => {
    const customerId = async () => (await prisma.customer.findUniqueOrThrow({ where: { phone: PHONE } })).id;
    const balance = async () => (await creditSummary(await customerId())).balance;
    // 4 x Rs 600 = Rs 2400 earns 4 credits.
    await sell([{ variantId: v.a, qty: 4 }], 240_000, { customer: { phone: PHONE } });
    expect(await balance()).toBe(4);
    // Spends the 4 (Rs 20 off) and earns 4 on Rs 2380.
    const orderNo = await sell([{ variantId: v.a, qty: 4 }], 238_000, { customer: { phone: PHONE }, credits: 4 });
    expect(await balance()).toBe(4);

    // Credits with a discount are refused, as on a new bill.
    const mixed = await edit(orderNo, {
      lines: [{ variantId: v.a, qty: 4 }],
      customer: { phone: PHONE },
      credits: 2,
      discount: { type: "FLAT", value: 1_000 },
      payments: [{ method: "CASH", amount: 229_000 }],
    }, as.owner).expect(400);
    expect(mixed.body.error).toMatch(/cannot be used with discounts/);

    // No credits now and 5 units: the 4 come back and Rs 3000 earns 6.
    const res = await edit(orderNo, { lines: [{ variantId: v.a, qty: 5 }], customer: { phone: PHONE }, payments: [{ method: "CASH", amount: 300_000 }] }).expect(200);
    expect(res.body).toMatchObject({ creditsRedeemed: 0, creditsEarned: 6 });
    expect(await balance()).toBe(10);

    // Back under Rs 2000 with credits: refused, nothing changes.
    await edit(orderNo, { lines: [{ variantId: v.a, qty: 3 }], customer: { phone: PHONE }, credits: 2, payments: [{ method: "CASH", amount: 179_000 }] }).expect(409);
    expect(await balance()).toBe(10);

    // A bill cannot spend what it earns itself: only the first bill's 4 are usable.
    await edit(orderNo, { lines: [{ variantId: v.a, qty: 5 }], customer: { phone: PHONE }, credits: 6, payments: [{ method: "CASH", amount: 297_000 }] }).expect(409);
    // Spend those 4: Rs 3000 - Rs 20 earns 5, so the balance is the bill's own 5.
    await edit(orderNo, { lines: [{ variantId: v.a, qty: 5 }], customer: { phone: PHONE }, credits: 4, payments: [{ method: "CASH", amount: 298_000 }] }).expect(200);
    expect(await balance()).toBe(5);
    const order = await prisma.order.findUniqueOrThrow({ where: { orderNo } });
    expect(order).toMatchObject({ creditsRedeemed: 4, creditsEarned: 5, total: 298_000 });

    // Made a walk-in bill: the credits used come back and what it earned goes.
    await edit(orderNo, { lines: [{ variantId: v.a, qty: 5 }], payments: [{ method: "CASH", amount: 300_000 }] }).expect(200);
    expect(await balance()).toBe(4);
  });
});

describe("POS bill edits keep the new-bill controls", () => {
  it("only owners and admins (DEVELOPER) edit bills; STAFF get 403, and the edit is announced", async () => {
    const orderNo = await sell([{ variantId: v.a, qty: 2 }], 120_000);
    const body = { lines: [{ variantId: v.a, qty: 2 }], discount: { type: "FLAT", value: 20_000 }, payments: [{ method: "CASH", amount: 100_000 }] };
    const refused = await edit(orderNo, body, as.staff).expect(403);
    expect(refused.body.error).toBe("Only owners and admins can edit bills");
    await as.staff.get(`/api/admin/pos/sales/${orderNo}/edit`).expect(403);
    await as.developer.get(`/api/admin/pos/sales/${orderNo}/edit`).expect(200);
    const res = await edit(orderNo, body).expect(200);
    expect(res.body).toMatchObject({ total: 100_000 });
    expect(res.body.editId).toBeUndefined();
    await edit(orderNo, { lines: [{ variantId: v.a, qty: 2 }], payments: [{ method: "CASH", amount: 120_000 }] }, as.developer).expect(200);
    const edits = await prisma.posEdit.findMany({ where: { orderNo }, orderBy: { id: "asc" } });
    expect(edits).toHaveLength(2);
    await expect.poll(() => prisma.securityAlert.count({ where: { dedupeKey: { startsWith: "pos-sale-", endsWith: `-edit-${edits[1].id}` } } })).toBe(1);
  });
});

describe("POS cash entry edits and Chitty", () => {
  const add = (body: Record<string, unknown>) => as.staff.post("/api/admin/pos/cash").send({ locationId: shopId, ...body });

  it("accepts Chitty as an expense category", async () => {
    const res = await add({ type: "EXPENSE", category: "CHITTY", amount: 500_000 }).expect(201);
    expect(res.body.entry).toMatchObject({ category: "CHITTY", categoryLabel: "Chitty" });
    await add({ type: "PAY_IN", category: "CHITTY", amount: 500_000 }).expect(400);
  });

  it("edits amount, category and note within the window, writes the audit row, and the day totals follow", async () => {
    const { body } = await add({ type: "EXPENSE", category: "TEA_SNACKS", amount: 12_000 }).expect(201);
    const id = body.entry.id as number;
    const totalBefore = (await as.staff.get("/api/admin/pos/cash").query({ locationId: shopId }).expect(200)).body.totals.expensesTotal;

    const res = await as.staff.put(`/api/admin/pos/cash/${id}`).send({ category: "CHITTY", amount: 15_000, note: "Monthly chitty" }).expect(200);
    expect(res.body.entry).toMatchObject({ amount: 15_000, category: "CHITTY", note: "Monthly chitty", editedByName: users.staff.name });
    const after = (await as.staff.get("/api/admin/pos/cash").query({ locationId: shopId }).expect(200)).body.totals.expensesTotal;
    expect(after - totalBefore).toBe(3_000);

    const audit = await prisma.posEdit.findFirstOrThrow({ where: { cashEntryId: id } });
    expect(audit).toMatchObject({ kind: "CASH", editedByName: users.staff.name });
    expect(audit.before).toMatchObject({ amount: 12_000, category: "TEA_SNACKS" });
    expect(audit.after).toMatchObject({ amount: 15_000, category: "CHITTY" });

    // A category of another type is refused.
    await as.staff.put(`/api/admin/pos/cash/${id}`).send({ category: "BANK_DEPOSIT", amount: 15_000 }).expect(400);
  });

  it("lets STAFF edit only their own entries, and announces a changed withdrawal again", async () => {
    const owners = await as.owner.post("/api/admin/pos/cash").send({ locationId: shopId, type: "EXPENSE", category: "CLEANING", amount: 10_000 }).expect(201);
    const denied = await as.staff.put(`/api/admin/pos/cash/${owners.body.entry.id}`).send({ category: "CLEANING", amount: 1_000 }).expect(403);
    expect(denied.body.error).toMatch(/only edit entries you recorded/);

    const { body } = await add({ type: "WITHDRAWAL", category: "BANK_DEPOSIT", amount: 20_000 }).expect(201);
    // Owners may edit anyone's entry.
    await as.owner.put(`/api/admin/pos/cash/${body.entry.id}`).send({ category: "BANK_DEPOSIT", amount: 25_000 }).expect(200);
    const edit = await prisma.posEdit.findFirstOrThrow({ where: { cashEntryId: body.entry.id } });
    await expect.poll(() => prisma.securityAlert.count({ where: { dedupeKey: `pos-withdrawal-${body.entry.id}-edit-${edit.id}` } })).toBe(1);
    const alert = await prisma.securityAlert.findUniqueOrThrow({ where: { dedupeKey: `pos-withdrawal-${body.entry.id}-edit-${edit.id}` } });
    expect(alert.summary).toMatch(/^Edited: Cash withdrawal at posedit Test Shop: ₹250/);
  });

  it("rejects a cash entry edit after 61 minutes", async () => {
    const { body } = await add({ type: "PAY_IN", category: "CHANGE_TOP_UP", amount: 50_000 }).expect(201);
    await prisma.posCashEntry.update({ where: { id: body.entry.id }, data: { createdAt: new Date(Date.now() - 61 * 60_000) } });
    const res = await as.staff.put(`/api/admin/pos/cash/${body.entry.id}`).send({ category: "CHANGE_TOP_UP", amount: 60_000 }).expect(409);
    expect(res.body.error).toMatch(/60 minutes/);
  });
});

describe("staff codes on bills", () => {
  const ids = async () => ({
    staff: (await prisma.user.findUniqueOrThrow({ where: { username: users.staff.username } })).id,
    owner: (await prisma.user.findUniqueOrThrow({ where: { username: users.owner.username } })).id,
  });
  const freeCodes = async (n: number) => {
    const taken = new Set((await prisma.user.findMany({ where: { staffCode: { not: null } }, select: { staffCode: true } })).map((u) => u.staffCode));
    return Array.from({ length: 99 }, (_, i) => String(i + 1).padStart(2, "0")).filter((c) => !taken.has(c)).slice(0, n);
  };

  it("snapshots the biller and assistant codes, and old bills fall back to the code now, else initials", async () => {
    const id = await ids();
    const [a, b, c] = await freeCodes(3);
    await prisma.user.update({ where: { id: id.staff }, data: { staffCode: a } });
    await prisma.user.update({ where: { id: id.owner }, data: { staffCode: b } });
    const orderNo = await sell([{ variantId: v.c, qty: 1 }], 30_000, { assistedById: id.owner });
    const receipt = async () => (await as.staff.get(`/api/admin/pos/sales/${orderNo}/receipt`).expect(200)).body;
    expect(await receipt()).toMatchObject({ cashierCode: a, assistedByCode: b });

    // Editing a code later never changes the bill.
    await prisma.user.update({ where: { id: id.staff }, data: { staffCode: c } });
    expect((await receipt()).cashierCode).toBe(a);

    // A bill from before codes were stored shows the staff member's code now.
    await prisma.posSale.updateMany({ where: { order: { orderNo } }, data: { cashierCode: null, assistedByCode: null } });
    expect(await receipt()).toMatchObject({ cashierCode: c, assistedByCode: b });
    await prisma.user.update({ where: { id: id.owner }, data: { staffCode: null } });
    expect(await receipt()).toMatchObject({ cashierCode: c, assistedByCode: null, assistedByName: users.owner.name });

    // The till's staff pickers carry the code.
    const options = await as.staff.get("/api/admin/pos/staff-options").expect(200);
    expect(options.body.items.find((o: { id: number }) => o.id === id.staff).staffCode).toBe(c);
  });

  it("gives new staff the lowest free code and refuses a taken one", async () => {
    const id = await ids();
    const actor = { id: id.owner, role: "DEVELOPER" as const };
    const expected = await prisma.$transaction((tx) => nextStaffCode(tx));
    const created = await createStaff(actor, { name: "Posedit New", username: NEW_STAFF, email: null, role: "STAFF", active: true, locationIds: [], password: "posedit-new-horse" });
    expect(created.staffCode).toBe(expected);
    const takenCode = (await prisma.user.findUniqueOrThrow({ where: { id: id.staff } })).staffCode!;
    await expect(updateStaff(actor, created.id, { staffCode: takenCode }, async () => {})).rejects.toMatchObject({
      status: 409,
      message: `Staff code ${takenCode} is already used by ${users.staff.name}`,
    });
    const [free] = await freeCodes(1);
    const { staff } = await updateStaff(actor, created.id, { staffCode: free }, async () => {});
    expect(staff.staffCode).toBe(free);
    await expect(
      createStaff(actor, { name: "Posedit Dup", username: "posedit-dup", email: null, role: "STAFF", active: true, locationIds: [], password: "posedit-dup-horse", staffCode: free }),
    ).rejects.toMatchObject({ status: 409 });
  });
});
