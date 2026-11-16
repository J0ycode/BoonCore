import { createHash } from "node:crypto";
import express, { Router } from "express";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { cashfreeConfig } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { markOrderPaid, sendOrderConfirmation } from "../orders/service.js";
import { logSystemActivity } from "../activity/log.js";
import { notifyInBackground, notifyOrderPaid } from "../security/notify.js";
import { notifyOrderPicks } from "../stock-requests/notify.js";
import { verifyWebhookSignature } from "./cashfree.js";

const paymentEvent = z.object({
  type: z.string(),
  data: z.object({
    order: z.object({ order_id: z.string(), order_amount: z.number() }),
    payment: z
      .object({ cf_payment_id: z.union([z.string(), z.number()]).optional(), payment_status: z.string().optional() })
      .optional(),
  }),
});

export const paymentsRouter = Router();

// Signature covers the exact bytes, so this route reads the raw body instead of the JSON parser.
paymentsRouter.post("/cashfree/webhook", express.raw({ type: "*/*", limit: "1mb" }), async (req, res) => {
  const cf = cashfreeConfig();
  if (!cf) throw new HttpError(503, "Payments not configured");
  const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  if (!verifyWebhookSignature(raw, req.get("x-webhook-signature"), req.get("x-webhook-timestamp"), cf.secretKey)) {
    throw new HttpError(401, "Invalid signature");
  }

  let json: Prisma.InputJsonValue;
  try {
    json = JSON.parse(raw) as Prisma.InputJsonValue;
  } catch {
    throw new HttpError(400, "Invalid payload");
  }
  const eventKey = req.get("x-idempotency-header") || createHash("sha256").update(raw).digest("hex");
  const parsed = paymentEvent.safeParse(json);

  const result = await prisma.$transaction(async (tx) => {
    const { count } = await tx.processedWebhook.createMany({
      data: [{ provider: "CASHFREE", eventKey }],
      skipDuplicates: true,
    });
    if (count === 0) return "duplicate";
    // Unknown event shapes are acknowledged so Cashfree stops retrying them.
    if (!parsed.success) return "ignored";
    const { type, data } = parsed.data;
    const providerOrderId = data.order.order_id;
    if (type === "PAYMENT_SUCCESS_WEBHOOK" && data.payment?.payment_status === "SUCCESS") {
      const paymentId = data.payment.cf_payment_id === undefined ? null : String(data.payment.cf_payment_id);
      return markOrderPaid(tx, providerOrderId, Math.round(data.order.order_amount * 100), paymentId, json);
    }
    // Failed or dropped attempts: keep the order pending so the customer can retry until it expires.
    await tx.payment.updateMany({ where: { providerOrderId, status: "PENDING" }, data: { rawWebhook: json } });
    return "recorded";
  });

  if (parsed.success && result !== "duplicate" && result !== "ignored") {
    const orderNo = parsed.data.data.order.order_id;
    const paid = parsed.data.type === "PAYMENT_SUCCESS_WEBHOOK" && parsed.data.data.payment?.payment_status === "SUCCESS";
    logSystemActivity({
      category: "payments",
      route: "/api/payments/cashfree/webhook",
      method: "WEBHOOK",
      targetType: "Order",
      targetId: orderNo,
      status: result === "mismatch" || result === "unknown" ? 409 : paid ? 200 : 402,
      severity: result === "mismatch" ? "SECURITY" : "INFO",
      summary: paid
        ? `Cashfree reported payment success for ${orderNo} (${result})`
        : `Cashfree reported a failed or dropped payment for ${orderNo}`,
    });
  }
  if (result === "paid" && parsed.success) {
    const orderNo = parsed.data.data.order.order_id;
    notifyInBackground(() => notifyOrderPaid(orderNo));
    notifyInBackground(() => notifyOrderPicks(orderNo));
    await sendOrderConfirmation(orderNo);
  }
  res.json({ ok: true });
});
