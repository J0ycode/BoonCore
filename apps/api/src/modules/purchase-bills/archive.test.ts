import { crc32 } from "node:zlib";
import argon2 from "argon2";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";
import { backfillThumbnails, csvCell, ZIP_MAX_BYTES } from "./archive.js";
import { extractionIdle } from "./extract.js";
import { billFilePath, filesOf, readBillFile, removeBillFiles } from "./files.js";
import { ZipWriter } from "./zip.js";

// Integration tests against the dev database. Rows are prefixed p7ba- / P7BA- and removed again. Every list query is
// scoped to this file's uploader so real bills in the dev database never change the expected results.
process.env.BILL_OCR = "off";

const app = createApp();
const password = "p7ba-correct-horse-battery";
const users = { owner: "p7ba-owner", owner2: "p7ba-owner2", storeStaff: "p7ba-store", staff: "p7ba-staff" } as const;
const roles = { owner: "OWNER", owner2: "OWNER", storeStaff: "STORE_STAFF", staff: "STAFF" } as const;
type Agent = ReturnType<typeof request.agent>;
const agents = {} as Record<keyof typeof users, Agent>;
const uid = {} as Record<keyof typeof users, number>;
const API = "/api/admin/purchase-bills";
const b = { one: 0, two: 0, three: 0, four: 0 };
const s = { lotus: 0, kochi: 0 };
let mainId = 0;
let shopId = 0;
let variantId = 0;

async function cleanup() {
  const bills = await prisma.purchaseBill.findMany({ where: { uploadedBy: { username: { startsWith: "p7ba-" } } }, select: { files: true, thumb: true } });
  await removeBillFiles(bills.flatMap((x) => [...filesOf(x.files), ...(x.thumb ? [{ key: x.thumb }] : [])]));
  await prisma.purchaseBill.deleteMany({ where: { uploadedBy: { username: { startsWith: "p7ba-" } } } });
  await prisma.billFolder.deleteMany({ where: { name: { startsWith: "p7ba" } } });
  await prisma.supplier.deleteMany({ where: { name: { startsWith: "p7ba" } } });
  await prisma.product.deleteMany({ where: { slug: "p7ba-product" } });
  await prisma.location.deleteMany({ where: { code: "P7BA-SHOP" } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "p7ba-" } } });
}

