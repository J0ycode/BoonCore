import argon2 from "argon2";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { syncWebsiteStock } from "../../lib/stock.js";
import { loginIpLimiter } from "../admin/routes.js";
import { updateLocation } from "./service.js";

// Integration tests against the dev database. Every row created here is prefixed p4inv- / P4INV- and removed again.
const app = createApp();
const email = "p4inv-admin@boonbaby.test";
const password = "p4inv-correct-horse-battery";
const SLUG = "p4inv-product";
type Agent = ReturnType<typeof request.agent>;

let agent: Agent;
let mainId = 0;
let webId = 0;
let storeId = 0;
const v = { a: 0, b: 0 };

const levelOf = async (variantId: number, locationId: number) =>
  (await prisma.inventoryLevel.findUnique({ where: { variantId_locationId: { variantId, locationId } } }))?.quantity ?? 0;
const stockOf = async (id: number) => (await prisma.productVariant.findUniqueOrThrow({ where: { id } })).stock;

async function cleanup() {
  await prisma.stockTransfer.deleteMany({ where: { createdBy: { username: email } } });
  await prisma.stockMovement.deleteMany({ where: { variant: { product: { slug: SLUG } } } });
  await prisma.product.deleteMany({ where: { slug: SLUG } });
  await prisma.location.deleteMany({ where: { code: { startsWith: "P4INV" } } });
  await prisma.user.deleteMany({ where: { username: email } });
}

