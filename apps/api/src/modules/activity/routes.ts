import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { istDateStart, istDayStart } from "../../lib/istTime.js";
import { prisma } from "../../lib/prisma.js";
import { toCsv } from "../ops/csv.js";
import { ACTIVITY_CATEGORIES } from "./log.js";

const DAY_MS = 86_400_000;
const EXPORT_CAP = 10_000;
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** KPI tiles; each is also a filter so a tile click narrows the feed to exactly what it counted. */
export const KPI_FILTERS = {
  staffLogins: { method: "POST", route: "/api/admin/auth/login", ok: true },
  failedLogins: {
    method: "POST",
    route: { in: ["/api/admin/auth/login", "/api/auth/verify-otp"] },
    ok: false,
  },
  ordersPlaced: { method: "POST", route: "/api/checkout", ok: true },
  posBills: { method: "POST", route: "/api/admin/pos/sales", ok: true },
  deletes: { category: "deletes", ok: true },
  settingsChanges: { category: "settings", ok: true },
  securityEvents: { severity: "SECURITY" },
} as const satisfies Record<string, Prisma.ActivityLogWhereInput>;
export type Kpi = keyof typeof KPI_FILTERS;

export const activityQuery = z.object({
  range: z.enum(["today", "7d", "30d", "custom"]).default("7d"),
  from: ymd.optional(),
  to: ymd.optional(),
  app: z.enum(["shop", "admin", "store", "pos", "ops", "system", "other"]).optional(),
  actor: z
    .string()
    .regex(/^(staff|customers|system|anonymous|staff:\d{1,9})$/)
    .optional(),
  category: z.enum(ACTIVITY_CATEGORIES).optional(),
  severity: z.enum(["INFO", "WARNING", "SECURITY"]).optional(),
  status: z.enum(["ok", "failed"]).optional(),
  kpi: z.enum(Object.keys(KPI_FILTERS) as [Kpi, ...Kpi[]]).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  afterId: z.coerce.number().int().min(0).optional(),
});
export type ActivityQuery = z.infer<typeof activityQuery>;

/** Date bounds in IST: today, the last 7/30 days (including today), or a custom inclusive day range. */
export function rangeBounds(q: Pick<ActivityQuery, "range" | "from" | "to">, now = new Date()) {
  const today = istDayStart(now);
  if (q.range === "custom" && q.from) {
    const gte = istDateStart(q.from);
    const lt = q.to ? new Date(istDateStart(q.to).getTime() + DAY_MS) : undefined;
    return { gte, ...(lt && { lt }) };
  }
  const days = q.range === "today" ? 1 : q.range === "30d" ? 30 : 7;
  return { gte: new Date(today.getTime() - (days - 1) * DAY_MS) };
}

/** Filter object for every query param except pagination; all values reach Prisma as typed filters. */
export function activityWhere(q: ActivityQuery, opts: { withKpi?: boolean } = {}, now = new Date()): Prisma.ActivityLogWhereInput {
  const and: Prisma.ActivityLogWhereInput[] = [{ createdAt: rangeBounds(q, now) }];
  if (q.app) and.push({ app: q.app });
  if (q.actor === "staff") and.push({ actorType: "STAFF" });
  else if (q.actor === "customers") and.push({ actorType: "CUSTOMER" });
  else if (q.actor === "system") and.push({ actorType: "SYSTEM" });
  else if (q.actor === "anonymous") and.push({ actorType: "ANONYMOUS" });
  else if (q.actor?.startsWith("staff:")) and.push({ actorType: "STAFF", actorId: Number(q.actor.slice(6)) });
  if (q.category) and.push({ category: q.category });
  if (q.severity) and.push({ severity: q.severity });
  if (q.status) and.push({ ok: q.status === "ok" });
  if (q.kpi && opts.withKpi !== false) and.push(KPI_FILTERS[q.kpi]);
  if (q.q) {
    and.push({
      OR: [
        { summary: { contains: q.q, mode: "insensitive" } },
        { actorName: { contains: q.q, mode: "insensitive" } },
        { targetId: { contains: q.q, mode: "insensitive" } },
        { route: { contains: q.q, mode: "insensitive" } },
      ],
    });
  }
  return { AND: and };
}

