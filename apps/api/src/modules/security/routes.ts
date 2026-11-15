import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { idParam } from "../../lib/validators.js";
import { HttpError } from "../../middleware/error.js";
import { listNotifications, markAllNotificationsRead, markNotificationRead } from "./notify.js";
import { categoriesFor, isPushEndpoint, NOTIFICATION_CATEGORIES, opsUrlFor, pushConfig, type NotificationCategory } from "./push.js";

export const MAX_PUSH_DEVICES = 10;

/** Failed-login security alerts. DEVELOPER only (mounted behind requireRole(...access.admin)). */
export const securityRouter = Router();

securityRouter.get("/alerts", async (req, res) => {
  const { unreadByCategory, items } = await listNotifications(req.staff!, "SECURITY");
  res.set("Cache-Control", "no-store");
  res.json({ unread: unreadByCategory.SECURITY ?? 0, alerts: items, opsUrl: opsUrlFor("SECURITY") });
});

securityRouter.post("/alerts/read-all", async (req, res) => {
  await markAllNotificationsRead(req.staff!, "SECURITY");
  res.status(204).end();
});

securityRouter.post("/alerts/:id/read", async (req, res) => {
  const { id } = idParam.parse(req.params);
  if (!(await markNotificationRead(req.staff!, id))) throw new HttpError(404, "Alert not found");
  res.status(204).end();
});

/** Sales, sign-in and (DEVELOPER only) security notifications. DEVELOPER and OWNER (mounted behind requireRole). */
export const notificationsRouter = Router();

const categoryQuery = z.object({ category: z.enum(NOTIFICATION_CATEGORIES).optional() });

notificationsRouter.get("/", async (req, res) => {
  const { category } = categoryQuery.parse(req.query);
  res.set("Cache-Control", "no-store");
  res.json(await listNotifications(req.staff!, category));
});

notificationsRouter.post("/read-all", async (req, res) => {
  const { category } = categoryQuery.parse(req.query);
  await markAllNotificationsRead(req.staff!, category);
  res.status(204).end();
});

notificationsRouter.post("/:id/read", async (req, res) => {
  const { id } = idParam.parse(req.params);
  if (!(await markNotificationRead(req.staff!, id))) throw new HttpError(404, "Notification not found");
  res.status(204).end();
});

notificationsRouter.get("/push/public-key", (_req, res) => {
  res.json({ publicKey: pushConfig()?.publicKey ?? null });
});

const base64url = z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/, "Invalid key");
const endpoint = z.string().max(1000).refine(isPushEndpoint, "Not a supported push service address");
const categoryList = z.array(z.enum(NOTIFICATION_CATEGORIES)).max(NOTIFICATION_CATEGORIES.length);
const subscribeBody = z.object({
  endpoint,
  keys: z.object({ p256dh: base64url.min(20).max(200), auth: base64url.min(8).max(100) }),
  categories: categoryList.optional(),
});

/** Keeps only categories the role may receive; the default is all of them. */
const allowedCategories = (role: Parameters<typeof categoriesFor>[0], wanted?: NotificationCategory[]) => {
  const allowed = categoriesFor(role);
  return wanted ? allowed.filter((c) => wanted.includes(c)) : allowed;
};

notificationsRouter.post("/push/subscribe", async (req, res) => {
  if (!pushConfig()) throw new HttpError(503, "Push notifications are not set up on the server yet");
  const { endpoint: url, keys, categories } = subscribeBody.parse(req.body);
  const userId = req.staff!.id;
  const chosen = allowedCategories(req.staff!.role, categories);
  const userAgent = req.get("user-agent")?.slice(0, 200) ?? null;
  const data = { userId, p256dh: keys.p256dh, auth: keys.auth, userAgent, categories: chosen, lastUsedAt: new Date() };
  // A browser shared by two accounts belongs to whoever subscribed last.
  await prisma.pushSubscription.upsert({ where: { endpoint: url }, update: data, create: { ...data, endpoint: url } });
  // Cap per user: the least recently used devices beyond the limit are dropped.
  const extra = await prisma.pushSubscription.findMany({
    where: { userId },
    orderBy: [{ lastUsedAt: { sort: "desc", nulls: "last" } }, { id: "desc" }],
    skip: MAX_PUSH_DEVICES,
    select: { id: true },
  });
  if (extra.length) await prisma.pushSubscription.deleteMany({ where: { id: { in: extra.map((e) => e.id) } } });
  res.json({ categories: chosen });
});

const endpointBody = z.object({ endpoint: z.string().max(1000) });

/** This device's state: whether it is registered for this user, and which categories it receives. */
notificationsRouter.post("/push/device", async (req, res) => {
  const { endpoint: url } = endpointBody.parse(req.body);
  const sub = await prisma.pushSubscription.findFirst({ where: { endpoint: url, userId: req.staff!.id }, select: { categories: true } });
  res.json({
    available: categoriesFor(req.staff!.role),
    subscribed: !!sub,
    categories: sub ? allowedCategories(req.staff!.role, sub.categories as NotificationCategory[]) : [],
  });
});

notificationsRouter.put("/push/device", async (req, res) => {
  const { endpoint: url, categories } = endpointBody.extend({ categories: categoryList }).parse(req.body);
  const chosen = allowedCategories(req.staff!.role, categories);
  const { count } = await prisma.pushSubscription.updateMany({ where: { endpoint: url, userId: req.staff!.id }, data: { categories: chosen } });
  if (count === 0) throw new HttpError(404, "This device is not registered for notifications");
  res.json({ categories: chosen });
});

notificationsRouter.delete("/push/subscribe", async (req, res) => {
  const { endpoint: url } = endpointBody.parse(req.body);
  await prisma.pushSubscription.deleteMany({ where: { endpoint: url, userId: req.staff!.id } });
  res.status(204).end();
});
