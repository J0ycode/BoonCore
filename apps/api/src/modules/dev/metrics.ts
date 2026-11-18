import type { Request, RequestHandler, Response } from "express";
import { prisma } from "../../lib/prisma.js";
import { detectApp } from "./apps.js";

/** Upper bounds (ms) of the latency histogram buckets. Percentiles report the bucket bound, capped at the max seen. */
export const BUCKETS_MS = [
  1, 2, 3, 5, 8, 12, 20, 30, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000, 10_000, 30_000, Infinity,
];
const MAX_KEYS = 5000;
const MAX_ERROR_WRITES_PER_MINUTE = 60;

type Bucket = {
  minute: number;
  app: string;
  method: string;
  route: string;
  count: number;
  errors4xx: number;
  errors5xx: number;
  sumMs: number;
  maxMs: number;
  hist: Uint32Array;
};

export function percentile(hist: Uint32Array, count: number, maxMs: number, q: number): number {
  const target = Math.max(1, Math.ceil(count * q));
  let seen = 0;
  for (let i = 0; i < hist.length; i++) {
    seen += hist[i];
    if (seen >= target) return Math.min(BUCKETS_MS[i], maxMs);
  }
  return maxMs;
}

/** Per-minute, per-app, per-route latency aggregation kept in memory and flushed to ApiMetricMinute. */
export class MetricsAggregator {
  private buckets = new Map<string, Bucket>();
  private errorWindow = { minute: 0, writes: 0 };

  constructor(private now: () => number = Date.now) {}

  record(app: string, method: string, route: string, status: number, ms: number) {
    const minute = Math.floor(this.now() / 60_000) * 60_000;
    const key = `${minute} ${app} ${method} ${route}`;
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= MAX_KEYS) return;
      b = { minute, app, method, route, count: 0, errors4xx: 0, errors5xx: 0, sumMs: 0, maxMs: 0, hist: new Uint32Array(BUCKETS_MS.length) };
      this.buckets.set(key, b);
    }
    b.count += 1;
    if (status >= 500) b.errors5xx += 1;
    else if (status >= 400) b.errors4xx += 1;
    b.sumMs += ms;
    if (ms > b.maxMs) b.maxMs = ms;
    let i = 0;
    while (ms > BUCKETS_MS[i]) i++;
    b.hist[i] += 1;
  }

  /** Allows a bounded number of error-log writes per minute so an error storm cannot flood the database. */
  allowErrorWrite(): boolean {
    const minute = Math.floor(this.now() / 60_000);
    if (this.errorWindow.minute !== minute) this.errorWindow = { minute, writes: 0 };
    this.errorWindow.writes += 1;
    return this.errorWindow.writes <= MAX_ERROR_WRITES_PER_MINUTE;
  }

  /** Removes and returns finished minutes (or everything when `all`), as rows ready to store. */
  drain(all = false) {
    const current = Math.floor(this.now() / 60_000) * 60_000;
    const rows = [];
    for (const [key, b] of this.buckets) {
      if (!all && b.minute >= current) continue;
      this.buckets.delete(key);
      rows.push({
        minute: new Date(b.minute),
        app: b.app,
        method: b.method,
        route: b.route,
        count: b.count,
        errors4xx: b.errors4xx,
        errors5xx: b.errors5xx,
        sumMs: b.sumMs,
        maxMs: b.maxMs,
        p50Ms: percentile(b.hist, b.count, b.maxMs, 0.5),
        p95Ms: percentile(b.hist, b.count, b.maxMs, 0.95),
        p99Ms: percentile(b.hist, b.count, b.maxMs, 0.99),
      });
    }
    return rows;
  }

  /** Writes finished minutes to the database. A minute flushed twice adds its counts and takes the newer percentiles. */
  async flush(all = false) {
    const rows = this.drain(all);
    for (const row of rows) {
      const { minute, app, method, route, ...values } = row;
      await prisma.apiMetricMinute.upsert({
        where: { minute_app_method_route: { minute, app, method, route } },
        create: row,
        update: {
          count: { increment: values.count },
          errors4xx: { increment: values.errors4xx },
          errors5xx: { increment: values.errors5xx },
          sumMs: { increment: values.sumMs },
          maxMs: values.maxMs,
          p50Ms: values.p50Ms,
          p95Ms: values.p95Ms,
          p99Ms: values.p99Ms,
        },
      });
    }
    return rows.length;
  }
}