const rowSelect = {
  id: true,
  createdAt: true,
  actorType: true,
  actorId: true,
  actorName: true,
  actorRole: true,
  customerId: true,
  app: true,
  method: true,
  route: true,
  category: true,
  targetType: true,
  targetId: true,
  status: true,
  ok: true,
  severity: true,
  summary: true,
  fields: true,
  ip: true,
  userAgent: true,
} as const;

/** Mounted at /api/admin/activity behind requireStaff + access.full (see app.ts). */
export const activityRouter = Router();

activityRouter.get("/", async (req, res) => {
  const q = activityQuery.parse(req.query);
  const where = activityWhere(q);
  const [total, items] = await Promise.all([
    prisma.activityLog.count({ where }),
    prisma.activityLog.findMany({
      where,
      orderBy: { id: "desc" },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      select: rowSelect,
    }),
  ]);
  res.set("Cache-Control", "no-store").json({ items, total, page: q.page, pageSize: q.pageSize });
});

/** Rows newer than `afterId` matching the same filters, for the "N new" pill. */
activityRouter.get("/new-count", async (req, res) => {
  const q = activityQuery.parse(req.query);
  const count = await prisma.activityLog.count({ where: { AND: [activityWhere(q), { id: { gt: q.afterId ?? 0 } }] } });
  res.set("Cache-Control", "no-store").json({ count });
});

/** KPI counts for the selected range and filters, ignoring any selected KPI so every tile stays meaningful. */
activityRouter.get("/kpis", async (req, res) => {
  const q = activityQuery.parse(req.query);
  const base = activityWhere(q, { withKpi: false });
  const keys = Object.keys(KPI_FILTERS) as Kpi[];
  const [total, ...counts] = await Promise.all([
    prisma.activityLog.count({ where: base }),
    ...keys.map((k) => prisma.activityLog.count({ where: { AND: [base, KPI_FILTERS[k]] } })),
  ]);
  res.set("Cache-Control", "no-store").json({ total, ...Object.fromEntries(keys.map((k, i) => [k, counts[i]])) });
});

const DEV_ORIGINS = { shop: 5173, admin: 5174, store: 5175, pos: 5176, ops: 5177 } as const;

/** Each app's origin, so feed rows can link to the order/product page in the app that owns it. */
export function appOrigins(env: Record<string, string | undefined> = process.env) {
  return Object.fromEntries(
    Object.entries(DEV_ORIGINS).map(([app, port]) => {
      const domain = env[`${app.toUpperCase()}_DOMAIN`]?.trim();
      return [app, domain ? `https://${domain}` : `http://localhost:${port}`];
    }),
  ) as Record<keyof typeof DEV_ORIGINS, string>;
}

/** Staff for the actor picker (including inactive staff who still have history) and the app origins for links. */
activityRouter.get("/actors", async (_req, res) => {
  const staff = await prisma.user.findMany({ select: { id: true, name: true, role: true }, orderBy: { name: "asc" } });
  res.json({ staff, origins: appOrigins() });
});

activityRouter.get("/export.csv", async (req, res) => {
  const q = activityQuery.parse(req.query);
  const rows = await prisma.activityLog.findMany({
    where: activityWhere(q),
    orderBy: { id: "desc" },
    take: EXPORT_CAP,
    select: rowSelect,
  });
  const csv = toCsv([
    ["Time (UTC)", "Actor type", "Actor", "Role", "Customer id", "App", "Category", "Summary", "Method", "Route", "Target type", "Target id", "Status", "Severity", "Fields", "IP", "User agent"],
    ...rows.map((r) => [
      r.createdAt.toISOString(),
      r.actorType,
      r.actorName,
      r.actorRole,
      r.customerId,
      r.app,
      r.category,
      r.summary,
      r.method,
      r.route,
      r.targetType,
      r.targetId,
      r.status,
      r.severity,
      r.fields.join("; "),
      r.ip,
      r.userAgent,
    ]),
  ]);
  res.set("Cache-Control", "no-store").type("text/csv").attachment("activity.csv").send(csv);
});
