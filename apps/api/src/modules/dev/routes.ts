import { Router } from "express";
import { z } from "zod";
import { Prisma } from "../../generated/prisma/client.js";
import { istDayStart } from "../../lib/istTime.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { lowStock, salesReport } from "../ops/reports.js";
import { APP_TAGS } from "./apps.js";
import { serverHealth } from "./health.js";
import { DEVICES, RUM_METRICS } from "./rum.js";

/** Mounted at /api/admin/dev behind requireStaff + requireRole(access.dev), DEVELOPER only (see app.ts). */
export const adminDevRouter = Router();

const DAY_MS = 86_400_000;

const rangeQuery = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});

/** Defaults to the last 24 hours; at most 31 days. Trend buckets are hourly up to 2 days, daily beyond. */
function parseRange(query: unknown) {
  const q = rangeQuery.parse(query);
  const to = q.to ? new Date(q.to) : new Date();
  const from = q.from ? new Date(q.from) : new Date(to.getTime() - DAY_MS);
  if (from >= to) throw new HttpError(400, "from must be before to");
  if (to.getTime() - from.getTime() > 31 * DAY_MS) throw new HttpError(400, "Range is limited to 31 days");
  const bucket = to.getTime() - from.getTime() <= 2 * DAY_MS ? "hour" : "day";
  return { from, to, bucket };
}

/** Optional ?app= filter: one system's rows only. */
const appQuery = z.object({ app: z.enum(APP_TAGS).optional() });
const parseApp = (query: unknown) => appQuery.parse(query).app;

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const round = (v: unknown, digits = 1) => {
  const n = num(v);
  return n === null ? null : Math.round(n * 10 ** digits) / 10 ** digits;
};

type RumFilter = { from: Date; to: Date; app?: string; route?: string; device?: string };

function rumWhere(f: RumFilter) {
  return Prisma.sql`"createdAt" >= ${f.from} AND "createdAt" < ${f.to}
    ${f.app ? Prisma.sql`AND app = ${f.app}` : Prisma.empty}
    ${f.route ? Prisma.sql`AND route = ${f.route}` : Prisma.empty}
    ${f.device ? Prisma.sql`AND device = ${f.device}` : Prisma.empty}`;
}

/** p75 (Google's Web Vitals standard) and good / needs-improvement / poor shares per metric. */
async function rumByMetric(f: RumFilter) {
  const rows = await prisma.$queryRaw<{ metric: string; samples: bigint; p75: number; good: bigint; ni: bigint; poor: bigint }[]>`
    SELECT metric, count(*) AS samples, percentile_cont(0.75) WITHIN GROUP (ORDER BY value) AS p75,
      count(*) FILTER (WHERE rating = 'good') AS good,
      count(*) FILTER (WHERE rating = 'needs-improvement') AS ni,
      count(*) FILTER (WHERE rating = 'poor') AS poor
    FROM "RumSample" WHERE ${rumWhere(f)} GROUP BY metric`;
  return RUM_METRICS.map((metric) => {
    const r = rows.find((x) => x.metric === metric);
    const samples = Number(r?.samples ?? 0);
    const share = (v: bigint | undefined) => (samples ? round((Number(v ?? 0) / samples) * 100) : null);
    return {
      metric,
      samples,
      p75: r ? round(r.p75, metric === "CLS" ? 3 : 0) : null,
      goodPct: share(r?.good),
      needsImprovementPct: share(r?.ni),
      poorPct: share(r?.poor),
    };
  });
}

const apiWhere = (from: Date, to: Date, app?: string) =>
  Prisma.sql`minute >= ${from} AND minute < ${to} ${app ? Prisma.sql`AND app = ${app}` : Prisma.empty}`;

type TotalsRow = { count: bigint | null; e5: bigint | null; e4: bigint | null; p95: number | null; avg: number | null };

