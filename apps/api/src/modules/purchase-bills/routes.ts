import { type RequestHandler, Router } from "express";
import multer from "multer";
import { audit } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { filesOf, MAX_BILL_BYTES, MAX_BILL_FILES, readBillFile } from "./files.js";
import { billBody, billsQuery, discardBody, fileParam, idParam, supplierBody, suppliersQuery } from "./schema.js";
import {
  createBill,
  createManualBill,
  discardBill,
  getBill,
  listBills,
  listSuppliers,
  reextractBill,
  saveSupplier,
  updateBill,
  verifyBill,
} from "./service.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BILL_BYTES, files: MAX_BILL_FILES, fields: 5 },
}).array("files", MAX_BILL_FILES);

/** Runs multer and turns its errors into 4xx responses with a readable message. */
const receiveFiles: RequestHandler = (req, res, next) => {
  upload(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") return next(new HttpError(413, "Each page must be 15 MB or smaller"));
      if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") {
        return next(new HttpError(400, `Upload up to ${MAX_BILL_FILES} pages in the "files" field`));
      }
      return next(new HttpError(400, "Invalid upload"));
    }
    next(err);
  });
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
  res.json(await listBills(billsQuery.parse(req.query)));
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

purchaseBillsRouter.post("/:id/discard", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const { reason } = discardBody.parse(req.body);
  await discardBill(id, reason);
  await audit(req, { action: "purchase.bill_discarded", targetType: "purchase_bill", targetId: id, fields: ["reason"] });
  res.json({ bill: await getBill(id) });
});
