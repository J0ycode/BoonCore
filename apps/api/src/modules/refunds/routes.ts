import { Router } from "express";
import { z } from "zod";
import { audit } from "../../lib/audit.js";
import { idParam } from "../../lib/validators.js";
import { createManualRefund, listRefundTasks, markRefundDone } from "./service.js";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((s) => s || undefined);

const listQuery = z.object({
  status: z.enum(["TODO", "DONE"]).default("TODO"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const createBody = z.object({
  orderNo: z.string().trim().min(1).max(40),
  amount: z.number().int().positive().max(100_000_000),
  reason: z.string().trim().min(1, "Reason is required").max(500),
});

const doneBody = z.object({
  method: z.enum(["CASHFREE", "UPI", "BANK", "CASH"]),
  reference: optionalText(120),
  note: optionalText(500),
});

const METHOD_LABEL: Record<string, string> = { CASHFREE: "Cashfree dashboard", UPI: "UPI", BANK: "bank transfer", CASH: "cash" };
const rupees = (paise: number) => `Rs. ${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/**
 * Mounted at /api/admin/refunds behind requireStaff and the full-access roles (DEVELOPER, OWNER). Refunds are manual:
 * the owner pays in the Cashfree dashboard (or by UPI, bank or cash) and records it here. No gateway refund API is called.
 */
export const refundsRouter = Router();

refundsRouter.get("/", async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  res.json(await listRefundTasks(listQuery.parse(req.query)));
});

/** A return or refund accepted on an online order. */
refundsRouter.post("/", async (req, res) => {
  const body = createBody.parse(req.body);
  const task = await createManualRefund(body, req.staff!.id);
  await audit(req, { action: "refund.created", targetType: "RefundTask", targetId: task.id, fields: ["orderNo", "amount", "reason"] });
  res.locals.activityDetail = `${rupees(task.amount)} for order ${task.order.orderNo}`;
  res.status(201).json({ task });
});

refundsRouter.post("/:id/done", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const task = await markRefundDone(id, doneBody.parse(req.body), req.staff!.id);
  await audit(req, { action: "refund.done", targetType: "RefundTask", targetId: id, fields: ["method", "reference", "note"] });
  res.locals.activityDetail = `${METHOD_LABEL[task.method!]} for order ${task.order.orderNo}`;
  res.json({ task });
});
