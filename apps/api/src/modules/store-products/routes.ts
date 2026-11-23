import { Router } from "express";
import { access, assertLocationAllowed, hasFullAccess } from "../../lib/access.js";
import { audit } from "../../lib/audit.js";
import { canSeeCost } from "../../lib/costPrice.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { submitBody, submitToWebsite } from "../admin-products/pipeline.js";
import { idParam, listQuery, productBody } from "../admin-products/schema.js";
import { categoryTree, createCategory, createProduct, getProduct, listProducts, updateProduct } from "../admin-products/service.js";
import { receiveStock, undoReceipt } from "./receive.js";
import { categoryBody, movementParam, receiveBody } from "./schema.js";
import { productStockSummary, stockAddedByProduct } from "./stock.js";

/**
 * Store system product master, mounted at /api/admin/store-products for the catalog roles (see app.ts).
 * The only place products, sizes, SKUs, barcodes and prices are created or changed.
 */
export const storeProductsRouter = Router();

/** Purchase prices are owner/developer only: from anyone else they are ignored, so the saved ones stay. */
function costInputFor<T extends { variants: { costPrice?: number | null }[] }>(role: string, input: T): T {
  if (canSeeCost(role)) return input;
  return { ...input, variants: input.variants.map(({ costPrice: _ignored, ...v }) => v) };
}

/** Stock per location for each product on the page, summed over its sizes. */
async function stockByLocation(productIds: number[]) {
  const rows = await prisma.inventoryLevel.findMany({
    where: { variant: { productId: { in: productIds } } },
    select: { locationId: true, quantity: true, variant: { select: { productId: true } } },
  });
  const out = new Map<number, Map<number, number>>();
  for (const r of rows) {
    const perLocation = out.get(r.variant.productId) ?? new Map<number, number>();
    perLocation.set(r.locationId, (perLocation.get(r.locationId) ?? 0) + r.quantity);
    out.set(r.variant.productId, perLocation);
  }
  return out;
}

storeProductsRouter.get("/", async (req, res) => {
  const page = await listProducts(listQuery.parse(req.query));
  const [stock, added, locations] = await Promise.all([
    stockByLocation(page.items.map((p) => p.id)),
    stockAddedByProduct(page.items.map((p) => p.id)),
    prisma.location.findMany({ where: { active: true }, orderBy: { id: "asc" }, select: { id: true, name: true, code: true } }),
  ]);
  const items = page.items.map((p) => ({
    ...p,
    stockAdded: added.get(p.id) ?? 0,
    stock: locations.map((l) => ({ locationId: l.id, code: l.code, name: l.name, qty: stock.get(p.id)?.get(l.id) ?? 0 })),
  }));
  res.json({ ...page, items });
});

storeProductsRouter.get("/categories", async (_req, res) => {
  res.json({ categories: await categoryTree() });
});

/** Add product's category picker: a new top-level category from just its name. */
storeProductsRouter.post("/categories", async (req, res) => {
  const category = await createCategory(categoryBody.parse(req.body).name);
  await audit(req, { action: "category.create", targetType: "category", targetId: category.id });
  res.status(201).json({ category });
});

/** Suppliers named on products, for the list filter. Names only: purchase bill data stays owner/developer. */
storeProductsRouter.get("/suppliers", async (_req, res) => {
  const suppliers = await prisma.supplier.findMany({ where: { products: { some: {} } }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  res.json({ suppliers });
});

storeProductsRouter.post("/send-to-website", async (req, res) => {
  const result = await submitToWebsite(submitBody.parse(req.body), req.staff!.id);
  for (const id of result.submitted) await audit(req, { action: "website.submit", targetType: "product", targetId: id });
  res.status(201).json(result);
});

/** Add product: create or restock a product and put its pieces into a shop or the store room at once. */
storeProductsRouter.post("/receive", async (req, res) => {
  const input = receiveBody.parse(req.body);
  const staff = req.staff!;
  // Purchase bills are owner/developer only, so only they can link one.
  if (input.billId && !hasFullAccess(staff.role)) throw new HttpError(403, "Only the owner can link a purchase bill");
  await assertLocationAllowed(staff, input.locationId, "inventory");
  const result = await receiveStock(input, staff.id, canSeeCost(staff.role));
  if (result.created) await audit(req, { action: "product.create", targetType: "product", targetId: result.productId });
  await audit(req, {
    action: "stock.received",
    targetType: "product",
    targetId: result.productId,
    fields: [`location:${result.location.id}`, `units:${result.units}`, ...(result.billId ? [`bill:${result.billId}`] : [])],
  });
  res.status(201).json({ result });
});

/** Takes one Add product entry back out of stock (refused once its pieces were sold or moved). */
storeProductsRouter.post("/receive/:movementId/undo", async (req, res) => {
  const { movementId } = movementParam.parse(req.params);
  const result = await undoReceipt(movementId, req.staff!);
  await audit(req, { action: "stock.receipt_undone", targetType: "product", targetId: result.productId, fields: [`movement:${movementId}`] });
  res.json({ result });
});

storeProductsRouter.get("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json({ product: await getProduct(id) });
});

storeProductsRouter.get("/:id/stock-summary", async (req, res) => {
  const { id } = idParam.parse(req.params);
  await getProduct(id);
  res.json(await productStockSummary(id, (access.full as readonly string[]).includes(req.staff!.role)));
});

storeProductsRouter.post("/", async (req, res) => {
  const product = await createProduct(costInputFor(req.staff!.role, productBody.parse(req.body)));
  await audit(req, { action: "product.create", targetType: "product", targetId: product.id });
  res.status(201).json({ product });
});

storeProductsRouter.put("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const input = costInputFor(req.staff!.role, productBody.parse(req.body));
  const product = await updateProduct(id, input);
  await audit(req, { action: "product.update", targetType: "product", targetId: id, fields: Object.keys(input) });
  res.json({ product });
});
