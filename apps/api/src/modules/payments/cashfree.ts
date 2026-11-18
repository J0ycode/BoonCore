import { isTestMode } from "../../lib/prisma.js";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cashfreeConfig, type CashfreeConfig } from "../../lib/config.js";
import { HttpError } from "../../middleware/error.js";

/** Webhooks older than this (or this far in the future) are rejected as stale. */
export const WEBHOOK_TOLERANCE_MS = 10 * 60_000;
/** Cashfree rejects order_expiry_time unless it is more than 15 minutes ahead, so stock holds are at least this long. */
export const MIN_ORDER_EXPIRY_MINUTES = 16;

export function requireCashfree(): CashfreeConfig {
  if (isTestMode()) throw new HttpError(403, "Test mode: payments and refunds through Cashfree are switched off.");
  const cf = cashfreeConfig();
  if (!cf) throw new HttpError(503, "Payments not configured");
  return cf;
}

export type CreateOrderInput = {
  orderId: string;
  amountPaise: number;
  expiresAt: Date;
  customer: { id: number; name: string; phone: string; email: string | null };
};

export type CashfreeOrder = { order_id: string; order_status: string; order_amount: number; payment_session_id?: string };

export class CashfreeError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const rupees = (paise: number) => Number((paise / 100).toFixed(2));

async function call(cf: CashfreeConfig, method: "GET" | "POST", path: string, body?: unknown): Promise<CashfreeOrder> {
  const res = await fetch(`${cf.baseUrl}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      "x-api-version": cf.apiVersion,
      "x-client-id": cf.appId,
      "x-client-secret": cf.secretKey,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => null)) as (CashfreeOrder & { message?: string; code?: string }) | null;
  if (!res.ok || !json) {
    throw new CashfreeError(res.status, `Cashfree ${method} ${path} failed: ${res.status} ${json?.code ?? ""} ${json?.message ?? ""}`.trim());
  }
  return json;
}

/** The HTTP calls are grouped on one object so tests can replace them with vi.spyOn. */
export const cashfreeApi = {
  async createOrder(input: CreateOrderInput): Promise<CashfreeOrder> {
    const cf = requireCashfree();
    const { customer } = input;
    const returnUrl = `${cf.shopUrl}/checkout/return?order_id=${encodeURIComponent(input.orderId)}`;
    return call(cf, "POST", "/orders", {
      order_id: input.orderId,
      order_amount: rupees(input.amountPaise),
      order_currency: "INR",
      order_expiry_time: input.expiresAt.toISOString(),
      customer_details: {
        customer_id: `cust${customer.id}`,
        customer_phone: customer.phone.slice(-10),
        ...(customer.name.trim().length >= 3 ? { customer_name: customer.name.trim().slice(0, 100) } : {}),
        ...(customer.email ? { customer_email: customer.email } : {}),
      },
      order_meta: {
        return_url: returnUrl,
        // Cashfree requires https for notify_url; locally the dashboard webhook or the status fallback is used.
        ...(cf.apiPublicUrl?.startsWith("https://") ? { notify_url: `${cf.apiPublicUrl}/api/payments/cashfree/webhook` } : {}),
      },
    });
  },

  async getOrder(orderId: string): Promise<CashfreeOrder> {
    return call(requireCashfree(), "GET", `/orders/${encodeURIComponent(orderId)}`);
  },
};

export function signWebhook(timestamp: string, rawBody: string, secretKey: string) {
  return createHmac("sha256", secretKey).update(timestamp + rawBody).digest("base64");
}

/** Cashfree signs base64(HMAC-SHA256(timestamp + rawBody, secretKey)). */
export function verifyWebhookSignature(
  rawBody: string,
  signature: string | undefined,
  timestamp: string | undefined,
  secretKey: string,
  now = Date.now(),
): boolean {
  if (!signature || !timestamp || !/^\d{10,13}$/.test(timestamp)) return false;
  const tsMs = timestamp.length === 13 ? Number(timestamp) : Number(timestamp) * 1000;
  if (Math.abs(now - tsMs) > WEBHOOK_TOLERANCE_MS) return false;
  const expected = Buffer.from(signWebhook(timestamp, rawBody, secretKey));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
