import express, { type ErrorRequestHandler, Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { limitByIp, RateLimiter } from "../../lib/rateLimit.js";
import { HttpError } from "../../middleware/error.js";
import { APPS } from "./apps.js";

export const RUM_METRICS = ["LCP", "INP", "CLS", "FCP", "TTFB"] as const;
export const DEVICES = ["mobile", "desktop"] as const;

/** Upper sanity bounds: CLS is unitless, the rest are milliseconds. */
const MAX_VALUE: Record<(typeof RUM_METRICS)[number], number> = { LCP: 120_000, INP: 60_000, CLS: 50, FCP: 120_000, TTFB: 120_000 };

export const rumSchema = z
  .strictObject({
    // Shop tabs loaded before apps reported their name send no `app`; those are shop samples.
    app: z.enum(APPS).default("shop"),
    metric: z.enum(RUM_METRICS),
    value: z.number().finite().nonnegative(),
    rating: z.enum(["good", "needs-improvement", "poor"]),
    // A route pattern such as /p/:slug, never a full URL: no query, hash, scheme or host.
    route: z
      .string()
      .max(100)
      .regex(/^\/[A-Za-z0-9/:_*.-]*$/),
    device: z.enum(DEVICES),
    connection: z.enum(["slow-2g", "2g", "3g", "4g"]).optional(),
    navType: z.enum(["navigate", "reload", "back-forward", "back-forward-cache", "prerender", "restore"]).optional(),
  })
  .refine((v) => v.value <= MAX_VALUE[v.metric], { message: "Value out of range", path: ["value"] });

export const rumLimiter = new RateLimiter(120, 60_000);

/**
 * Public beacon endpoint, mounted before the app-wide JSON parser. sendBeacon may post text/plain (no CORS preflight)
 * or application/json; both are parsed with a 2 KB limit. Stores no IP or other personal data.
 */
export const rumRouter = Router();

rumRouter.post(
  "/",
  limitByIp(rumLimiter),
  express.json({ limit: "2kb" }),
  express.text({ type: "text/plain", limit: "2kb" }),
  async (req, res) => {
    let body: unknown = req.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        res.status(400).json({ error: "Invalid request" });
        return;
      }
    }
    const data = rumSchema.parse(body);
    await prisma.rumSample.create({ data });
    res.status(204).end();
  },
);

/** body-parser errors (413 too large, 400 bad JSON) carry their own status; answer them without a stack. */
rumRouter.use(((err, _req, res, next) => {
  const status = (err as { status?: unknown }).status;
  if (!(err instanceof HttpError) && typeof status === "number" && status >= 400 && status < 500) {
    res.status(status).json({ error: status === 413 ? "Payload too large" : "Invalid request" });
    return;
  }
  next(err);
}) satisfies ErrorRequestHandler);
