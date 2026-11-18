import { Router } from "express";
import { audit } from "../../lib/audit.js";
import { canSeeCost } from "../../lib/costPrice.js";
import { idParam } from "../../lib/validators.js";
import { commitImport, getImport, importResultCsv, listImports } from "./commit.js";
import { commitBody, historyQuery, previewBody } from "./schema.js";
import { previewImport } from "./service.js";

/**
 * Store app "Import stock", mounted at /api/admin/stock-imports for the catalog roles (see app.ts). The store app
 * parses the sheet and sends its rows as JSON; nothing is written until POST /.
 */
export const stockImportsRouter = Router();

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

stockImportsRouter.get("/", async (req, res) => {
  const { page, pageSize } = historyQuery.parse(req.query);
  res.json(await listImports(page, pageSize));
});

stockImportsRouter.post("/preview", async (req, res) => {
  const { rows, locationId, mode, updateCost, defaultParentId } = previewBody.parse(req.body);
  const withCost = canSeeCost(req.staff!.role);
  res.json(await previewImport(rows, locationId, { mode, withCost, updateCost: withCost && updateCost, defaultParentId }));
});

stockImportsRouter.post("/", async (req, res) => {
  const input = commitBody.parse(req.body);
  const { run, location, finishedNow } = await commitImport({ ...input, withCost: canSeeCost(req.staff!.role), userId: req.staff!.id });
  const phrase = `imported ${plural(run.newProducts, "product")}, ${plural(run.newSizes, "size")}, ${plural(run.pieces, "piece")} into ${location.name}`;
  if (finishedNow) {
    res.locals.activityDetail = phrase;
    await audit(req, {
      action: "stock.import",
      targetType: "stock_import",
      targetId: run.id,
      fields: [`products:${run.newProducts}`, `sizes:${run.newSizes}`, `matched:${run.matched}`, `pieces:${run.pieces}`, `location:${location.code}`],
    });
  } else {
    res.locals.activityDetail = `re-sent import ${run.id} (already done, nothing added twice)`;
  }
  res.status(finishedNow ? 201 : 200).json({ import: run, replayed: !finishedNow, summary: phrase.charAt(0).toUpperCase() + phrase.slice(1) });
});

stockImportsRouter.get("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.json({ import: await getImport(id) });
});

stockImportsRouter.get("/:id/result.csv", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const csv = await importResultCsv(id, canSeeCost(req.staff!.role));
  res.set("Content-Type", "text/csv; charset=utf-8");
  res.set("Content-Disposition", `attachment; filename="stock-import-${id}-result.csv"`);
  res.set("Cache-Control", "no-store");
  // BOM so Excel reads the rupee sign and Indian names as UTF-8.
  res.send(`﻿${csv}`);
});
