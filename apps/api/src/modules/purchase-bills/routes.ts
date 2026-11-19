import { type RequestHandler, Router } from "express";
import multer from "multer";
import { audit } from "../../lib/audit.js";
import { prisma, keepDbContext, lostTestContext } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { filesOf, MAX_BILL_BYTES, MAX_BILL_FILES, readBillFile } from "./files.js";
import {
  archiveTree,
  billsCsv,
  billThumb,
  deleteFolder,
  fileBills,
  listBills,
  listFolders,
  saveFolder,
  setBillNotes,
  streamBillsZip,
} from "./archive.js";
import {
  billBody,
  billsQuery,
  discardBody,
  fileParam,
  folderBillsBody,
  folderBody,
  folderDeleteQuery,
  idParam,
  itemParam,
  notesBody,
  receiveBody,
  supplierBody,
  suppliersQuery,
  zipBody,
} from "./schema.js";
import {
  createBill,
  createManualBill,
  discardBill,
  getBill,
  listSuppliers,
  receiveOnBill,
  reextractBill,
  saveSupplier,
  undoReceived,
  updateBill,
  verifyBill,
} from "./service.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BILL_BYTES, files: MAX_BILL_FILES, fields: 5 },
}).array("files", MAX_BILL_FILES);

/** Runs multer and turns its errors into 4xx responses with a readable message. */
const receiveFiles: RequestHandler = (req, res, next) => {
  upload(req, res, keepDbContext((err: unknown) => {
    if (lostTestContext(res.locals)) return next(new HttpError(500, "Test mode was lost during the upload. Nothing was saved."));
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") return next(new HttpError(413, "Each page must be 15 MB or smaller"));
      if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") {
        return next(new HttpError(400, `Upload up to ${MAX_BILL_FILES} pages in the "files" field`));
      }
      return next(new HttpError(400, "Invalid upload"));
    }
    next(err);
  }));
};

/**
 * Purchase bills and suppliers, mounted at /api/admin/purchase-bills for DEVELOPER and OWNER only (see app.ts).
 * Bills are private business documents: their files are served only from here, never from /uploads.
 */
export const purchaseBillsRouter = Router();

purchaseBillsRouter.get("/suppliers", async (req, res) => {
  const { q } = suppliersQuery.parse(req.query);
  res.json({ items: await listSuppliers(q) });
});

purchaseBillsRouter.post("/suppliers", async (req, res) => {
  const supplier = await saveSupplier(supplierBody.parse(req.body));
  await audit(req, { action: "supplier.create", targetType: "supplier", targetId: supplier.id });
  res.status(201).json({ supplier });
});

purchaseBillsRouter.put("/suppliers/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const input = supplierBody.parse(req.body);
  const supplier = await saveSupplier(input, id);
  await audit(req, { action: "supplier.update", targetType: "supplier", targetId: id, fields: Object.keys(input) });
  res.json({ supplier });
});

purchaseBillsRouter.get("/", async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(await listBills(billsQuery.parse(req.query)));
});

/** Counts for the archive's automatic folders (supplier, year/month, status, location) and the custom folders. */
purchaseBillsRouter.get("/archive", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(await archiveTree());
});

