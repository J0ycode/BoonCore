import { readFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import argon2 from "argon2";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";
import { extractionIdle } from "./extract.js";
import { billFilePath, filesOf, removeBillFiles } from "./files.js";

// Integration tests against the dev database. Rows are prefixed p7pb- / P7PB- (or carry the fixture GSTINs) and are removed again.
// Photos are not OCR'd here (no network, no binary needed): PDF text layers are still read.
process.env.BILL_OCR = "off";

const app = createApp();
const password = "p7pb-correct-horse-battery";
const users = { owner: "p7pb-owner", storeStaff: "p7pb-store", staff: "p7pb-staff" } as const;
const SLUG = "p7pb-product";
const GSTIN = "32AABCS1234F1Z0";
type Agent = ReturnType<typeof request.agent>;
const agents = {} as Record<keyof typeof users, Agent>;
let mainId = 0;
const v = { jabla: 0, romper: 0, swaddle: 0 };

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

/** A digital PDF of the fixture text in a fixed-width font, the way billing software prints it. */
function pdfOf(text: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 30 });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));
  doc.font("Courier").fontSize(7);
  text.split("\n").forEach((line, i) => doc.text(line, 30, 30 + i * 11, { lineBreak: false }));
  doc.end();
  return done;
}

const levelOf = async (variantId: number, locationId: number) =>
  (await prisma.inventoryLevel.findUnique({ where: { variantId_locationId: { variantId, locationId } } }))?.quantity ?? 0;

async function upload(agent: Agent, file: Buffer, name: string) {
  const res = await agent.post("/api/admin/purchase-bills").attach("files", file, name);
  await extractionIdle();
  return res;
}

async function cleanup() {
  const bills = await prisma.purchaseBill.findMany({ where: { uploadedBy: { username: { startsWith: "p7pb-" } } }, select: { files: true, thumb: true } });
  await removeBillFiles(bills.flatMap((b) => [...filesOf(b.files), ...(b.thumb ? [{ key: b.thumb }] : [])]));
  await prisma.stockMovement.deleteMany({ where: { variant: { product: { slug: SLUG } } } });
  await prisma.purchaseBill.deleteMany({ where: { uploadedBy: { username: { startsWith: "p7pb-" } } } });
  await prisma.supplier.deleteMany({ where: { OR: [{ gstin: GSTIN }, { name: { startsWith: "p7pb" } }] } });
  await prisma.product.deleteMany({ where: { slug: SLUG } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "p7pb-" } } });
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  const passwordHash = await argon2.hash(password);
  const roles = { owner: "OWNER", storeStaff: "STORE_STAFF", staff: "STAFF" } as const;
  for (const key of Object.keys(users) as (keyof typeof users)[]) {
    await prisma.user.create({ data: { username: users[key], name: `p7pb ${key}`, role: roles[key], passwordHash } });
    agents[key] = request.agent(app);
    await agents[key].post("/api/admin/auth/login").send({ username: users[key], password }).expect(200);
  }
  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "p7pb Cotton Jabla Set",
      slug: SLUG,
      description: "test",
      price: 30_000,
      mrp: 35_000,
      categoryId: category.id,
      variants: {
        create: [
          { sku: "p7pb-jabla", label: "0-3M", price: 30_000, mrp: 35_000, sortOrder: 0 },
          { sku: "p7pb-romper", label: "3-6M", price: 45_000, mrp: 50_000, sortOrder: 1 },
          { sku: "p7pb-swaddle", label: "Swaddle", price: 40_000, mrp: 45_000, sortOrder: 2 },
        ],
      },
    },
    include: { variants: { orderBy: { sortOrder: "asc" } } },
  });
  [v.jabla, v.romper, v.swaddle] = product.variants.map((x) => x.id);
  mainId = (await prisma.location.findUniqueOrThrow({ where: { code: "MAIN" } })).id;
});

afterAll(async () => {
  await extractionIdle();
  await cleanup();
  await prisma.$disconnect();
});

