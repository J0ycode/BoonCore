import { Router } from "express";
import { z } from "zod";
import { RateLimiter } from "../../lib/rateLimit.js";
import { idParam, indianPhone } from "../../lib/validators.js";
import { HttpError } from "../../middleware/error.js";
import { createRequest, productRequests, requestSummary } from "./service.js";

/** Per IP and per contact: stops anyone filling the table or spamming one inbox. */
export const backInStockIpLimiter = new RateLimiter(10, 60 * 60_000);
export const backInStockContactLimiter = new RateLimiter(5, 24 * 60 * 60_000);

const requestBody = z
  .object({
    variantId: z.number().int().positive(),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(200)
      .optional()
      .transform((s) => s || undefined)
      .pipe(z.email("Enter a valid email address").optional()),
    phone: z
      .string()
      .trim()
      .max(20)
      .optional()
      .transform((s) => s || undefined)
      .pipe(indianPhone.optional()),
  })
  .refine((b) => b.email || b.phone, { message: "Enter your phone number or email", path: ["phone"] });

/** Public: "Notify me" on a sold-out size. No sign-in needed. */
export const backInStockRouter = Router();

backInStockRouter.post("/back-in-stock", async (req, res) => {
  backInStockIpLimiter.consume(req.ip ?? "unknown");
  const body = requestBody.parse(req.body);
  backInStockContactLimiter.consume(body.email ?? body.phone ?? "");
  const { created } = await createRequest(body);
  res.status(created ? 201 : 200).json({ ok: true });
});

/** Mounted at /api/admin/back-in-stock behind requireStaff and the full-access roles (DEVELOPER, OWNER). */
export const adminBackInStockRouter = Router();

adminBackInStockRouter.get("/", async (_req, res) => {
  res.set("Cache-Control", "private, no-store");
  res.json(await requestSummary());
});

adminBackInStockRouter.get("/:id", async (req, res) => {
  const { id } = idParam.parse(req.params);
  res.set("Cache-Control", "private, no-store");
  const result = await productRequests(id);
  if (result.items.length === 0) throw new HttpError(404, "No requests for this product");
  res.json(result);
});
