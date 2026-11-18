import type { ActivityActor, ActivitySeverity } from "../../generated/prisma/enums.js";
import { isTestMode, mainPrisma as prisma } from "../../lib/prisma.js";

export const ACTIVITY_CATEGORIES = [
  "auth",
  "orders",
  "payments",
  "pos",
  "stock",
  "products",
  "cms",
  "settings",
  "staff",
  "customers",
  "deletes",
  "attendance",
  "other",
] as const;
export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];

/** One feed row before it is stored. `summary` may contain "{actor}", filled in when the actor's name is resolved. */
export type ActivityEntry = {
  actorType: ActivityActor;
  actorId?: number | null;
  actorName?: string | null;
  actorRole?: string | null;
  customerId?: number | null;
  app: string;
  method: string;
  route: string;
  category: ActivityCategory;
  targetType?: string | null;
  targetId?: string | null;
  status: number;
  severity?: ActivitySeverity;
  summary: string;
  fields?: string[];
  ip?: string | null;
  userAgent?: string | null;
  createdAt?: Date;
};

const MAX_QUEUE = 2000;
const BATCH_SIZE = 100;
const FLUSH_DELAY_MS = 1000;

let queue: ActivityEntry[] = [];
let timer: NodeJS.Timeout | null = null;
let flushing: Promise<void> = Promise.resolve();

/** Fills in staff/customer names the request did not carry (sign-ins) and location names for stock targets. */
async function resolveNames(rows: ActivityEntry[]) {
  const staffIds = new Set<number>();
  const customerIds = new Set<number>();
  const locationIds = new Set<number>();
  for (const r of rows) {
    if (r.actorType === "STAFF" && r.actorId && !r.actorName) staffIds.add(r.actorId);
    if (r.actorType === "CUSTOMER" && r.customerId && !r.actorName) customerIds.add(r.customerId);
    if (r.targetType === "Location" && r.targetId && /^\d+$/.test(r.targetId)) locationIds.add(Number(r.targetId));
  }
  const [staff, customers, locations] = await Promise.all([
    staffIds.size
      ? prisma.user.findMany({ where: { id: { in: [...staffIds] } }, select: { id: true, name: true, role: true } })
      : [],
    customerIds.size
      ? prisma.customer.findMany({ where: { id: { in: [...customerIds] } }, select: { id: true, name: true } })
      : [],
    locationIds.size
      ? prisma.location.findMany({ where: { id: { in: [...locationIds] } }, select: { id: true, name: true } })
      : [],
  ]);
  const staffById = new Map(staff.map((s) => [s.id, s]));
  const customerById = new Map(customers.map((c) => [c.id, c.name]));
  const locationById = new Map(locations.map((l) => [String(l.id), l.name]));
  for (const r of rows) {
    if (r.actorType === "STAFF" && r.actorId && !r.actorName) {
      const s = staffById.get(r.actorId);
      r.actorName = s?.name ?? null;
      r.actorRole = r.actorRole ?? s?.role ?? null;
    }
    if (r.actorType === "CUSTOMER" && r.customerId && !r.actorName) r.actorName = customerById.get(r.customerId) || null;
    if (r.targetType === "Location" && r.targetId) {
      const name = locationById.get(r.targetId);
      if (name) r.summary = r.summary.replace("{location}", name);
    }
  }
}

function actorLabel(r: ActivityEntry): string {
  if (r.actorType === "SYSTEM") return "System";
  if (r.actorType === "ANONYMOUS") return "Someone";
  if (r.actorName) return r.actorName;
  return r.actorType === "CUSTOMER" ? `Customer #${r.customerId ?? "?"}` : `Staff #${r.actorId ?? "?"}`;
}

async function writeBatch(rows: ActivityEntry[]) {
  await resolveNames(rows);
  await prisma.activityLog.createMany({
    data: rows.map((r) => ({
      actorType: r.actorType,
      actorId: r.actorId ?? null,
      actorName: r.actorName ?? null,
      actorRole: r.actorRole ?? null,
      customerId: r.customerId ?? null,
      app: r.app,
      method: r.method,
      route: r.route.slice(0, 200),
      category: r.category,
      targetType: r.targetType ?? null,
      targetId: r.targetId == null ? null : r.targetId.slice(0, 100),
      status: r.status,
      ok: r.status < 400,
      severity: r.severity ?? "INFO",
      summary: r.summary.replace("{actor}", actorLabel(r)).replace("{location}", `location ${r.targetId ?? ""}`).slice(0, 300),
      fields: (r.fields ?? []).slice(0, 30),
      ip: r.ip ?? null,
      userAgent: r.userAgent ? r.userAgent.slice(0, 200) : null,
      ...(r.createdAt && { createdAt: r.createdAt }),
    })),
  });
}

/** Writes everything queued so far. Failures are logged and dropped: the activity feed never fails a request. */
export function flushActivity(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  const rows = queue;
  queue = [];
  flushing = flushing.then(async () => {
    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      try {
        await writeBatch(rows.slice(i, i + BATCH_SIZE));
      } catch (err) {
        console.error("[activity] write failed", err);
      }
    }
  });
  return flushing;
}

/** Queues an activity row; written in batches about a second later. Never throws, never blocks the caller. */
export function logActivity(entry: ActivityEntry) {
  // Test logins leave no trace in the live activity feed (their requests run on the test sandbox).
  if (isTestMode()) return;
  if (queue.length >= MAX_QUEUE) return;
  queue.push({ createdAt: new Date(), ...entry });
  if (queue.length >= BATCH_SIZE) {
    void flushActivity();
  } else if (!timer) {
    timer = setTimeout(() => void flushActivity(), FLUSH_DELAY_MS);
    timer.unref();
  }
}

/** A system event (webhook, scheduled job) with no staff or customer behind it. */
export function logSystemActivity(
  entry: Pick<ActivityEntry, "category" | "summary" | "route"> &
    Partial<Pick<ActivityEntry, "targetType" | "targetId" | "status" | "severity" | "method">>,
) {
  logActivity({ actorType: "SYSTEM", app: "system", method: "JOB", status: 200, ...entry });
}

const DAY_MS = 86_400_000;
export const ACTIVITY_RETENTION_DAYS = 180;

/** Deletes activity rows older than the retention window and records the cleanup itself. */
export async function cleanupActivity(now = new Date()) {
  const { count } = await prisma.activityLog.deleteMany({
    where: { createdAt: { lt: new Date(now.getTime() - ACTIVITY_RETENTION_DAYS * DAY_MS) } },
  });
  if (count > 0) {
    logSystemActivity({
      category: "other",
      route: "job:activity-cleanup",
      summary: `System removed ${count} activity entries older than ${ACTIVITY_RETENTION_DAYS} days`,
    });
  }
  return count;
}

/** Daily retention cleanup. The timer is unref'd so it never holds the process open. */
export function startActivityJobs() {
  const cleanupTimer = setInterval(() => {
    cleanupActivity().catch((err) => console.error("[activity] cleanup failed", err));
  }, DAY_MS);
  cleanupTimer.unref();
  return cleanupTimer;
}
