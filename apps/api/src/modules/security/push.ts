import webpush from "web-push";
import type { StaffRole } from "../../generated/prisma/enums.js";
import { prisma, isTestMode } from "../../lib/prisma.js";
import { setting } from "../../lib/serviceSettings.js";

export const NOTIFICATION_CATEGORIES = ["SALE", "LOGIN", "SECURITY", "APPROVAL", "DAY_CLOSE"] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

/**
 * Who may receive each category. SECURITY stays with DEVELOPER accounts; the owner never sees developer options.
 * APPROVAL: requests waiting for an owner decision (shop access). DAY_CLOSE: a shop's day tally saved at the till.
 */
export const CATEGORY_ROLES = {
  SALE: ["DEVELOPER", "OWNER"],
  LOGIN: ["DEVELOPER", "OWNER"],
  SECURITY: ["DEVELOPER"],
  APPROVAL: ["DEVELOPER", "OWNER"],
  DAY_CLOSE: ["DEVELOPER", "OWNER"],
} as const satisfies Record<NotificationCategory, readonly StaffRole[]>;

export const categoriesFor = (role: StaffRole): NotificationCategory[] =>
  NOTIFICATION_CATEGORIES.filter((c) => (CATEGORY_ROLES[c] as readonly StaffRole[]).includes(role));

/** Shown in the notification; `tag` collapses repeats for the same event key on a device. */
export type PushPayload = { title: string; body: string; tag: string; url: string };

/** Used only when neither WEB_PUSH_SUBJECT nor the brand email is set. Push services want a reachable contact. */
const FALLBACK_SUBJECT = "mailto:security@example.com";

/** VAPID details, or null when the keys are not configured (push is then skipped; in-app notifications still work). */
export function pushConfig() {
  const publicKey = process.env.WEB_PUSH_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.WEB_PUSH_VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  const email = setting("brand.email");
  const subject = process.env.WEB_PUSH_SUBJECT?.trim() || (email ? `mailto:${email}` : FALLBACK_SUBJECT);
  return { publicKey, privateKey, subject };
}

/** One startup line when push is off, so a missing key is noticed without spamming every event. */
export function warnIfPushDisabled() {
  if (!pushConfig()) {
    console.warn("[notify] WEB_PUSH_VAPID_PUBLIC_KEY/WEB_PUSH_VAPID_PRIVATE_KEY not set: staff notifications are in-app only");
  }
}

/**
 * Push services this API sends to: Chrome/Edge/Android (FCM), Firefox (Mozilla autopush), Windows (WNS) and Safari.
 * Anything else is rejected so a subscription cannot point the server at an arbitrary URL.
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
];

export function isPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.port && PUSH_HOSTS.some((re) => re.test(url.hostname));
  } catch {
    return false;
  }
}

/** The ops app origin: OPS_DOMAIN in production; the local Vite port otherwise. */
export function opsOrigin(env: Record<string, string | undefined> = process.env) {
  const domain = env.OPS_DOMAIN?.trim();
  return domain ? `https://${domain}` : "http://localhost:5177";
}

/** The ops dashboard view each category opens. */
const CATEGORY_VIEW: Record<NotificationCategory, string> = {
  SECURITY: "/dashboard?severity=SECURITY",
  SALE: "/dashboard",
  LOGIN: "/dashboard?category=auth",
  APPROVAL: "/shop-access",
  DAY_CLOSE: "/reports/day-close",
};
export const opsUrlFor = (category: NotificationCategory, env: Record<string, string | undefined> = process.env) =>
  `${opsOrigin(env)}${CATEGORY_VIEW[category]}`;

const SUMMARY_NOUN: Record<NotificationCategory, string> = {
  SALE: "sales",
  LOGIN: "sign-ins",
  SECURITY: "security alerts",
  APPROVAL: "approval requests",
  DAY_CLOSE: "day closes",
};
const RATE_WINDOW_MS = 60_000;
export const RATE_LIMIT_PER_DEVICE = 20;

/**
 * Per device and category: up to 20 notifications a minute go out one by one; beyond that they are held back and a
 * single "N new sales" summary is sent when the minute ends. In-memory, per process.
 */
class PushRateGuard {
  private windows = new Map<string, { count: number; held: number; resetAt: number; payload: PushPayload | null }>();

  /** True when this notification may be sent now; false when it was counted towards the summary instead. */
  take(subId: number, category: NotificationCategory, payload: PushPayload, now = Date.now()): boolean {
    const key = `${subId}:${category}`;
    let w = this.windows.get(key);
    if (!w || w.resetAt <= now) {
      w = { count: 0, held: 0, resetAt: now + RATE_WINDOW_MS, payload: null };
      this.windows.set(key, w);
    }
    w.count += 1;
    if (w.count <= RATE_LIMIT_PER_DEVICE) return true;
    w.held += 1;
    w.payload = payload;
    return false;
  }