describe("purchase bills: access", () => {
  it("needs a staff session", async () => {
    expect((await request(app).get("/api/admin/purchase-bills")).status).toBe(401);
  });

  it("refuses STORE_STAFF and STAFF on every route", async () => {
    for (const who of ["storeStaff", "staff"] as const) {
      const a = agents[who];
      expect((await a.get("/api/admin/purchase-bills")).status).toBe(403);
      expect((await a.get("/api/admin/purchase-bills/suppliers")).status).toBe(403);
      expect((await a.post("/api/admin/purchase-bills").attach("files", Buffer.from("%PDF-1.4"), "b.pdf")).status).toBe(403);
      expect((await a.get("/api/admin/purchase-bills/1/files/0")).status).toBe(403);
      expect((await a.post("/api/admin/purchase-bills/1/verify")).status).toBe(403);
      expect((await a.put("/api/admin/purchase-bills/1").send({ items: [] })).status).toBe(403);
      expect((await a.post("/api/admin/purchase-bills/manual")).status).toBe(403);
    }
  });

  it("starts a hand-typed draft with no pages that is editable at once and cannot be re-read", async () => {
    const res = await agents.owner.post("/api/admin/purchase-bills/manual").expect(201);
    expect(res.body.bill).toMatchObject({ status: "DRAFT", extractStatus: "DONE" });
    const id = res.body.bill.id;
    const got = await agents.owner.get(`/api/admin/purchase-bills/${id}`).expect(200);
    expect(got.body.bill.files).toEqual([]);
    expect((await agents.owner.post(`/api/admin/purchase-bills/${id}/extract`)).status).toBe(400);
    await agents.owner.post(`/api/admin/purchase-bills/${id}/discard`).send({ reason: "test manual bill" }).expect(200);
  });
});

describe("purchase bills: upload and private files", () => {
  let billId = 0;

  it("rejects files that are not images or PDFs", async () => {
    const res = await agents.owner.post("/api/admin/purchase-bills").attach("files", Buffer.from("hello world"), "bill.txt");
    expect(res.status).toBe(415);
  });

  it("compresses a phone photo to a capped WebP and keeps only that copy", async () => {
    const photo = await sharp({ create: { width: 3000, height: 4000, channels: 3, noise: { type: "gaussian", mean: 128, sigma: 40 } } })
      .jpeg({ quality: 95 })
      .toBuffer();
    const res = await upload(agents.owner, photo, "bill.jpg");
    expect(res.status).toBe(201);
    billId = res.body.bill.id;
    const bill = await prisma.purchaseBill.findUniqueOrThrow({ where: { id: billId } });
    const [file] = filesOf(bill.files);
    expect(file.mime).toBe("image/webp");
    // From a buffer: libvips keeps files it opened by path locked on Windows, which would block the cleanup.
    const meta = await sharp(readFileSync(billFilePath(file.key))).metadata();
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(2400);
    expect((await stat(billFilePath(file.key))).size).toBeLessThan(photo.length);
    // OCR is off in tests: the draft is ready for manual entry and says why it is empty.
    expect(bill).toMatchObject({ status: "DRAFT", extractStatus: "DONE", locationId: mainId });
    expect((bill.extracted as { notes: string[] }).notes[0]).toMatch(/turned off/);
  });

  it("serves the file only through the authed endpoint", async () => {
    const bill = await prisma.purchaseBill.findUniqueOrThrow({ where: { id: billId } });
    const [file] = filesOf(bill.files);
    expect((await request(app).get(`/uploads/.bills/${file.key}`)).status).toBe(404);
    expect((await request(app).get(`/uploads/%2Ebills/${file.key}`)).status).toBeGreaterThanOrEqual(403);
    expect((await request(app).get(`/api/admin/purchase-bills/${billId}/files/0`)).status).toBe(401);
    const ok = await agents.owner.get(`/api/admin/purchase-bills/${billId}/files/0`).expect(200);
    expect(ok.headers["content-type"]).toBe("image/webp");
    expect(ok.headers["cache-control"]).toContain("no-store");
    expect((await agents.owner.get(`/api/admin/purchase-bills/${billId}/files/5`)).status).toBe(404);
  });

  it("discards a draft with a reason", async () => {
    expect((await agents.owner.post(`/api/admin/purchase-bills/${billId}/discard`).send({ reason: "" })).status).toBe(400);
    const res = await agents.owner.post(`/api/admin/purchase-bills/${billId}/discard`).send({ reason: "Blurry photo" }).expect(200);
    expect(res.body.bill).toMatchObject({ status: "DISCARDED", discardReason: "Blurry photo" });
    expect((await agents.owner.post(`/api/admin/purchase-bills/${billId}/discard`).send({ reason: "again" })).status).toBe(409);
  });
});

