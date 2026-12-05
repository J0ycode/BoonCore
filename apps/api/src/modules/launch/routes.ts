import { createHash } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { launchSetting, launchState, saveLaunchSetting } from "../../lib/launch.js";
import { mainPrisma } from "../../lib/prisma.js";
import { limitByIp, RateLimiter } from "../../lib/rateLimit.js";

export const LIVE_WINDOW_MS = 5 * 60_000;
/** The shop beats once a minute; this allows a few tabs and reloads per IP without letting a script flood the table. */
export const visitLimiter = new RateLimiter(30, 60_000);
const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|headless|lighthouse|curl|wget|python|axios|node-fetch/i;

const visitBody = z.object({ id: z.string().regex(/^[\w-]{16,64}$/) }).strict();
const launchBody = z.object({ launchAt: z.iso.datetime({ offset: true }), openNow: z.boolean() }).strict();

/** GET /api/launch: when cart and checkout open. Public; the short cache matches the server's own. */
export const publicLaunchRouter = Router();
publicLaunchRouter.get("/", async (_req, res) => {
  res.set("Cache-Control", "public, max-age=30").json(await launchState());
});

/**
 * POST /api/visit: anonymous heartbeat from an open shop tab. Stores only a hash of a random browser id and two
 * timestamps: no IP, user agent or account.
 */
export const visitRouter = Router();
visitRouter.post("/", limitByIp(visitLimiter), async (req, res) => {
  if (BOT_UA.test(req.get("user-agent") ?? "")) return void res.status(204).end();
  const { id } = visitBody.parse(req.body);
  const key = createHash("sha256").update(id).digest("hex");
  const now = new Date();
  await mainPrisma.siteVisitor.upsert({ where: { id: key }, create: { id: key, firstSeenAt: now, lastSeenAt: now }, update: { lastSeenAt: now } });
  res.status(204).end();
});

/** Admin (full access): the launch setting and the visitor counts. */
export const adminLaunchRouter = Router();
adminLaunchRouter.get("/", async (_req, res) => {
  const s = await launchSetting();
  res.json({ ...(await launchState()), launchAt: s.launchAt.toISOString() });
});

adminLaunchRouter.put("/", async (req, res) => {
  const { launchAt, openNow } = launchBody.parse(req.body);
  await saveLaunchSetting({ launchAt: new Date(launchAt), openNow });
  res.json(await launchState());
});

adminLaunchRouter.get("/visitors", async (_req, res) => {
  const { launchAt } = await launchSetting();
  const now = Date.now();
  const launched = now >= launchAt.getTime();
  const [liveNow, visitors] = await Promise.all([
    mainPrisma.siteVisitor.count({ where: { lastSeenAt: { gte: new Date(now - LIVE_WINDOW_MS) } } }),
    // Since launch: anyone seen after it. Before launch: everyone so far.
    mainPrisma.siteVisitor.count({ where: launched ? { lastSeenAt: { gte: launchAt } } : {} }),
  ]);
  res.set("Cache-Control", "no-store").json({ liveNow, visitors, launched, launchAt: launchAt.toISOString() });
});