const totalsSelect = Prisma.sql`sum(count) AS count, sum("errors5xx") AS e5, sum("errors4xx") AS e4,
  sum("p95Ms" * count) / NULLIF(sum(count), 0) AS p95, sum("sumMs") / NULLIF(sum(count), 0) AS avg`;

async function apiTotals(from: Date, to: Date, app?: string) {
  const [row] = await prisma.$queryRaw<TotalsRow[]>`SELECT ${totalsSelect} FROM "ApiMetricMinute" WHERE ${apiWhere(from, to, app)}`;
  return totalsFromRow(row);
}

function totalsFromRow(row: TotalsRow | undefined) {
  const count = Number(row?.count ?? 0);
  return {
    requests: count,
    errors5xx: Number(row?.e5 ?? 0),
    errors4xx: Number(row?.e4 ?? 0),
    errorRatePct: count ? round((Number(row?.e5 ?? 0) / count) * 100, 2) : null,
    p95Ms: round(row?.p95),
    avgMs: round(row?.avg),
  };
}

async function business(from: Date, to: Date) {
  const now = new Date();
  const [ordersToday, created, paid, cashfreeFailures, pendingOtp] = await prisma.$transaction([
    prisma.order.count({ where: { createdAt: { gte: istDayStart(now) } } }),
    prisma.order.count({ where: { channel: "ONLINE", createdAt: { gte: from, lt: to } } }),
    prisma.order.count({ where: { channel: "ONLINE", createdAt: { gte: from, lt: to }, paidAt: { not: null } } }),
    prisma.payment.count({ where: { provider: "CASHFREE", status: "FAILED", createdAt: { gte: from, lt: to } } }),
    prisma.otpRequest.count({ where: { expiresAt: { gt: now }, sentAt: null } }),
  ]);
  return {
    ordersToday,
    checkoutsCreated: created,
    checkoutsPaid: paid,
    checkoutSuccessPct: created ? round((paid / created) * 100) : null,
    cashfreeFailures,
    pendingOtp,
  };
}

adminDevRouter.get("/summary", async (req, res) => {
  const { from, to } = parseRange(req.query);
  const app = parseApp(req.query);
  const [webVitals, api, biz] = await Promise.all([rumByMetric({ from, to, app }), apiTotals(from, to, app), business(from, to)]);
  res.json({ from, to, app: app ?? null, webVitals, api, business: biz });
});

const rumQuery = z.object({
  route: z.string().max(100).optional(),
  device: z.enum(DEVICES).optional(),
});

adminDevRouter.get("/rum", async (req, res) => {
  const { from, to, bucket } = parseRange(req.query);
  const { route, device } = rumQuery.parse(req.query);
  const app = parseApp(req.query);
  const f = { from, to, app, route, device };
  const routeRows = await prisma.$queryRaw<{ route: string; metric: string; samples: bigint; p75: number }[]>`
    SELECT route, metric, count(*) AS samples, percentile_cont(0.75) WITHIN GROUP (ORDER BY value) AS p75
    FROM "RumSample" WHERE ${rumWhere(f)} GROUP BY route, metric`;
  const trendRows = await prisma.$queryRaw<{ t: Date; metric: string; samples: bigint; p75: number }[]>`
    SELECT date_trunc(${bucket}, "createdAt") AS t, metric, count(*) AS samples,
      percentile_cont(0.75) WITHIN GROUP (ORDER BY value) AS p75
    FROM "RumSample" WHERE ${rumWhere(f)} GROUP BY 1, 2 ORDER BY 1`;

  const routes = new Map<string, { route: string; samples: number; p75: Record<string, number | null> }>();
  for (const r of routeRows) {
    const entry = routes.get(r.route) ?? { route: r.route, samples: 0, p75: Object.fromEntries(RUM_METRICS.map((m) => [m, null])) };
    entry.samples += Number(r.samples);
    entry.p75[r.metric] = round(r.p75, r.metric === "CLS" ? 3 : 0);
    routes.set(r.route, entry);
  }
  const trend = new Map<string, { t: string; p75: Record<string, number | null> }>();
  for (const r of trendRows) {
    const t = new Date(r.t).toISOString();
    const entry = trend.get(t) ?? { t, p75: Object.fromEntries(RUM_METRICS.map((m) => [m, null])) };
    entry.p75[r.metric] = round(r.p75, r.metric === "CLS" ? 3 : 0);
    trend.set(t, entry);
  }
  res.json({
    from,
    to,
    bucket,
    app: app ?? null,
    metrics: await rumByMetric(f),
    routes: [...routes.values()].sort((a, b) => b.samples - a.samples),
    trend: [...trend.values()],
  });
});

