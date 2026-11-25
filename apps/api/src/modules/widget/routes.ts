import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { audit } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { limitByIp, RateLimiter } from "../../lib/rateLimit.js";
import { idParam } from "../../lib/validators.js";
import { HttpError } from "../../middleware/error.js";
import { findWidgetToken, newWidgetToken, todaySales } from "./service.js";

/** Per key: a widget refreshes every few minutes, so 60 a minute only stops a leaked key being hammered. */
export const widgetKeyLimiter = new RateLimiter(60, 60_000);
/** Per IP, before the key is checked, so wrong-key guessing is slowed too. */
export const widgetIpLimiter = new RateLimiter(120, 60_000);

const todayQuery = z.object({
  date: z.enum(["today", "yesterday"]).default("today"),
  /** For KWGT, which cannot always send headers. Our request logs record route patterns and paths only, never the query string. */
  key: z.string().max(200).optional(),
});

const bearer = (header: string | undefined) => (header?.startsWith("Bearer ") ? header.slice(7).trim() : undefined);

const requireWidgetKey: RequestHandler = async (req, res, next) => {
  const { key } = todayQuery.parse(req.query);
  const token = bearer(req.get("authorization")) || key;
  const row = token ? await findWidgetToken(token) : null;
  if (!row) throw new HttpError(401, "Invalid or revoked widget key");
  widgetKeyLimiter.consume(String(row.id));
  next();
};

/** Home-screen widgets: authenticated only by a widget key, read-only, totals only. No cookies are read. */
export const widgetRouter = Router();

widgetRouter.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

widgetRouter.get("/today-sales", limitByIp(widgetIpLimiter), requireWidgetKey, async (req, res) => {
  const { date } = todayQuery.parse(req.query);
  res.json(await todaySales(date));
});

const createBody = z.object({ name: z.string().trim().min(1, "Enter a name").max(60) });
const keySelect = { id: true, name: true, createdAt: true, lastUsedAt: true, revokedAt: true, createdBy: { select: { name: true } } } as const;

/** Ops "Widget keys" (mounted in the ops router: OWNER and DEVELOPER). The key itself is returned only by create. */
export const widgetKeysRouter = Router();

widgetKeysRouter.get("/", async (_req, res) => {
  const keys = await prisma.widgetToken.findMany({ orderBy: { createdAt: "desc" }, select: keySelect });
  res.json({ items: keys.map(({ createdBy, ...k }) => ({ ...k, createdByName: createdBy?.name ?? null })) });
});

widgetKeysRouter.post("/", async (req, res) => {
  const { name } = createBody.parse(req.body);
  const { token, tokenHash } = newWidgetToken();
  const { createdBy, ...created } = await prisma.widgetToken.create({
    data: { name, tokenHash, createdById: req.staff!.id },
    select: keySelect,
  });
  await audit(req, { action: "widget_key.create", targetType: "WidgetToken", targetId: created.id, fields: ["name"] });
  res.status(201).json({ key: { ...created, createdByName: createdBy?.name ?? null }, token });
});

widgetKeysRouter.post("/:id/revoke", async (req, res) => {
  const { id } = idParam.parse(req.params);
  const done = await prisma.widgetToken.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
  if (done.count > 0) {
    await audit(req, { action: "widget_key.revoke", targetType: "WidgetToken", targetId: id, fields: ["revokedAt"] });
  } else if (!(await prisma.widgetToken.findUnique({ where: { id }, select: { id: true } }))) {
    throw new HttpError(404, "Widget key not found");
  }
  res.json({ ok: true });
});