describe("purchase bills: PDF extraction, verify and learning", () => {
  let first = 0;
  let second = 0;

  it("reads a digital PDF's text layer into a draft and creates the dealer from a valid GSTIN", async () => {
    const res = await upload(agents.owner, await pdfOf(fixture("tally-tax-invoice.txt")), "GBT-1045.pdf");
    expect(res.status).toBe(201);
    first = res.body.bill.id;
    const { body } = await agents.owner.get(`/api/admin/purchase-bills/${first}`).expect(200);
    const bill = body.bill;
    expect(bill).toMatchObject({ extractStatus: "DONE", billNumber: "GBT/1045/26-27", billDate: "2026-11-12T00:00:00.000Z", total: 526_900, confidence: 100 });
    expect(bill.supplier).toMatchObject({ name: "SRI GANESH BABY TRADERS", gstin: GSTIN });
    expect(bill.extracted.source).toEqual(["pdf-text"]);
    expect(bill.items.map((i: { qty: number; unitCost: number; amount: number }) => [i.qty, i.unitCost, i.amount])).toEqual([
      [12, 15_000, 180_000],
      [6, 24_000, 136_800],
      [10, 18_500, 185_000],
    ]);
    expect(bill.rawText).toContain("SRI GANESH BABY TRADERS");
  });

  it("warns about the same dealer's bill number entered twice", async () => {
    const res = await upload(agents.owner, await pdfOf(fixture("tally-tax-invoice.txt")), "again.pdf");
    second = res.body.bill.id;
    const { body } = await agents.owner.get(`/api/admin/purchase-bills/${second}`).expect(200);
    expect(body.bill.billNumber).toBeNull();
    expect(body.bill.extracted.duplicateOf).toEqual({ id: first, billNumber: "GBT/1045/26-27" });
    const put = await agents.owner
      .put(`/api/admin/purchase-bills/${second}`)
      .send({ supplierId: body.bill.supplierId, billNumber: "gbt/1045/26-27", billDate: "2026-11-12", locationId: mainId, items: [] });
    expect(put.status).toBe(409);
    expect(put.body.duplicateOf).toBe(first);
    await agents.owner.post(`/api/admin/purchase-bills/${second}/discard`).send({ reason: "Duplicate upload" }).expect(200);
  });

  it("refuses to verify until every line is matched", async () => {
    const res = await agents.owner.post(`/api/admin/purchase-bills/${first}/verify`);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Match every line/);
    expect(await prisma.purchaseBill.findUniqueOrThrow({ where: { id: first } })).toMatchObject({ status: "DRAFT" });
  });

  it("verifies once: stock rises exactly once, chosen MRP/price update, and the dealer's mapping is learnt", async () => {
    const { body } = await agents.owner.get(`/api/admin/purchase-bills/${first}`).expect(200);
    const match = [v.jabla, v.romper, v.swaddle];
    const items = body.bill.items.map((i: Record<string, unknown>, k: number) => ({
      line: i.line,
      description: i.description,
      hsn: i.hsn,
      qty: i.qty,
      unit: i.unit,
      unitCost: i.unitCost,
      mrp: k === 0 ? 39_900 : i.mrp,
      sellingPrice: k === 0 ? 34_900 : i.sellingPrice,
      discountPct: i.discountPct,
      taxPct: i.taxPct,
      amount: i.amount,
      variantId: match[k],
      updateMrp: k === 0,
      updatePrice: k === 0,
    }));
    await agents.owner
      .put(`/api/admin/purchase-bills/${first}`)
      .send({ supplierId: body.bill.supplierId, billNumber: body.bill.billNumber, billDate: "2026-11-12", locationId: mainId, total: 526_900, items })
      .expect(200);

    const before = await Promise.all(match.map((id) => levelOf(id, mainId)));
    const [a, b] = await Promise.all([
      agents.owner.post(`/api/admin/purchase-bills/${first}/verify`),
      agents.owner.post(`/api/admin/purchase-bills/${first}/verify`),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const after = await Promise.all(match.map((id) => levelOf(id, mainId)));
    expect(after.map((q, k) => q - before[k])).toEqual([12, 6, 10]);
    expect(await prisma.stockMovement.count({ where: { refType: "PURCHASE_BILL", refId: first, reason: "RECEIVE" } })).toBe(3);
    expect((await agents.owner.post(`/api/admin/purchase-bills/${first}/verify`)).status).toBe(409);
    expect(await Promise.all(match.map((id) => levelOf(id, mainId)))).toEqual(after);

    expect(await prisma.productVariant.findUniqueOrThrow({ where: { id: v.jabla }, select: { mrp: true, price: true } })).toEqual({ mrp: 39_900, price: 34_900 });
    expect(await prisma.productVariant.findUniqueOrThrow({ where: { id: v.romper }, select: { mrp: true } })).toEqual({ mrp: 50_000 });
    expect(await prisma.product.findUniqueOrThrow({ where: { slug: SLUG }, select: { price: true } })).toEqual({ price: 34_900 });
    expect(await prisma.auditLog.count({ where: { action: "purchase.bill_verified", targetId: String(first) } })).toBe(1);
    expect((await agents.owner.post(`/api/admin/purchase-bills/${first}/discard`).send({ reason: "late" })).status).toBe(409);

    const supplier = await prisma.supplier.findUniqueOrThrow({ where: { gstin: GSTIN }, include: { itemMaps: true } });
    expect(supplier.template).not.toBeNull();
    expect(supplier.itemMaps.map((m) => m.variantId).sort()).toEqual([...match].sort());
  });

  it("maps the next bill from the same dealer automatically", async () => {
    const next = fixture("tally-tax-invoice.txt").replace("GBT/1045/26-27", "GBT/1102/26-27");
    const res = await upload(agents.owner, await pdfOf(next), "GBT-1102.pdf");
    const { body } = await agents.owner.get(`/api/admin/purchase-bills/${res.body.bill.id}`).expect(200);
    expect(body.bill.billNumber).toBe("GBT/1102/26-27");
    expect(body.bill.supplier.gstin).toBe(GSTIN);
    expect(body.bill.items.map((i: { variantId: number }) => i.variantId)).toEqual([v.jabla, v.romper, v.swaddle]);
    expect(body.bill.extracted.itemSuggestions["1"][0]).toMatchObject({ variantId: v.jabla, via: "supplier" });
    expect(await prisma.supplier.count({ where: { gstin: GSTIN } })).toBe(1);
  });

  it("lists bills with filters", async () => {
    const all = await agents.owner.get("/api/admin/purchase-bills?status=VERIFIED&q=GBT/1045").expect(200);
    expect(all.body.items.map((b: { id: number }) => b.id)).toEqual([first]);
    expect(all.body.items[0]).toMatchObject({ supplier: { name: "SRI GANESH BABY TRADERS" }, total: 526_900, itemCount: 3 });
  });
});

describe("purchase bills: suppliers", () => {
  it("creates, edits and refuses a duplicate GSTIN", async () => {
    const created = await agents.owner.post("/api/admin/purchase-bills/suppliers").send({ name: "p7pb Kidz Agencies", phone: "9845011223" }).expect(201);
    await agents.owner
      .put(`/api/admin/purchase-bills/suppliers/${created.body.supplier.id}`)
      .send({ name: "p7pb Kidz World Agencies", gstin: "29abcde9876p1zf" })
      .expect(200);
    expect((await agents.owner.post("/api/admin/purchase-bills/suppliers").send({ name: "p7pb Other", gstin: "29ABCDE9876P1ZF" })).status).toBe(409);
    expect((await agents.owner.post("/api/admin/purchase-bills/suppliers").send({ name: "p7pb Bad", gstin: "1234" })).status).toBe(400);
    const list = await agents.owner.get("/api/admin/purchase-bills/suppliers?q=p7pb").expect(200);
    expect(list.body.items).toEqual([expect.objectContaining({ name: "p7pb Kidz World Agencies", gstin: "29ABCDE9876P1ZF", bills: 0 })]);
  });
});