adminDevRouter.get("/api", async (req, res) => {
  const { from, to, bucket } = parseRange(req.query);
  const app = parseApp(req.query);
  // p95 across minutes is a count-weighted average of the per-minute p95s: an approximation, not an exact percentile.
  const routeRows = await prisma.$queryRaw<
    { method: string; route: string; count: bigint; e5: bigint; e4: bigint; p95: number; p99: number; avg: number; max: number }[]
  >`
    SELECT method, route, sum(count) AS count, sum("errors5xx") AS e5, sum("errors4xx") AS e4,
      sum("p95Ms" * count) / sum(count) AS p95, sum("p99Ms" * count) / sum(count) AS p99,
      sum("sumMs") / sum(count) AS avg, max("maxMs") AS max
    FROM "ApiMetricMinute" WHERE ${apiWhere(from, to, app)}
    GROUP BY method, route ORDER BY p95 DESC LIMIT 50`;
  const trendRows = await prisma.$queryRaw<{ t: Date; count: bigint; e5: bigint; p95: number }[]>`
    SELECT date_trunc(${bucket}, minute) AS t, sum(count) AS count, sum("errors5xx") AS e5,
      sum("p95Ms" * count) / sum(count) AS p95
    FROM "ApiMetricMinute" WHERE ${apiWhere(from, to, app)} GROUP BY 1 ORDER BY 1`;
  res.json({
    from,
    to,
    bucket,
    app: app ?? null,
    totals: await apiTotals(from, to, app),
    routes: routeRows.map((r) => {
      const count = Number(r.count);
      return {
        method: r.method,
        route: r.route,
        requests: count,
        errors5xx: Number(r.e5),
        errors4xx: Number(r.e4),
        errorRatePct: count ? round((Number(r.e5) / count) * 100, 2) : 0,
        p95Ms: round(r.p95),
        p99Ms: round(r.p99),
        avgMs: round(r.avg),
        maxMs: round(r.max),
      };
    }),
    trend: trendRows.map((r) => ({ t: new Date(r.t).toISOString(), requests: Number(r.count), errors5xx: Number(r.e5), p95Ms: round(r.p95) })),
  });
});

adminDevRouter.get("/health", async (_req, res) => {
  res.json({ health: await serverHealth() });
});