export const metrics = new MetricsAggregator();

/**
 * Express sets req.route when a route matches, while req.baseUrl still names the mounted router. Capturing both at
 * that moment gives the full pattern (e.g. /api/catalog/products/:slug); after an error the router has reset baseUrl.
 */
type RouteState = { pattern: string | null; params: Record<string, string> };
const routeStates = new WeakMap<Request, RouteState>();

/** The matched route pattern and its params, captured when the route matched (routers reset both on exit). */
export const matchedRoute = (req: Request): RouteState | undefined => routeStates.get(req);

function captureRoutePattern(req: Request) {
  const state: RouteState = { pattern: null, params: {} };
  routeStates.set(req, state);
  let route: unknown = req.route;
  Object.defineProperty(req, "route", {
    configurable: true,
    enumerable: true,
    get: () => route,
    set: (value: unknown) => {
      route = value;
      const path = (value as { path?: unknown } | undefined)?.path;
      if (typeof path === "string") {
        state.pattern = `${req.baseUrl}${path}`;
        state.params = { ...(req.params as Record<string, string>) };
      }
    },
  });
  return state;
}

function errorMessage(res: Response): string {
  const raw = typeof res.locals.errorMessage === "string" ? res.locals.errorMessage : `HTTP ${res.statusCode}`;
  return raw.split("\n")[0].slice(0, 300);
}

/** Records calling app, method, route pattern, status and duration of every /api request. Never throws into the request path. */
export const metricsMiddleware: RequestHandler = (req, res, next) => {
  if (!req.path.startsWith("/api")) return next();
  try {
    const start = process.hrtime.bigint();
    const app = detectApp(req.headers);
    const state = captureRoutePattern(req);
    res.once("finish", () => {
      // Test logins' requests (lib/testSandbox.ts) stay out of the live dashboard and error log.
      if (res.locals.testMode) return;
      try {
        const ms = Number(process.hrtime.bigint() - start) / 1e6;
        const route = state.pattern ?? "unmatched";
        metrics.record(app, req.method, route, res.statusCode, ms);
        if (res.statusCode >= 500 && metrics.allowErrorWrite()) {
          prisma.apiErrorLog
            .create({ data: { app, method: req.method, route, status: res.statusCode, message: errorMessage(res) } })
            .catch((err) => console.error("[metrics] error log write failed", err));
        }
      } catch (err) {
        console.error("[metrics] record failed", err);
      }
    });
  } catch (err) {
    console.error("[metrics] setup failed", err);
  }
  next();
};

const DAY_MS = 86_400_000;
export const RETENTION_DAYS = { rum: 30, api: 14, errors: 7 } as const;
const ERROR_LOG_CAP = 2000;

/** Deletes rows past their retention and keeps the error log under its cap. */
export async function cleanupPerfData(now = new Date()) {
  const before = (days: number) => new Date(now.getTime() - days * DAY_MS);
  await prisma.rumSample.deleteMany({ where: { createdAt: { lt: before(RETENTION_DAYS.rum) } } });
  await prisma.apiMetricMinute.deleteMany({ where: { minute: { lt: before(RETENTION_DAYS.api) } } });
  await prisma.apiErrorLog.deleteMany({ where: { createdAt: { lt: before(RETENTION_DAYS.errors) } } });
  const cutoff = await prisma.apiErrorLog.findFirst({ orderBy: { id: "desc" }, skip: ERROR_LOG_CAP, select: { id: true } });
  if (cutoff) await prisma.apiErrorLog.deleteMany({ where: { id: { lte: cutoff.id } } });
}

/** Flushes API metrics each minute and cleans up old perf rows daily. Timers are unref'd so they never hold the process. */
export function startPerfJobs() {
  const flushTimer = setInterval(() => {
    metrics.flush().catch((err) => console.error("[metrics] flush failed", err));
  }, 60_000);
  flushTimer.unref();
  const cleanupTimer = setInterval(() => {
    cleanupPerfData().catch((err) => console.error("[perf] cleanup failed", err));
  }, DAY_MS);
  cleanupTimer.unref();
  return [flushTimer, cleanupTimer];
}
