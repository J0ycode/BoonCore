import { Router } from "express";
import { z } from "zod";
import { STAFF_SESSION_MAX_AGE_MS } from "../../lib/auth.js";
import { prisma } from "../../lib/prisma.js";
import { limitByIp, RateLimiter } from "../../lib/rateLimit.js";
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
const deviceClass = z.enum(["MOBILE", "DESKTOP"]);
const subscribeBody = z.object({
  endpoint,
  keys: z.object({ p256dh: base64url.min(20).max(200), auth: base64url.min(8).max(100) }),
  categories: categoryList.optional(),
  // Unknown devices count as computers: they stop receiving when signed out.
  deviceClass: deviceClass.default("DESKTOP"),
});

/** Keeps only categories the role may receive; the default is all of them. */
const allowedCategories = (role: Parameters<typeof categoriesFor>[0], wanted?: NotificationCategory[]) => {
  const allowed = categoriesFor(role);
  return wanted ? allowed.filter((c) => wanted.includes(c)) : allowed;
};

const BROWSERS: [RegExp, string][] = [
  [/Edg\//, "Edge"],
  [/SamsungBrowser/, "Samsung Internet"],
  [/Firefox\/|FxiOS/, "Firefox"],
  [/Chrome\/|CriOS/, "Chrome"],
  [/Safari\//, "Safari"],
];
const SYSTEMS: [RegExp, string][] = [
  [/Android/, "Android"],
  [/iPhone|iPad|iPod/, "iOS"],
  [/Windows/, "Windows"],
  [/CrOS/, "ChromeOS"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/Linux/, "Linux"],
];

/** "Chrome on Android" style label for display; null when the user agent says nothing useful. */
export function uaFamily(ua: string | null | undefined): string | null {
  if (!ua) return null;
  const browser = BROWSERS.find(([re]) => re.test(ua))?.[1];
  const os = SYSTEMS.find(([re]) => re.test(ua))?.[1];
  return [browser, os].filter(Boolean).join(" on ") || null;
}

/** End of the session making this request (set by requireStaff). Desktop devices receive until then. */
const sessionEnd = (locals: Record<string, unknown>) =>
  locals.staffSessionExpiresAt instanceof Date ? locals.staffSessionExpiresAt : new Date(Date.now() + STAFF_SESSION_MAX_AGE_MS);

notificationsRouter.post("/push/subscribe", async (req, res) => {
  if (!pushConfig()) throw new HttpError(503, "Push notifications are not set up on the server yet");
  const { endpoint: url, keys, categories, deviceClass: kind } = subscribeBody.parse(req.body);
  const userId = req.staff!.id;
  const chosen = allowedCategories(req.staff!.role, categories);
  const userAgent = req.get("user-agent")?.slice(0, 200) ?? null;
  const data = {
    userId,
    p256dh: keys.p256dh,
    auth: keys.auth,
    userAgent,
    uaFamily: uaFamily(userAgent),
    deviceClass: kind,
    sessionExpiresAt: sessionEnd(res.locals),
    categories: chosen,
    lastUsedAt: new Date(),
  };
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
  res.json({ categories: chosen, deviceClass: kind });
});

const endpointBody = z.object({ endpoint: z.string().max(1000) });
const deviceBody = endpointBody.extend({ categories: categoryList.optional(), deviceClass: deviceClass.optional() });

/** This device's state for this user and which categories it receives. Also renews a desktop's session window. */
notificationsRouter.post("/push/device", async (req, res) => {
  const { endpoint: url } = endpointBody.parse(req.body);
  await prisma.pushSubscription.updateMany({ where: { endpoint: url, userId: req.staff!.id }, data: { sessionExpiresAt: sessionEnd(res.locals) } });
  const sub = await prisma.pushSubscription.findFirst({
    where: { endpoint: url, userId: req.staff!.id },
    select: { categories: true, deviceClass: true },
  });
  res.json({
    available: categoriesFor(req.staff!.role),
    subscribed: !!sub,
    categories: sub ? allowedCategories(req.staff!.role, sub.categories as NotificationCategory[]) : [],
    deviceClass: sub?.deviceClass ?? null,
  });
});

/**
 * The signed-in app pings this on load and after sign-in with its endpoint, so a desktop receives until this session
 * ends. Optional `categories` and `deviceClass` update the device. 404 when it is not this user's device.
 */
notificationsRouter.put("/push/device", async (req, res) => {
  const { endpoint: url, categories, deviceClass: kind } = deviceBody.parse(req.body);
  const sub = await prisma.pushSubscription.findFirst({ where: { endpoint: url, userId: req.staff!.id }, select: { id: true } });
  if (!sub) throw new HttpError(404, "This device is not registered for notifications");
  const updated = await prisma.pushSubscription.update({
    where: { id: sub.id },
    data: {
      sessionExpiresAt: sessionEnd(res.locals),
      ...(categories && { categories: allowedCategories(req.staff!.role, categories) }),
      ...(kind && { deviceClass: kind }),
    },
    select: { categories: true, deviceClass: true },
  });
  res.json({ categories: allowedCategories(req.staff!.role, updated.categories as NotificationCategory[]), deviceClass: updated.deviceClass });
});

notificationsRouter.delete("/push/subscribe", async (req, res) => {
  const { endpoint: url } = endpointBody.parse(req.body);
  await prisma.pushSubscription.deleteMany({ where: { endpoint: url, userId: req.staff!.id } });
  res.status(204).end();
});

export const forgetDeviceLimiter = new RateLimiter(20, 15 * 60_000);

/**
 * Signed-out "Turn off notifications on this device" on the login pages. The endpoint URL is the capability: only the
 * browser holding the subscription knows it. Always 204, so it reveals nothing about which endpoints exist.
 */
export const publicPushRouter = Router();

publicPushRouter.delete("/", limitByIp(forgetDeviceLimiter), async (req, res) => {
  const parsed = endpointBody.safeParse(req.body);
  if (parsed.success) await prisma.pushSubscription.deleteMany({ where: { endpoint: parsed.data.endpoint } });
  res.status(204).end();
});