adminDevRouter.get("/errors", async (req, res) => {
  const { from, to } = parseRange(req.query);
  const app = parseApp(req.query);
  const errors = await prisma.apiErrorLog.findMany({
    where: { createdAt: { gte: from, lt: to }, ...(app && { app }) },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  res.json({ from, to, app: app ?? null, errors });
});

/** Side-by-side comparison of every system: API volume, latency and 5xx rate, plus RUM p75 per metric. */
adminDevRouter.get("/apps", async (req, res) => {
  const { from, to } = parseRange(req.query);
  const apiRows = await prisma.$queryRaw<(TotalsRow & { app: string })[]>`
    SELECT app, ${totalsSelect} FROM "ApiMetricMinute" WHERE ${apiWhere(from, to)} GROUP BY app`;
  const rumRows = await prisma.$queryRaw<{ app: string; metric: string; samples: bigint; p75: number }[]>`
    SELECT app, metric, count(*) AS samples, percentile_cont(0.75) WITHIN GROUP (ORDER BY value) AS p75
    FROM "RumSample" WHERE ${rumWhere({ from, to })} GROUP BY app, metric`;
  const apps = APP_TAGS.map((app) => {
    const rum = rumRows.filter((r) => r.app === app);
    const byMetric = (m: string) => rum.find((r) => r.metric === m);
    return {
      app,
      api: totalsFromRow(apiRows.find((r) => r.app === app)),
      rum: {
        samples: rum.reduce((n, r) => n + Number(r.samples), 0),
        p75: Object.fromEntries(RUM_METRICS.map((m) => [m, byMetric(m) ? round(byMetric(m)?.p75, m === "CLS" ? 3 : 0) : null])),
        samplesByMetric: Object.fromEntries(RUM_METRICS.map((m) => [m, Number(byMetric(m)?.samples ?? 0)])),
      },
    };
  });
  res.json({ from, to, apps });
});

const IST_OFFSET_MS = 330 * 60_000;
const istYmd = (at: Date) => new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
const BUSINESS_PERIODS = [
  { id: "today", days: 1 },
  { id: "7d", days: 7 },
  { id: "30d", days: 30 },
] as const;

/** A period ending now that starts at IST midnight `days - 1` days ago. Revenue is in paise, from the ops sales report. */
async function businessPeriod(id: string, days: number, now: Date) {
  const start = new Date(istDayStart(now).getTime() - (days - 1) * DAY_MS);
  const since = { gte: start };
  const [sales, transfersSent, transfersReceived, newCustomers, otpRequests] = await Promise.all([
    salesReport({ from: istYmd(start), to: istYmd(now), groupBy: "day" }),
    prisma.stockTransfer.count({ where: { sentAt: since } }),
    prisma.stockTransfer.count({ where: { receivedAt: since } }),
    prisma.customer.count({ where: { createdAt: since } }),
    prisma.otpRequest.count({ where: { createdAt: since } }),
  ]);
  return {
    period: id,
    from: start,
    website: sales.byChannel.ONLINE,
    pos: { ...sales.byChannel.POS, byShop: sales.byLocation },
    transfers: { sent: transfersSent, received: transfersReceived },
    newCustomers,
    otpRequests,
  };
}

/** Cross-system business numbers for the developer overview: today, last 7 and last 30 IST days, plus current stock and CMS. */
adminDevRouter.get("/business", async (_req, res) => {
  const now = new Date();
  const periods = [];
  // One period at a time keeps this to a handful of concurrent queries on the shared pool.
  for (const p of BUSINESS_PERIODS) periods.push(await businessPeriod(p.id, p.days, now));
  const low = await lowStock();
  const byLocation = new Map<number, { locationId: number; name: string; code: string; count: number }>();
  for (const item of low.items) {
    const entry = byLocation.get(item.location.id) ?? { locationId: item.location.id, name: item.location.name, code: item.location.code, count: 0 };
    entry.count += 1;
    byLocation.set(item.location.id, entry);
  }
  const [banners, bannersActive, sections, sectionsActive, pages, pagesPublished, posts, postsPublished] = await prisma.$transaction([
    prisma.cmsBanner.count(),
    prisma.cmsBanner.count({ where: { isActive: true } }),
    prisma.cmsSection.count(),
    prisma.cmsSection.count({ where: { isActive: true } }),
    prisma.cmsPage.count(),
    prisma.cmsPage.count({ where: { isPublished: true } }),
    prisma.cmsPost.count(),
    prisma.cmsPost.count({ where: { isPublished: true } }),
  ]);
  res.json({
    generatedAt: now,
    periods,
    lowStock: [...byLocation.values()],
    cms: {
      banners: { total: banners, active: bannersActive },
      sections: { total: sections, active: sectionsActive },
      pages: { total: pages, published: pagesPublished },
      posts: { total: posts, published: postsPublished },
    },
  });
});
