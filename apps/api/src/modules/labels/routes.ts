import { Router } from "express";
import { access } from "../../lib/access.js";
import { audit } from "../../lib/audit.js";
import { requireRole } from "../../lib/auth.js";
import { idParam } from "../../lib/validators.js";
import { itemsQuery, labelLayout, savedLabelBatch, searchQuery } from "./schema.js";
import { billLabelLines, deleteLabelBatch, getLabelBatch, importLabelLines, getLabelLayout, listLabelBatches, saveLabelBatch, labelItems, recentLabelItems, regenerateBarcode, resetLabelLayout, saveLabelLayout, searchLabelItems } from "./service.js";

/** Barcode labels, mounted at /api/admin/labels for the catalog roles (see app.ts). Layout changes are owner/developer only. */
export const labelsRouter = Router();

labelsRouter.get("/layout", async (_req, res) => {
  res.json(await getLabelLayout());
});

labelsRouter.put("/layout", requireRole(...access.full), async (req, res) => {
  const result = await saveLabelLayout(labelLayout.parse(req.body));
  await audit(req, { action: "labels.layout", targetType: "setting", targetId: "labelLayout", fields: Object.keys(result.layout) });
  res.json(result);
});

labelsRouter.delete("/layout", requireRole(...access.full), async (req, res) => {
  const result = await resetLabelLayout();
  await audit(req, { action: "labels.layout.reset", targetType: "setting", targetId: "labelLayout" });
  res.json(result);
});

labelsRouter.get("/items", async (req, res) => {
  const { variantIds, locationId } = itemsQuery.parse(req.query);
  res.json(await labelItems(variantIds, locationId));
});

labelsRouter.get("/search", async (req, res) => {
  const { q, recent } = searchQuery.parse(req.query);
  const { locationId } = itemsQuery.pick({ locationId: true }).parse(req.query);
  res.json(recent ? await recentLabelItems(recent, locationId) : await searchLabelItems(q!, locationId));
});

// Purchase bills are owner/developer only, so their label prefill is too.
labelsRouter.get("/purchase-bills/:id", requireRole(...access.full), async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json(await billLabelLines(id));
});

labelsRouter.get("/stock-imports/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json(await importLabelLines(id));
});

labelsRouter.post("/variants/:id/barcode", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const result = await regenerateBarcode(id);
  await audit(req, { action: "variant.barcode.regenerate", targetType: "variant", targetId: id });
  res.json(result);
});

// Label lists saved to print later (kept 48 hours). Shared by everyone who prints labels, like the label setup.
labelsRouter.get("/saved", async (_req, res) => {
  res.json(await listLabelBatches());
});

labelsRouter.post("/saved", async (req, res) => {
  const batch = await saveLabelBatch(savedLabelBatch.parse(req.body), req.staff!);
  await audit(req, { action: "labels.saved.create", targetType: "savedLabelBatch", targetId: batch.id });
  res.status(201).json({ batch });
});

labelsRouter.get("/saved/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json(await getLabelBatch(id));
});

labelsRouter.delete("/saved/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  await deleteLabelBatch(id, req.staff!);
  await audit(req, { action: "labels.saved.delete", targetType: "savedLabelBatch", targetId: id });
  res.status(204).end();
});
