import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../../lib/prisma.js";
import { IN_TRANSIT_ROW, stockValue } from "./reports.js";

const SLUG = "stval-test-bodysuit";
const USER = "stval-test-owner";
let shopId = 0;
let mainId = 0;
let userId = 0;
const v = { a: 0, b: 0 };

async function cleanup() {
  await prisma.stockTransfer.deleteMany({ where: { createdBy: { username: USER } } });
  await prisma.inventoryLevel.deleteMany({ where: { variant: { product: { slug: SLUG } } } });
  await prisma.product.deleteMany({ where: { slug: SLUG } });
  await prisma.location.deleteMany({ where: { code: "STVAL-A" } });
  await prisma.user.deleteMany({ where: { username: USER } });
}

const transitRow = async () => (await stockValue()).locations.find((l) => l.code === IN_TRANSIT_ROW.code);

beforeAll(async () => {
  await cleanup();
  userId = (await prisma.user.create({ data: { username: USER, name: "Stock value", role: "OWNER", passwordHash: "x" } })).id;
  const category = await prisma.category.findFirstOrThrow();
  const product = await prisma.product.create({
    data: {
      name: "Stock value test bodysuit",
      slug: SLUG,
      description: "test",
      price: 10_000,
      mrp: 12_000,
      categoryId: category.id,
      variants: {
        create: [
          { sku: "stval-a", label: "A", price: 10_000, mrp: 12_000, costPrice: 6_000, sortOrder: 0 },
          { sku: "stval-b", label: "B", price: 20_000, mrp: 25_000, sortOrder: 1 },
        ],
      },
    },
    include: { variants: { orderBy: { sortOrder: "asc" } } },
  });
  [v.a, v.b] = product.variants.map((x) => x.id);
  shopId = (await prisma.location.create({ data: { name: "Stock value shop", code: "STVAL-A", type: "STORE" } })).id;
  mainId = (await prisma.location.findUniqueOrThrow({ where: { code: "MAIN" } })).id;
});
afterAll(cleanup);

describe("stock value report", () => {
  it("counts a level below zero as zero instead of subtracting it from the shop's other stock", async () => {
    await prisma.inventoryLevel.createMany({
      data: [
        { variantId: v.a, locationId: shopId, quantity: 3 },
        { variantId: v.b, locationId: shopId, quantity: -2 },
      ],
    });
    const shop = (await stockValue()).locations.find((l) => l.locationId === shopId);
    expect(shop).toMatchObject({ units: 3, value: 30_000, mrpValue: 36_000, costValue: 18_000, costedUnits: 3 });
  });

  it("includes stock in sent, not yet received transfers once, in an In transit row", async () => {
    const before = (await transitRow()) ?? { units: 0, value: 0, mrpValue: 0, costValue: 0, costedUnits: 0 };
    await prisma.stockTransfer.create({
      data: {
        number: `STVAL-${Date.now()}`,
        fromLocationId: mainId,
        toLocationId: shopId,
        status: "SENT",
        sentAt: new Date(),
        createdById: userId,
        items: { create: [{ variantId: v.a, qty: 4 }, { variantId: v.b, qty: 1 }] },
      },
    });
    const after = await transitRow();
    expect(after).toMatchObject({ locationId: IN_TRANSIT_ROW.locationId, name: IN_TRANSIT_ROW.name });
    expect(after!.units - before.units).toBe(5);
    expect(after!.value - before.value).toBe(60_000);
    expect(after!.mrpValue - before.mrpValue).toBe(73_000);
    expect(after!.costValue - before.costValue).toBe(24_000);
    expect(after!.costedUnits - before.costedUnits).toBe(4);
  });
});