/** Ids of this file's bills matching the query, in the order the API returns them. */
async function ids(query: string) {
  const res = await agents.owner.get(`${API}?uploadedBy=${uid.owner}&pageSize=100&${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return (res.body.items as { id: number }[]).map((x) => x.id);
}
const sorted = (xs: number[]) => [...xs].sort((x, y) => x - y);
const idsOf = async (query: string) => sorted(await ids(query));

/** Reads a stored-method ZIP back: entry names and contents, checking each CRC. */
function unzip(buf: Buffer) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const out: { name: string; data: Buffer }[] = [];
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(at)).toBe(0x02014b50);
    const crc = buf.readUInt32LE(at + 16);
    const size = buf.readUInt32LE(at + 24);
    const nameLen = buf.readUInt16LE(at + 28);
    const offset = buf.readUInt32LE(at + 42);
    const name = buf.toString("utf8", at + 46, at + 46 + nameLen);
    const localName = buf.readUInt16LE(offset + 26);
    const data = buf.subarray(offset + 30 + localName, offset + 30 + localName + size);
    expect(crc32(data) >>> 0).toBe(crc);
    out.push({ name, data });
    at += 46 + nameLen;
  }
  return out;
}
const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on("data", (c: Buffer) => chunks.push(c));
  res.on("end", () => cb(null, Buffer.concat(chunks)));
};

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  const passwordHash = await argon2.hash(password);
  for (const key of Object.keys(users) as (keyof typeof users)[]) {
    uid[key] = (await prisma.user.create({ data: { username: users[key], name: `p7ba ${key}`, role: roles[key], passwordHash } })).id;
    agents[key] = request.agent(app);
    await agents[key].post("/api/admin/auth/login").send({ username: users[key], password }).expect(200);
  }
  mainId = (await prisma.location.findUniqueOrThrow({ where: { code: "MAIN" } })).id;
  shopId = (await prisma.location.create({ data: { name: "p7ba Shop", code: "P7BA-SHOP", type: "STORE" } })).id;
  s.lotus = (await prisma.supplier.create({ data: { name: "p7ba Lotus Baby Wear", gstin: "32AAAPB7777B1Z1" } })).id;
  s.kochi = (await prisma.supplier.create({ data: { name: "p7ba Kochi Toys" } })).id;
  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "p7ba Fleece Blanket",
      slug: "p7ba-product",
      description: "test",
      price: 50_000,
      mrp: 60_000,
      categoryId: category.id,
      variants: { create: [{ sku: "p7ba-blanket", label: "Cot size", price: 50_000, mrp: 60_000, sortOrder: 0 }] },
    },
    include: { variants: true },
  });
  variantId = product.variants[0].id;
  const base = { uploadedById: uid.owner, files: [], extractStatus: "DONE" as const };
  b.one = (
    await prisma.purchaseBill.create({
      data: {
        ...base,
        supplierId: s.lotus,
        billNumber: "P7BA-001",
        billDate: new Date("2026-04-10T00:00:00Z"),
        total: 150_000,
        status: "VERIFIED",
        verifiedById: uid.owner2,
        verifiedAt: new Date(),
        locationId: mainId,
        notes: "Kept for GST filing",
        items: { create: [{ line: 1, description: "Muslin swaddle", qty: 2, variantId }] },
      },
    })
  ).id;
  b.two = (
    await prisma.purchaseBill.create({
      data: {
        ...base,
        supplierId: s.lotus,
        billNumber: "P7BA-002",
        billDate: new Date("2026-05-20T00:00:00Z"),
        total: 80_000,
        extractStatus: "FAILED",
        locationId: shopId,
        duplicateOfId: b.one,
      },
    })
  ).id;
  // No bill date: files under the IST upload day, 1 Jan 2026 (20:00 UTC on 31 Dec).
  b.three = (
    await prisma.purchaseBill.create({
      data: { ...base, supplierId: s.kochi, billNumber: "P7BA-003", status: "DISCARDED", createdAt: new Date("2025-12-31T20:00:00Z") },
    })
  ).id;
  const png = await sharp({ create: { width: 1200, height: 1700, channels: 3, background: "#f4f1e8" } }).png().toBuffer();
  const up = await agents.owner.post(API).attach("files", png, "bill.png").expect(201);
  b.four = up.body.bill.id;
  await extractionIdle();
  await prisma.purchaseBill.update({ where: { id: b.four }, data: { extractStatus: "DONE" } });
});

afterAll(async () => {
  await extractionIdle();
  await cleanup();
  await prisma.$disconnect();
});

describe("bill archive: access", () => {
  it("refuses STORE_STAFF and STAFF on every archive route, and anyone signed out", async () => {
    for (const who of ["storeStaff", "staff"] as const) {
      const a = agents[who];
      expect((await a.get(`${API}/archive`)).status).toBe(403);
      expect((await a.get(`${API}/folders`)).status).toBe(403);
      expect((await a.post(`${API}/folders`).send({ name: "p7ba nope" })).status).toBe(403);
      expect((await a.post(`${API}/folders/1/bills`).send({ billIds: [b.one] })).status).toBe(403);
      expect((await a.delete(`${API}/folders/1`)).status).toBe(403);
      expect((await a.get(`${API}/export.csv`)).status).toBe(403);
      expect((await a.post(`${API}/download.zip`).send({ billIds: [b.four] })).status).toBe(403);
      expect((await a.get(`${API}/${b.four}/thumb`)).status).toBe(403);
      expect((await a.put(`${API}/${b.one}/notes`).send({ notes: "x" })).status).toBe(403);
      expect((await a.put(`${API}/${b.one}/payment`).send({ status: "PAID" })).status).toBe(403);
    }
    expect((await request(app).get(`${API}/${b.four}/thumb`)).status).toBe(401);
    expect((await request(app).post(`${API}/download.zip`).send({ billIds: [b.four] })).status).toBe(401);
    expect(await prisma.billFolder.count({ where: { name: "p7ba nope" } })).toBe(0);
  });
});

describe("bill archive: folders", () => {
  let gst = 0;
  let returns = 0;

  it("creates, renames and keeps names unique regardless of case and spacing", async () => {
    gst = (await agents.owner.post(`${API}/folders`).send({ name: "  p7ba GST   filing 2026-27 " }).expect(201)).body.folder.id;
    expect((await prisma.billFolder.findUniqueOrThrow({ where: { id: gst } })).name).toBe("p7ba GST filing 2026-27");
    expect((await agents.owner.post(`${API}/folders`).send({ name: "P7BA gst FILING 2026-27" })).status).toBe(409);
    expect((await agents.owner.post(`${API}/folders`).send({ name: "  " })).status).toBe(400);
    expect((await agents.owner.post(`${API}/folders`).send({ name: "x".repeat(61) })).status).toBe(400);
    returns = (await agents.owner.post(`${API}/folders`).send({ name: "p7ba Returns" }).expect(201)).body.folder.id;
    await agents.owner.put(`${API}/folders/${returns}`).send({ name: "p7ba Returns to dealer" }).expect(200);
    expect((await agents.owner.put(`${API}/folders/${returns}`).send({ name: "p7ba gst filing 2026-27" })).status).toBe(409);
    expect((await agents.owner.put(`${API}/folders/999999999`).send({ name: "p7ba ghost" })).status).toBe(404);
    const list = await agents.owner.get(`${API}/folders`).expect(200);
    expect(list.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: gst, name: "p7ba GST filing 2026-27", count: 0 }),
        expect.objectContaining({ id: returns, name: "p7ba Returns to dealer", count: 0 }),
      ]),
    );
  });

  it("files bills into one or more folders and takes them out", async () => {
    expect((await agents.owner.post(`${API}/folders/${gst}/bills`).send({ billIds: [b.one, b.two] }).expect(200)).body).toEqual({ changed: 2 });
    expect((await agents.owner.post(`${API}/folders/${gst}/bills`).send({ billIds: [b.one, b.one] }).expect(200)).body).toEqual({ changed: 0 });
    await agents.owner.post(`${API}/folders/${returns}/bills`).send({ billIds: [b.one] }).expect(200);
    expect((await agents.owner.post(`${API}/folders/${gst}/bills`).send({ billIds: [999999999] })).status).toBe(404);
    expect((await agents.owner.post(`${API}/folders/999999999/bills`).send({ billIds: [b.one] })).status).toBe(404);
    expect((await agents.owner.post(`${API}/folders/${gst}/bills`).send({ billIds: [] })).status).toBe(400);

    const one = await agents.owner.get(`${API}/${b.one}`).expect(200);
    expect(one.body.bill.folders).toEqual([
      { id: gst, name: "p7ba GST filing 2026-27" },
      { id: returns, name: "p7ba Returns to dealer" },
    ]);
    expect(await idsOf(`folder=${gst}`)).toEqual([b.one, b.two]);
    expect(await idsOf(`folder=${returns}`)).toEqual([b.one]);
    expect(await idsOf(`folder=${gst},${returns}`)).toEqual([b.one, b.two]);
    expect(await idsOf(`folder=${returns}&status=DRAFT`)).toEqual([]);

    expect((await agents.owner.post(`${API}/folders/${gst}/bills`).send({ billIds: [b.two], remove: true }).expect(200)).body).toEqual({ changed: 1 });
    expect(await idsOf(`folder=${gst}`)).toEqual([b.one]);
    expect(await prisma.auditLog.count({ where: { action: "purchase.bill_foldered", targetId: String(gst) } })).toBe(3);
  });

  it("deletes a folder only when empty or after taking its bills out; the bills stay", async () => {
    const refused = await agents.owner.delete(`${API}/folders/${gst}`);
    expect(refused.status).toBe(409);
    const removed = await agents.owner.delete(`${API}/folders/${gst}?removeBills=1`).expect(200);
    expect(removed.body).toEqual({ removedFromFolder: 1 });
    expect(await prisma.purchaseBill.count({ where: { id: b.one } })).toBe(1);
    await agents.owner.post(`${API}/folders/${returns}/bills`).send({ billIds: [b.one], remove: true }).expect(200);
    await agents.owner.delete(`${API}/folders/${returns}`).expect(200);
    expect(await prisma.billFolder.count({ where: { id: { in: [gst, returns] } } })).toBe(0);
    expect((await agents.owner.delete(`${API}/folders/${gst}`)).status).toBe(404);
    for (const action of ["purchase.folder_created", "purchase.folder_renamed", "purchase.folder_deleted"]) {
      expect(await prisma.auditLog.count({ where: { action, targetId: { in: [String(gst), String(returns)] } } })).toBeGreaterThan(0);
    }
  });
});

describe("bill archive: filters", () => {
  it("searches bill number, supplier name, GSTIN, item descriptions and notes", async () => {
    expect(await idsOf("q=p7ba-002")).toEqual([b.two]);
    expect(await idsOf("q=muslin")).toEqual([b.one]);
    expect(await idsOf("q=aaapb7777")).toEqual([b.one, b.two]);
    expect(await idsOf("q=gst filing")).toEqual([b.one]);
    expect(await idsOf("q=kochi toys")).toEqual([b.three]);
  });

  it("filters by supplier, status, reading status, location, people and source", async () => {
    expect(await idsOf(`supplier=${s.lotus}`)).toEqual([b.one, b.two]);
    expect(await idsOf(`supplier=${s.lotus},${s.kochi}`)).toEqual([b.one, b.two, b.three]);
    expect(await idsOf(`supplier=${s.lotus}&supplier=${s.kochi}`)).toEqual([b.one, b.two, b.three]);
    expect(await idsOf(`supplierId=${s.kochi}`)).toEqual([b.three]);
    expect(await idsOf("status=DRAFT,DISCARDED")).toEqual([b.two, b.three, b.four]);
    expect(await idsOf("status=VERIFIED")).toEqual([b.one]);
    expect(await idsOf("read=failed")).toEqual([b.two]);
    expect(await idsOf("read=done")).toEqual([b.one, b.three, b.four]);
    expect(await idsOf("read=reading")).toEqual([]);
    expect(await idsOf(`location=${shopId}`)).toEqual([b.two]);
    expect(await idsOf(`location=${shopId},${mainId}`)).toEqual([b.one, b.two]);
    expect(await idsOf(`verifiedBy=${uid.owner2}`)).toEqual([b.one]);
    expect((await agents.owner.get(`${API}?uploadedBy=${uid.owner2}`).expect(200)).body.total).toBe(0);
    expect(await idsOf("source=file")).toEqual([b.four]);
    expect(await idsOf("source=manual")).toEqual([b.one, b.two, b.three]);
  });

  it("filters by bill date, IST upload date and total", async () => {
    expect(await idsOf("billFrom=2026-05-01")).toEqual([b.two]);
    expect(await idsOf("billTo=2026-04-30")).toEqual([b.one]);
    expect(await idsOf("billFrom=2026-04-10&billTo=2026-05-20")).toEqual([b.one, b.two]);
    expect(await idsOf("from=2026-04-01&to=2026-04-30")).toEqual([b.one]);
    expect(await idsOf("upFrom=2026-01-01&upTo=2026-01-01")).toEqual([b.three]);
    expect(await idsOf("upTo=2025-12-31")).toEqual([]);
    expect(await idsOf("minTotal=100000")).toEqual([b.one]);
    expect(await idsOf("maxTotal=100000")).toEqual([b.two]);
    expect(await idsOf("minTotal=80000&maxTotal=80000")).toEqual([b.two]);
  });

  it("filters by product or variant, duplicate flag and year/month folder", async () => {
    expect(await idsOf("product=blanket")).toEqual([b.one]);
    expect(await idsOf("product=cot size")).toEqual([b.one]);
    expect(await idsOf("product=fleece")).toEqual([b.one]);
    expect(await idsOf(`variant=${variantId}`)).toEqual([b.one]);
    expect(await idsOf("duplicate=1")).toEqual([b.two]);
    expect(await idsOf("duplicate=0")).toEqual([b.one, b.three, b.four]);
    expect(await idsOf("year=2026&month=1")).toEqual([b.three]);
    expect(await idsOf("year=2026&month=4")).toEqual([b.one]);
    expect(await idsOf("year=2025")).toEqual([]);
    const thisMonth = new Date(Date.now() + 330 * 60_000);
    expect(await idsOf(`year=${thisMonth.getUTCFullYear()}&month=${thisMonth.getUTCMonth() + 1}`)).toContain(b.four);
  });

  it("combines filters and rejects bad values", async () => {
    expect(await idsOf(`supplier=${s.lotus}&status=DRAFT&duplicate=1&q=p7ba&read=failed&location=${shopId}`)).toEqual([b.two]);
    expect(await idsOf(`supplier=${s.lotus}&status=VERIFIED&duplicate=1`)).toEqual([]);
    expect(await idsOf("source=manual&year=2026&maxTotal=200000&billFrom=2026-01-01")).toEqual([b.one, b.two]);
    for (const bad of ["status=NOPE", "minTotal=-1", "month=4", "sort=price", "supplier=abc", "billFrom=2026-13-01", "duplicate=maybe"]) {
      expect((await agents.owner.get(`${API}?${bad}`)).status, bad).toBe(400);
    }
  });

  it("sorts by bill date, upload date, total, supplier and bill number", async () => {
    expect(await ids("sort=total&dir=asc")).toEqual([b.two, b.one, b.three, b.four]);
    expect(await ids("sort=total&dir=desc")).toEqual([b.one, b.two, b.four, b.three]);
    expect(await ids("sort=billDate&dir=desc")).toEqual([b.two, b.one, b.four, b.three]);
    expect(await ids("sort=billNumber&dir=asc")).toEqual([b.one, b.two, b.three, b.four]);
    expect(await ids("sort=supplier&dir=asc")).toEqual([b.three, b.one, b.two, b.four]);
    expect(await ids("sort=createdAt&dir=asc")).toEqual([b.three, b.one, b.two, b.four]);
    expect(await ids("")).toEqual([b.four, b.two, b.one, b.three]);
  });

  it("paginates", async () => {
    const one = await agents.owner.get(`${API}?uploadedBy=${uid.owner}&sort=billNumber&dir=asc&pageSize=3&page=1`).expect(200);
    const two = await agents.owner.get(`${API}?uploadedBy=${uid.owner}&sort=billNumber&dir=asc&pageSize=3&page=2`).expect(200);
    expect(one.body).toMatchObject({ total: 4, page: 1, pageSize: 3 });
    expect(one.body.items.map((x: { id: number }) => x.id)).toEqual([b.one, b.two, b.three]);
    expect(two.body.items.map((x: { id: number }) => x.id)).toEqual([b.four]);
    expect(one.body.items[0]).toMatchObject({ itemCount: 1, hasThumb: false, pageCount: 0, notes: "Kept for GST filing", verifiedBy: { id: uid.owner2 } });
    expect(one.body.items[0]).not.toHaveProperty("thumb");
    expect(two.body.items[0]).toMatchObject({ hasThumb: true, pageCount: 1 });
    expect((await agents.owner.get(`${API}?pageSize=101`)).status).toBe(400);
  });

  it("returns counts for the automatic folders", async () => {
    const { body } = await agents.owner.get(`${API}/archive`).expect(200);
    expect(body.suppliers).toEqual(expect.arrayContaining([{ id: s.lotus, name: "p7ba Lotus Baby Wear", count: 2 }, { id: s.kochi, name: "p7ba Kochi Toys", count: 1 }]));
    expect(body.locations).toEqual(expect.arrayContaining([{ id: shopId, name: "p7ba Shop", count: 1 }]));
    expect(body.uploaders).toEqual(expect.arrayContaining([{ id: uid.owner, name: "p7ba owner", count: 4 }]));
    expect(body.verifiers).toEqual(expect.arrayContaining([{ id: uid.owner2, name: "p7ba owner2", count: 1 }]));
    const y2026 = body.years.find((y: { year: number }) => y.year === 2026);
    expect(y2026.months.find((m: { month: number }) => m.month === 1).count).toBeGreaterThanOrEqual(1);
    expect(body.status.map((x: { status: string }) => x.status)).toEqual(expect.arrayContaining(["DRAFT", "VERIFIED", "DISCARDED"]));
    expect(body.total).toBeGreaterThanOrEqual(4);
  });

  it("keeps an owner's note on any bill", async () => {
    const res = await agents.owner.put(`${API}/${b.three}/notes`).send({ notes: "=HYPERLINK(\"http://x\")" }).expect(200);
    expect(res.body.bill.notes).toBe('=HYPERLINK("http://x")');
    expect((await agents.owner.put(`${API}/${b.three}/notes`).send({ notes: "x".repeat(2001) })).status).toBe(400);
    expect((await agents.owner.put(`${API}/999999999/notes`).send({ notes: "x" })).status).toBe(404);
  });

  it("records paid, partly paid and not paid, and lists bills due within 2 days", async () => {
    const ymd = (days: number) => new Date(Date.now() + 330 * 60_000 + days * 86_400_000).toISOString().slice(0, 10);
    const pay = (id: number, body: object) => agents.owner.put(`${API}/${id}/payment`).send(body);
    expect((await pay(b.one, { status: "PARTIAL", dueDate: ymd(5) })).status).toBe(400);
    expect((await pay(b.one, { status: "UNPAID" })).status).toBe(400);
    expect((await pay(b.one, { status: "PARTIAL", amountPaid: 150_000, dueDate: ymd(5) })).status).toBe(400);
    const partial = (await pay(b.one, { status: "PARTIAL", amountPaid: 50_000, dueDate: ymd(2) }).expect(200)).body.bill;
    expect([partial.paymentStatus, partial.amountPaid, partial.dueDate.slice(0, 10)]).toEqual(["PARTIAL", 50_000, ymd(2)]);
    await pay(b.two, { status: "UNPAID", dueDate: ymd(3) }).expect(200);
    await pay(b.three, { status: "UNPAID", dueDate: ymd(-1) }).expect(200);
    const due = async () => (await agents.owner.get(`${API}?due=1&q=P7BA`).expect(200)).body.items.map((x: { id: number }) => x.id);
    // b.two is 3 days out; b.three is discarded.
    expect(await due()).toEqual([b.one]);
    const paid = (await pay(b.one, { status: "PAID", amountPaid: 1, dueDate: ymd(1) }).expect(200)).body.bill;
    expect([paid.paymentStatus, paid.amountPaid, paid.dueDate]).toEqual(["PAID", null, null]);
    expect(await due()).toEqual([]);
    expect((await pay(999999999, { status: "PAID" })).status).toBe(404);
  });
});

describe("bill archive: CSV", () => {
  it("escapes cells and defuses spreadsheet formulas", () => {
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("-1+2")).toBe("'-1+2");
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(null)).toBe("");
  });

  it("exports the filtered, sorted list and audits it", async () => {
    const before = await prisma.auditLog.count({ where: { action: "purchase.export" } });
    const res = await agents.owner.get(`${API}/export.csv?uploadedBy=${uid.owner}&sort=billNumber&dir=asc&status=VERIFIED,DISCARDED`).expect(200);
    expect(res.headers["content-type"]).toMatch(/^text\/csv/);
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="purchase-bills-/);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    const lines = res.text.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toMatch(/^Bill ID,Bill number,Bill date,Supplier,GSTIN/);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(`${b.one},P7BA-001,2026-04-10,p7ba Lotus Baby Wear,32AAAPB7777B1Z1,`);
    expect(lines[1]).toContain(",VERIFIED,Done,1500.00,1,0,");
    expect(lines[2]).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(await prisma.auditLog.count({ where: { action: "purchase.export" } })).toBe(before + 1);
  });
});

describe("bill archive: ZIP download", () => {
  it("writes a ZIP that reads back", () => {
    const zip = new ZipWriter();
    const parts = [...zip.add("a/one.txt", Buffer.from("hello")), ...zip.add("b/zwei.txt", Buffer.from("മലയാളം"))];
    const files = unzip(Buffer.concat([...parts, zip.finish()]));
    expect(files.map((f) => [f.name, f.data.toString()])).toEqual([
      ["a/one.txt", "hello"],
      ["b/zwei.txt", "മലയാളം"],
    ]);
  });

  it("streams the selected bills' files to the owner", async () => {
    const res = await agents.owner.post(`${API}/download.zip`).send({ billIds: [b.four, b.one] }).buffer(true).parse(binary).expect(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    expect(res.headers["cache-control"]).toBe("private, no-store");
    const files = unzip(res.body as Buffer);
    expect(files).toHaveLength(1);
    expect(files[0].name).toMatch(new RegExp(`^Bill ${b.four}/page-1\\.webp$`));
    const stored = filesOf((await prisma.purchaseBill.findUniqueOrThrow({ where: { id: b.four } })).files)[0];
    expect(files[0].data.equals(await readBillFile(stored.key))).toBe(true);
  });

  it("refuses bills without files, bad bodies and downloads over the cap", async () => {
    expect((await agents.owner.post(`${API}/download.zip`).send({ billIds: [b.one] })).status).toBe(404);
    expect((await agents.owner.post(`${API}/download.zip`).send({ billIds: [] })).status).toBe(400);
    expect((await agents.owner.post(`${API}/download.zip`).send({ billIds: Array.from({ length: 201 }, (_, i) => i + 1) })).status).toBe(400);
    const bill = await prisma.purchaseBill.findUniqueOrThrow({ where: { id: b.four } });
    const [file] = filesOf(bill.files);
    await prisma.purchaseBill.update({ where: { id: b.four }, data: { files: [{ ...file, bytes: ZIP_MAX_BYTES + 1 }] } });
    try {
      const res = await agents.owner.post(`${API}/download.zip`).send({ billIds: [b.four] });
      expect(res.status).toBe(413);
      expect(res.headers["content-type"]).toMatch(/json/);
    } finally {
      await prisma.purchaseBill.update({ where: { id: b.four }, data: { files: bill.files ?? [] } });
    }
  });
});

describe("bill archive: thumbnails", () => {
  it("makes a small thumbnail at upload and serves it privately", async () => {
    const res = await agents.owner.get(`${API}/${b.four}/thumb`).buffer(true).parse(binary).expect(200);
    expect(res.headers["content-type"]).toBe("image/webp");
    expect(res.headers["cache-control"]).toBe("private, max-age=86400");
    const meta = await sharp(res.body as Buffer).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width).toBeLessThanOrEqual(360);
    expect(meta.height).toBeLessThanOrEqual(480);
    expect((await agents.owner.get(`${API}/${b.one}/thumb`)).status).toBe(404);
  });

  it("backfills thumbnails for bills that have none", async () => {
    const before = await prisma.purchaseBill.findUniqueOrThrow({ where: { id: b.four }, select: { thumb: true } });
    await prisma.purchaseBill.update({ where: { id: b.four }, data: { thumb: null } });
    await removeBillFiles([{ key: before.thumb! }]);
    expect(await backfillThumbnails({ ids: [b.four, b.one] })).toEqual({ checked: 1, made: 1 });
    const after = await prisma.purchaseBill.findUniqueOrThrow({ where: { id: b.four }, select: { thumb: true } });
    expect(after.thumb).toMatch(/^[0-9a-f-]{36}\.webp$/);
    expect(after.thumb).not.toBe(before.thumb);
    expect((await sharp(billFilePath(after.thumb!)).metadata()).width).toBeLessThanOrEqual(360);
    await agents.owner.get(`${API}/${b.four}/thumb`).expect(200);
  });
});
