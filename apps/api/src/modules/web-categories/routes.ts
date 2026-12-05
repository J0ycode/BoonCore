import { Router } from "express";
import { audit } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { assignBody, createBody, idParam, renameBody, reorderBody, unplacedQuery } from "./schema.js";
import { countUnplaced, createSub, deleteSub, renameCategory, reorderSubs, setProductsWebCategory, unplacedProducts, webTree } from "./service.js";

/** Mounted at /api/admin/web-categories behind requireStaff and the catalog roles (see app.ts). */
export const webCategoriesRouter = Router();

webCategoriesRouter.get("/", async (_req, res) => {
  res.json({ categories: await webTree() });
});

webCategoriesRouter.post("/", async (req, res) => {
  const { name, parentId } = createBody.parse(req.body);
  const category = await prisma.$transaction((tx) => createSub(tx, name, parentId));
  await audit(req, { action: "web_category.create", targetType: "WebCategory", targetId: String(category.id) });
  res.status(201).json({ category });
});

webCategoriesRouter.post("/reorder", async (req, res) => {
  const { parentId, ids } = reorderBody.parse(req.body);
  await reorderSubs(parentId, ids);
  await audit(req, { action: "web_category.reorder", targetType: "WebCategory", targetId: String(parentId) });
  res.json({ ok: true });
});

webCategoriesRouter.get("/unplaced", async (req, res) => {
  res.json(await unplacedProducts(unplacedQuery.parse(req.query)));
});

webCategoriesRouter.get("/unplaced/count", async (_req, res) => {
  res.json({ count: await countUnplaced() });
});

webCategoriesRouter.post("/assign", async (req, res) => {
  const { productIds, websiteCategoryId } = assignBody.parse(req.body);
  const updated = await setProductsWebCategory(productIds, websiteCategoryId);
  await audit(req, { action: "web_category.assign", targetType: "WebCategory", targetId: String(websiteCategoryId), fields: ["websiteCategoryId"] });
  res.json({ updated });
});

webCategoriesRouter.patch("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { name } = renameBody.parse(req.body);
  const category = await renameCategory(id, name);
  await audit(req, { action: "web_category.rename", targetType: "WebCategory", targetId: String(id) });
  res.json({ category });
});

webCategoriesRouter.delete("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  await deleteSub(id);
  await audit(req, { action: "web_category.delete", targetType: "WebCategory", targetId: String(id) });
  res.status(204).end();
});