/** The filtered list as CSV (same filters and sort as the list, up to CSV_MAX_ROWS). */
purchaseBillsRouter.get("/export.csv", async (req, res) => {
  const { csv, rows } = await billsCsv(billsQuery.parse(req.query));
  await audit(req, { action: "purchase.export", targetType: "purchase_bill", fields: ["csv", `rows:${rows}`] });
  res.set({
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="purchase-bills-${new Date().toISOString().slice(0, 10)}.csv"`,
    "Cache-Control": "private, no-store",
  });
  res.send(csv);
});

/** The selected bills' files as one ZIP, streamed. POST so the id list is a validated body, not a long URL. */
purchaseBillsRouter.post("/download.zip", async (req, res) => {
  const { billIds } = zipBody.parse(req.body);
  await audit(req, { action: "purchase.export", targetType: "purchase_bill", fields: ["zip", `bills:${billIds.length}`] });
  await streamBillsZip(billIds, res);
});

purchaseBillsRouter.get("/folders", async (_req, res) => {
  res.json({ items: await listFolders() });
});

purchaseBillsRouter.post("/folders", async (req, res) => {
  const folder = await saveFolder(folderBody.parse(req.body).name);
  await audit(req, { action: "purchase.folder_created", targetType: "bill_folder", targetId: folder.id, fields: ["name"] });
  res.status(201).json({ folder });
});

purchaseBillsRouter.put("/folders/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const folder = await saveFolder(folderBody.parse(req.body).name, id);
  await audit(req, { action: "purchase.folder_renamed", targetType: "bill_folder", targetId: id, fields: ["name"] });
  res.json({ folder });
});

purchaseBillsRouter.delete("/folders/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { removeBills } = folderDeleteQuery.parse(req.query);
  const result = await deleteFolder(id, removeBills ?? false);
  await audit(req, { action: "purchase.folder_deleted", targetType: "bill_folder", targetId: id, fields: result.removedFromFolder ? ["bills"] : [] });
  res.json(result);
});

/** Files bills into a folder, or takes them out with `remove: true`. */
purchaseBillsRouter.post("/folders/:id/bills", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { billIds, remove } = folderBillsBody.parse(req.body);
  const result = await fileBills(id, billIds, remove);
  await audit(req, { action: "purchase.bill_foldered", targetType: "bill_folder", targetId: id, fields: [remove ? "removed" : "added", `bills:${billIds.length}`] });
  res.json(result);
});

purchaseBillsRouter.post("/", receiveFiles, async (req, res) => {
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!files.length) throw new HttpError(400, "Choose a photo or PDF of the bill");
  const bill = await createBill(files, req.staff!.id);
  await audit(req, { action: "purchase.bill_uploaded", targetType: "purchase_bill", targetId: bill.id, fields: ["files"] });
  res.status(201).json({ bill });
});

purchaseBillsRouter.post("/manual", async (req, res) => {
  const bill = await createManualBill(req.staff!.id);
  await audit(req, { action: "purchase.bill_created_manual", targetType: "purchase_bill", targetId: bill.id, fields: [] });
  res.status(201).json({ bill });
});

purchaseBillsRouter.get("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.set("Cache-Control", "no-store");
  res.json({ bill: await getBill(id) });
});

purchaseBillsRouter.get("/:id/files/:index", async (req, res) => {
  const { id, index } = fileParam.parse(req.params);
  const bill = await prisma.purchaseBill.findUnique({ where: { id }, select: { files: true } });
  const file = bill ? filesOf(bill.files)[index] : undefined;
  if (!file) throw new HttpError(404, "File not found");
  const body = await readBillFile(file.key).catch(() => {
    throw new HttpError(404, "File not found");
  });
  res.set({
    "Content-Type": file.mime,
    "Cache-Control": "private, no-store",
    "Content-Disposition": `inline; filename="bill-${id}-${index + 1}.${file.mime === "application/pdf" ? "pdf" : "webp"}"`,
  });
  res.send(body);
});

/** First-page thumbnail for the archive grid. Private cache only: the browser may keep it, shared caches may not. */
purchaseBillsRouter.get("/:id/thumb", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const body = await billThumb(id);
  res.set({ "Content-Type": "image/webp", "Cache-Control": "private, max-age=86400" });
  res.send(body);
});

/** The owner's note on a bill; allowed in any status (a verified bill can still be annotated). */
purchaseBillsRouter.put("/:id/notes", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { notes } = notesBody.parse(req.body);
  await setBillNotes(id, notes);
  await audit(req, { action: "purchase.bill_updated", targetType: "purchase_bill", targetId: id, fields: ["notes"] });
  res.json({ bill: await getBill(id) });
});

purchaseBillsRouter.put("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const input = billBody.parse(req.body);
  await updateBill(id, input);
  await audit(req, { action: "purchase.bill_updated", targetType: "purchase_bill", targetId: id, fields: Object.keys(input) });
  res.json({ bill: await getBill(id) });
});

purchaseBillsRouter.post("/:id/extract", async (req, res) => {
  const { id } = idParam.parse(req.params);
  await reextractBill(id);
  await audit(req, { action: "purchase.bill_reread", targetType: "purchase_bill", targetId: id });
  res.status(202).json({ ok: true });
});

purchaseBillsRouter.post("/:id/verify", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const result = await verifyBill(id, req.staff!.id);
  await audit(req, { action: "purchase.bill_verified", targetType: "purchase_bill", targetId: id, fields: ["stock"] });
  res.json({ result, bill: await getBill(id) });
});

/** "Add products" on an open bill: creates or restocks a product and puts its pieces in stock at once. */
purchaseBillsRouter.post("/:id/receive", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const input = receiveBody.parse(req.body);
  const result = await receiveOnBill(id, input, req.staff!.id);
  if (result.created) await audit(req, { action: "product.create", targetType: "product", targetId: result.productId });
  await audit(req, { action: "purchase.bill_received", targetType: "purchase_bill", targetId: id, fields: ["stock", `product:${result.productId}`, `units:${result.units}`] });
  res.status(201).json({ result, bill: await getBill(id) });
});

/** Takes an added line back out of stock while the bill is open. */
purchaseBillsRouter.post("/:id/items/:itemId/undo", async (req, res) => {
  const { id, itemId } = itemParam.parse(req.params);
  const result = await undoReceived(id, itemId, req.staff!.id);
  await audit(req, { action: "purchase.bill_receive_undone", targetType: "purchase_bill", targetId: id, fields: ["stock", `item:${itemId}`] });
  res.json({ result, bill: await getBill(id) });
});

purchaseBillsRouter.post("/:id/discard", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { reason } = discardBody.parse(req.body);
  await discardBill(id, reason);
  await audit(req, { action: "purchase.bill_discarded", targetType: "purchase_bill", targetId: id, fields: ["reason"] });
  res.json({ bill: await getBill(id) });
});