  /** Ends windows that are over and returns one summary per device and category that held anything back. */
  drain(now = Date.now()) {
    const due: { subId: number; payload: PushPayload }[] = [];
    for (const [key, w] of this.windows) {
      if (w.resetAt > now) continue;
      this.windows.delete(key);
      if (!w.held || !w.payload) continue;
      const [subId, category] = key.split(":") as [string, NotificationCategory];
      due.push({
        subId: Number(subId),
        payload: { ...w.payload, tag: `${category.toLowerCase()}-summary`, body: `${w.held} new ${SUMMARY_NOUN[category]} in the last minute` },
      });
    }
    return due;
  }

  reset() {
    this.windows.clear();
  }
}

export const pushRateGuard = new PushRateGuard();
let summaryTimer: NodeJS.Timeout | null = null;

const GONE = new Set([404, 410]);
type Sub = { id: number; endpoint: string; p256dh: string; auth: string };
type Config = NonNullable<ReturnType<typeof pushConfig>>;

/** Sends one payload to one device. 404/410 means the browser dropped the subscription. */
async function deliver(sub: Sub, payload: PushPayload, config: Config) {
  try {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), {
      vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey },
      TTL: 24 * 3600,
      urgency: "high",
      topic: payload.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || undefined,
    });
    return { id: sub.id, result: "sent" as const };
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    if (status && GONE.has(status)) return { id: sub.id, result: "gone" as const };
    console.error("[notify] push failed", status ?? (err as Error).message);
    return { id: sub.id, result: "failed" as const };
  }
}

/** Deletes dropped subscriptions and stamps the ones that received something. */
async function settle(results: { id: number; result: "sent" | "gone" | "failed" }[]) {
  const gone = results.filter((r) => r.result === "gone").map((r) => r.id);
  const sent = results.filter((r) => r.result === "sent").map((r) => r.id);
  if (gone.length) await prisma.pushSubscription.deleteMany({ where: { id: { in: gone } } });
  if (sent.length) await prisma.pushSubscription.updateMany({ where: { id: { in: sent } }, data: { lastUsedAt: new Date() } });
  return { sent: sent.length, removed: gone.length };
}

/** Sends the summaries of every rate window that has ended. Runs on a timer; exported for tests. */
export async function flushPushSummaries(now = Date.now()) {
  const config = pushConfig();
  const due = pushRateGuard.drain(now);
  if (!config || !due.length) return { sent: 0, removed: 0 };
  const subs = await prisma.pushSubscription.findMany({ where: { id: { in: due.map((d) => d.subId) } } });
  const byId = new Map(subs.map((s) => [s.id, s]));
  const results = await Promise.all(due.flatMap((d) => (byId.has(d.subId) ? [deliver(byId.get(d.subId)!, d.payload, config)] : [])));
  return settle(results);
}

function scheduleSummaries() {
  if (summaryTimer) return;
  summaryTimer = setTimeout(() => {
    summaryTimer = null;
    flushPushSummaries().catch((err) => console.error("[notify] summary push failed", err instanceof Error ? err.message : err));
  }, RATE_WINDOW_MS + 1000);
  summaryTimer.unref();
}

/**
 * Sends to every device whose user may receive `category` (active accounts only) and that kept the category on.
 * `excludeUserId` skips the person the event is about (their own sign-in). One failing device never stops the rest.
 */
export async function sendPush(
  category: NotificationCategory,
  payload: PushPayload,
  { excludeUserId }: { excludeUserId?: number | null } = {},
): Promise<{ sent: number; removed: number; held: number; skipped: boolean }> {
  const config = pushConfig();
  // Test logins never notify real devices.
  if (!config || isTestMode()) return { sent: 0, removed: 0, held: 0, skipped: true };
  const subs = await prisma.pushSubscription.findMany({
    where: {
      categories: { has: category },
      user: { role: { in: [...CATEGORY_ROLES[category]] }, active: true },
      ...(excludeUserId ? { userId: { not: excludeUserId } } : {}),
      // Phones keep receiving after sign-out; computers only while their staff session lasts.
      OR: [{ deviceClass: "MOBILE" }, { sessionExpiresAt: { gt: new Date() } }],
    },
  });
  const now = Date.now();
  const allowed = subs.filter((s) => pushRateGuard.take(s.id, category, payload, now));
  const held = subs.length - allowed.length;
  if (held) scheduleSummaries();
  const results = await Promise.all(allowed.map((s) => deliver(s, payload, config)));
  return { ...(await settle(results)), held, skipped: false };
}

/**
 * Removes every device of a user, phones included: a password change, ended sessions or deactivation.
 * Fingerprint / Face ID passkeys go too, so a lost phone cannot sign back in after "sign out everywhere".
 */
export const forgetAllDevices = async (userId: number, db: Pick<typeof prisma, "pushSubscription" | "staffPasskey"> = prisma) => {
  await db.staffPasskey.deleteMany({ where: { userId } });
  return db.pushSubscription.deleteMany({ where: { userId } });
};