beforeAll(async () => {
  await cleanup();
  loginIpLimiter.reset();
  await prisma.user.create({ data: { username: email, name: "P4 Inventory", role: "OWNER", passwordHash: await argon2.hash(password) } });
  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "p4inv Test Bodysuit",
      slug: SLUG,
      description: "test",
      price: 10_000,
      mrp: 10_000,
      categoryId: category.id,
      variants: {
        create: [
          { sku: "p4inv-a", label: "A", price: 10_000, mrp: 10_000, sortOrder: 0 },
          { sku: "p4inv-b", label: "B", price: 10_000, mrp: 10_000, sortOrder: 1 },
        ],
      },
    },
    include: { variants: { orderBy: { sortOrder: "asc" } } },
  });
  [v.a, v.b] = product.variants.map((x) => x.id);
  mainId = (await prisma.location.findUniqueOrThrow({ where: { code: "MAIN" } })).id;
  webId = (await prisma.location.findUniqueOrThrow({ where: { code: "WEB" } })).id;
  agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username: email, password }).expect(200);
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("admin inventory", () => {
  it("rejects requests without a staff session", async () => {
    expect((await request(app).get("/api/admin/inventory/locations")).status).toBe(401);
  });

  it("creates and edits a location, and refuses a duplicate code", async () => {
    const body = { name: "p4inv Store", code: "p4inv-store", type: "STORE" };
    const created = await agent.post("/api/admin/inventory/locations").send(body).expect(201);
    expect(created.body).toMatchObject({ code: "P4INV-STORE", active: true });
    storeId = created.body.id;
    expect((await agent.post("/api/admin/inventory/locations").send(body)).status).toBe(409);
    const edited = await agent
      .put(`/api/admin/inventory/locations/${storeId}`)
      .send({ ...body, name: "p4inv Kochi Store", phone: "9876543210" })
      .expect(200);
    expect(edited.body).toMatchObject({ name: "p4inv Kochi Store", phone: "9876543210" });
    const list = await agent.get("/api/admin/inventory/locations").expect(200);
    expect(list.body.items.map((l: { id: number }) => l.id)).toEqual(expect.arrayContaining([mainId, storeId]));
  });

  it("sets a shop's bill prefix, keeps it when not sent, and refuses a bad or taken one", async () => {
    const body = { name: "p4inv Kochi Store", code: "P4INV-STORE", type: "STORE" };
    const set = await agent.put(`/api/admin/inventory/locations/${storeId}`).send({ ...body, billPrefix: " pfourb1 " }).expect(200);
    expect(set.body.billPrefix).toBe("PFOURB1");
    expect((await agent.put(`/api/admin/inventory/locations/${storeId}`).send(body).expect(200)).body.billPrefix).toBe("PFOURB1");
    expect((await agent.put(`/api/admin/inventory/locations/${storeId}`).send({ ...body, billPrefix: "P4-B1" })).status).toBe(400);
    const other = await agent.post("/api/admin/inventory/locations").send({ name: "p4inv Other", code: "p4inv-other", type: "STORE", billPrefix: "PFOURB1" });
    expect(other.status).toBe(409);
    expect(other.body.error).toMatch(/already uses the bill prefix PFOURB1/);
    expect((await agent.put(`/api/admin/inventory/locations/${storeId}`).send({ ...body, billPrefix: "" }).expect(200)).body.billPrefix).toBeNull();
  });

  it("refuses bill prefixes reserved for website orders, returns, invoices and older numbers", async () => {
    const body = { name: "p4inv Kochi Store", code: "P4INV-STORE", type: "STORE" };
    for (const billPrefix of ["bbw26", "POS", "POSR", "BB"]) {
      const res = await agent.put(`/api/admin/inventory/locations/${storeId}`).send({ ...body, billPrefix });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body.issues)).toMatch(/is reserved/);
    }
    // The service refuses them too, for callers that skip the request schema.
    await expect(updateLocation(storeId, { ...body, type: "STORE", address: null, phone: null, slug: undefined, billPrefix: "BBW27", active: true }))
      .rejects.toMatchObject({ status: 400, message: expect.stringMatching(/BBW27 is reserved/) });
    expect((await prisma.location.findUniqueOrThrow({ where: { id: storeId } })).billPrefix).toBeNull();
  });

  it("does not let the main store room be renamed", async () => {
    const res = await agent
      .put(`/api/admin/inventory/locations/${mainId}`)
      .send({ name: "Main Store Room", code: "MAIN2", type: "WAREHOUSE" });
    expect(res.status).toBe(409);
  });

  it("keeps the old website location out of use: no edits, adjustments or transfers", async () => {
    const web = { name: "Website", code: "WEB", type: "STORE" };
    expect((await agent.put(`/api/admin/inventory/locations/${webId}`).send(web)).status).toBe(409);
    const adjust = { locationId: webId, variantId: v.a, delta: 1, reason: "RECEIVE" };
    expect((await agent.post("/api/admin/inventory/adjust").send(adjust)).status).toBe(409);
    const transfer = { fromLocationId: mainId, toLocationId: webId, items: [{ variantId: v.a, qty: 1 }] };
    expect((await agent.post("/api/admin/inventory/transfers").send(transfer)).status).toBe(400);
  });

  it("refuses to create an ONLINE location", async () => {
    const res = await agent.post("/api/admin/inventory/locations").send({ name: "p4inv Web", code: "p4inv-web", type: "ONLINE" });
    expect(res.status).toBe(400);
  });

  it("adjusting MAIN updates the pooled website stock (minus the reserve) and writes a movement", async () => {
    await agent
      .post("/api/admin/inventory/adjust")
      .send({ locationId: mainId, variantId: v.a, delta: 10, reason: "RECEIVE", note: "p4inv delivery" })
      .expect(200);
    const set = await agent
      .post("/api/admin/inventory/adjust")
      .send({ locationId: mainId, variantId: v.a, setTo: 7, reason: "ADJUST" })
      .expect(200);
    expect(set.body.quantity).toBe(7);
    expect(await stockOf(v.a)).toBe(5);

    const log = await agent.get(`/api/admin/inventory/movements?variantId=${v.a}`).expect(200);
    expect(log.body.items.map((m: { delta: number; reason: string }) => [m.delta, m.reason])).toEqual([
      [-3, "ADJUST"],
      [10, "RECEIVE"],
    ]);
    expect(log.body.items[1].user.name).toBe("P4 Inventory");
  });

  it("keeps the reserve back for the shops, and a reserve of 0 sells everything online", async () => {
    await agent.post("/api/admin/inventory/adjust").send({ locationId: mainId, variantId: v.a, delta: 3, reason: "RECEIVE" }).expect(200);
    expect(await levelOf(v.a, mainId)).toBe(10);
    expect(await stockOf(v.a)).toBe(8);
    await prisma.$transaction(async (tx) => {
      await tx.product.update({ where: { slug: SLUG }, data: { websiteReserve: 0 } });
      await syncWebsiteStock(tx, [v.a]);
    });
    expect(await stockOf(v.a)).toBe(10);
    await prisma.$transaction(async (tx) => {
      await tx.product.update({ where: { slug: SLUG }, data: { websiteReserve: 2 } });
      await syncWebsiteStock(tx, [v.a]);
    });
    expect(await stockOf(v.a)).toBe(8);
  });

  it("rejects an adjustment below zero with 409 and leaves stock unchanged", async () => {
    const res = await agent
      .post("/api/admin/inventory/adjust")
      .send({ locationId: mainId, variantId: v.a, delta: -11, reason: "ADJUST" });
    expect(res.status).toBe(409);
    expect(await levelOf(v.a, mainId)).toBe(10);
    expect(await stockOf(v.a)).toBe(8);
  });

  it("validates the adjust body", async () => {
    const both = { locationId: mainId, variantId: v.a, delta: 1, setTo: 2, reason: "ADJUST" };
    expect((await agent.post("/api/admin/inventory/adjust").send(both)).status).toBe(400);
    const negativeReceive = { locationId: mainId, variantId: v.a, delta: -1, reason: "RECEIVE" };
    expect((await agent.post("/api/admin/inventory/adjust").send(negativeReceive)).status).toBe(400);
  });

  it("sends and receives a transfer, moving stock and writing movements", async () => {
    const created = await agent
      .post("/api/admin/inventory/transfers")
      .send({ fromLocationId: mainId, toLocationId: storeId, items: [{ variantId: v.a, qty: 4 }] })
      .expect(201);
    expect(created.body).toMatchObject({ status: "DRAFT" });
    expect(created.body.number).toMatch(/^TR-\d{6,}$/);
    const id = created.body.id;

    await agent.post(`/api/admin/inventory/transfers/${id}/send`).expect(200);
    expect(await levelOf(v.a, mainId)).toBe(6);
    // Stock in transit is at no location, so the website cannot sell it.
    expect(await stockOf(v.a)).toBe(4);
    expect((await agent.post(`/api/admin/inventory/transfers/${id}/send`)).status).toBe(409);

    const received = await agent.post(`/api/admin/inventory/transfers/${id}/receive`).expect(200);
    expect(received.body.status).toBe("RECEIVED");
    expect(await levelOf(v.a, storeId)).toBe(4);
    expect(await stockOf(v.a)).toBe(8);
    expect((await agent.post(`/api/admin/inventory/transfers/${id}/cancel`)).status).toBe(409);

    const moves = await prisma.stockMovement.findMany({ where: { refType: "transfer", refId: id }, orderBy: { id: "asc" } });
    expect(moves.map((m) => [m.locationId, m.delta, m.reason])).toEqual([
      [mainId, -4, "TRANSFER_OUT"],
      [storeId, 4, "TRANSFER_IN"],
    ]);
  });

  it("cancelling a SENT transfer returns stock to the source", async () => {
    const created = await agent
      .post("/api/admin/inventory/transfers")
      .send({ fromLocationId: storeId, toLocationId: mainId, items: [{ variantId: v.a, qty: 3 }] })
      .expect(201);
    const id = created.body.id;
    await agent.post(`/api/admin/inventory/transfers/${id}/send`).expect(200);
    expect(await levelOf(v.a, storeId)).toBe(1);

    const cancelled = await agent.post(`/api/admin/inventory/transfers/${id}/cancel`).expect(200);
    expect(cancelled.body.status).toBe("CANCELLED");
    expect(await levelOf(v.a, storeId)).toBe(4);
    expect(await levelOf(v.a, mainId)).toBe(6);
    expect((await agent.post(`/api/admin/inventory/transfers/${id}/receive`)).status).toBe(409);
  });

  it("refuses to send more than the source holds", async () => {
    const created = await agent
      .post("/api/admin/inventory/transfers")
      .send({ fromLocationId: mainId, toLocationId: storeId, items: [{ variantId: v.a, qty: 99 }] })
      .expect(201);
    expect((await agent.post(`/api/admin/inventory/transfers/${created.body.id}/send`)).status).toBe(409);
    expect((await agent.get(`/api/admin/inventory/transfers/${created.body.id}`)).body.status).toBe("DRAFT");
    expect(await levelOf(v.a, mainId)).toBe(6);
  });

  it("splits one source across several destinations, one transfer each, within source stock", async () => {
    const second = await prisma.location.create({ data: { code: "P4INV-S2", name: "P4INV Shop 2", type: "STORE" } });
    const body = (qtyA: number) => ({
      fromLocationId: mainId,
      destinations: [
        { toLocationId: storeId, items: [{ variantId: v.a, qty: qtyA }] },
        { toLocationId: second.id, items: [{ variantId: v.a, qty: 2 }] },
      ],
    });
    const search = await agent.get("/api/admin/inventory/variants").query({ q: "p4inv-a", locationId: mainId }).expect(200);
    expect(search.body.items.find((x: { id: number }) => x.id === v.a).available).toBe(6);

    // 5 + 2 is more than the 6 at the source, even though each line alone fits.
    const over = await agent.post("/api/admin/inventory/transfers").send(body(5));
    expect(over.status).toBe(409);
    expect(await prisma.stockTransfer.count({ where: { toLocationId: second.id } })).toBe(0);

    const created = await agent.post("/api/admin/inventory/transfers").send(body(4)).expect(201);
    expect(created.body).toHaveLength(2);
    expect(created.body.map((t: { toLocation: { id: number } }) => t.toLocation.id)).toEqual([storeId, second.id]);
    for (const t of created.body) await agent.post(`/api/admin/inventory/transfers/${t.id}/cancel`).expect(200);
    await prisma.stockTransfer.deleteMany({ where: { toLocationId: second.id } });
    await prisma.location.delete({ where: { id: second.id } });
  });

  it("a shop's stock counts towards the website once received", async () => {
    await agent.post("/api/admin/inventory/adjust").send({ locationId: mainId, variantId: v.a, delta: -5, reason: "ADJUST" }).expect(200);
    expect(await levelOf(v.a, mainId)).toBe(1);
    expect(await levelOf(v.a, storeId)).toBe(4);
    expect(await stockOf(v.a)).toBe(3);
  });

  it("lists low-stock rows and edits the threshold", async () => {
    await agent
      .post("/api/admin/inventory/adjust")
      .send({ locationId: mainId, variantId: v.b, delta: 10, reason: "RECEIVE" })
      .expect(200);
    const low = await agent.get("/api/admin/inventory/low-stock?q=p4inv").expect(200);
    const rows = low.body.items.map((r: { variant: { sku: string }; location: { id: number } }) => [r.variant.sku, r.location.id]);
    expect(rows).toEqual([["p4inv-a", mainId]]);
    expect(low.body).toMatchObject({ total: 1, page: 1, pageSize: 20 });

    const levelB = await prisma.inventoryLevel.findUniqueOrThrow({
      where: { variantId_locationId: { variantId: v.b, locationId: mainId } },
    });
    await agent.put(`/api/admin/inventory/levels/${levelB.id}/threshold`).send({ lowStockThreshold: 10 }).expect(200);
    const filtered = await agent.get(`/api/admin/inventory/levels?q=p4inv&locationId=${mainId}&lowStock=true`).expect(200);
    expect(filtered.body.items.map((r: { variant: { sku: string } }) => r.variant.sku)).toEqual(["p4inv-a", "p4inv-b"]);
  });
});
