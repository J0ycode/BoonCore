import { Router } from "express";
import { invoicePdf } from "./invoice.js";
import { listQuery, messageParams, noteBody, orderNoParam, statusBody } from "./schema.js";
import { changeStatus, ensureInvoice, getOrder, listOrders, logMessage, messageFor, updateNote } from "./service.js";

/** Mounted at /api/admin/orders behind requireStaff (see app.ts). Contract: docs/contracts/phase4-5.md. */
export const adminOrdersRouter = Router();

adminOrdersRouter.get("/", async (req, res) => {
  res.json(await listOrders(listQuery.parse(req.query)));
});

adminOrdersRouter.get("/:orderNo", async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  res.json({ order: await getOrder(orderNo) });
});

adminOrdersRouter.post("/:orderNo/status", async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  res.json({ order: await changeStatus(orderNo, statusBody.parse(req.body), req.staff!.id) });
});

adminOrdersRouter.patch("/:orderNo/note", async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  const { note } = noteBody.parse(req.body);
  await updateNote(orderNo, note);
  res.status(204).end();
});

adminOrdersRouter.get("/:orderNo/message/:key", async (req, res) => {
  const { orderNo, key } = messageParams.parse(req.params);
  res.json(await messageFor(orderNo, key));
});

adminOrdersRouter.post("/:orderNo/message/:key/log", async (req, res) => {
  const { orderNo, key } = messageParams.parse(req.params);
  res.status(201).json({ log: await logMessage(orderNo, key, req.staff!.id) });
});

adminOrdersRouter.post("/:orderNo/invoice", async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  const { invoice, created } = await ensureInvoice(orderNo);
  res.status(created ? 201 : 200).json({ invoice });
});

adminOrdersRouter.get("/:orderNo/invoice.pdf", async (req, res) => {
  const { orderNo } = orderNoParam.parse(req.params);
  const { number, pdf } = await invoicePdf(orderNo);
  res
    .type("application/pdf")
    .set("Content-Disposition", `attachment; filename="${number}.pdf"`)
    .set("Cache-Control", "private, no-store")
    .send(pdf);
});
