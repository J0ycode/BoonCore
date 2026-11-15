import { statfs } from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { uploadDir } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";

const loopDelay = monitorEventLoopDelay({ resolution: 20 });
loopDelay.enable();

const packageVersion = (() => {
  try {
    const pkg = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version?: string };
    return pkg.version ?? "unknown";
  } catch {
    return "unknown";
  }
})();

const num = (v: unknown) => (typeof v === "bigint" ? Number(v) : typeof v === "number" ? v : Number(v ?? 0));
const ns2ms = (ns: number) => Math.round((ns / 1e6) * 100) / 100;

async function diskUsage() {
  try {
    const s = await statfs(uploadDir());
    const total = s.blocks * s.bsize;
    const free = s.bavail * s.bsize;
    return { path: "uploads", totalBytes: total, freeBytes: free, usedBytes: total - free };
  } catch {
    return null;
  }
}

async function database() {
  const [size] = await prisma.$queryRaw<{ bytes: bigint }[]>`SELECT pg_database_size(current_database()) AS bytes`;
  const [conn] = await prisma.$queryRaw<{ total: bigint; active: bigint }[]>`
    SELECT count(*) AS total, count(*) FILTER (WHERE state = 'active') AS active
    FROM pg_stat_activity WHERE datname = current_database()`;
  const [cache] = await prisma.$queryRaw<{ ratio: number | null }[]>`
    SELECT CASE WHEN sum(blks_hit) + sum(blks_read) = 0 THEN NULL
      ELSE sum(blks_hit)::float8 / (sum(blks_hit) + sum(blks_read)) END AS ratio
    FROM pg_stat_database WHERE datname = current_database()`;
  const tables = await prisma.$queryRaw<{ name: string; bytes: bigint; rows: bigint }[]>`
    SELECT c.relname AS name, pg_total_relation_size(c.oid) AS bytes, c.reltuples::bigint AS rows
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind = 'r' AND n.nspname = current_schema()
    ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 10`;
  const [orders, products, customers] = await Promise.all([prisma.order.count(), prisma.product.count(), prisma.customer.count()]);
  return {
    sizeBytes: num(size?.bytes),
    connections: { total: num(conn?.total), active: num(conn?.active) },
    cacheHitRatio: cache?.ratio ?? null,
    tables: tables.map((t) => ({ name: t.name, bytes: num(t.bytes), rows: Math.max(0, num(t.rows)) })),
    rowCounts: { orders, products, customers },
    slowQueries: await slowQueries(),
  };
}

/** Only when the pg_stat_statements extension is installed; otherwise null. Query text is truncated. */
async function slowQueries() {
  const [ext] = await prisma.$queryRaw<{ present: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_stat_statements') AS present`;
  if (!ext?.present) return null;
  try {
    const rows = await prisma.$queryRaw<{ query: string; calls: bigint; meanMs: number; totalMs: number }[]>`
      SELECT left(query, 200) AS query, calls, mean_exec_time AS "meanMs", total_exec_time AS "totalMs"
      FROM pg_stat_statements ORDER BY mean_exec_time DESC LIMIT 10`;
    return rows.map((r) => ({ query: r.query, calls: num(r.calls), meanMs: num(r.meanMs), totalMs: num(r.totalMs) }));
  } catch {
    return null;
  }
}

/** Live process, host and database health for the developer dashboard. */
export async function serverHealth() {
  const mem = process.memoryUsage();
  return {
    process: {
      uptimeSeconds: Math.round(process.uptime()),
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      heapTotalBytes: mem.heapTotal,
      eventLoopDelayMs: { p50: ns2ms(loopDelay.percentile(50)), p99: ns2ms(loopDelay.percentile(99)), max: ns2ms(loopDelay.max) },
      nodeVersion: process.version,
      version: process.env.BUILD_ID || packageVersion,
    },
    host: {
      loadAvg: os.loadavg(),
      cpuCount: os.availableParallelism(),
      totalMemBytes: os.totalmem(),
      freeMemBytes: os.freemem(),
      disk: await diskUsage(),
    },
    db: await database(),
  };
}

// Restart the event-loop histogram every 10 minutes so p50/p99 describe recent behaviour, not the whole uptime.
setInterval(() => loopDelay.reset(), 600_000).unref();
