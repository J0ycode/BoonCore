import { statfs } from "node:fs/promises";
import { Prisma } from "../../generated/prisma/client.js";
import { uploadDir } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";
import { r2Config } from "./r2.js";
import { safeMessage } from "./runs.js";

export const UPTIME_INTERVAL_MS = 5 * 60_000;
export const UPTIME_KEEP_DAYS = 30;
/** Disk is "low" under 2 GB free or under 10% free. */
const MIN_FREE_BYTES = 2 * 1024 ** 3;
const MIN_FREE_RATIO = 0.1;
/** A nightly backup older than this means last night's run did not succeed. */
export const MAX_BACKUP_AGE_HOURS = 30;

const withTimeout = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms).unref())]);

/** The checks, on one object so tests can replace them with vi.spyOn. */
export const uptimeProbes = {
  /** This process's own /api/health over HTTP: proves the server answers, not just that the code runs. */
  async api(port: number): Promise<boolean> {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(5000) });
      return res.ok;
    } catch {
      return false;
    }
  },
  async db(): Promise<boolean> {
    try {
      await withTimeout(prisma.$queryRaw`SELECT 1`, 3000);
      return true;
    } catch {
      return false;
    }
  },
  async disk(): Promise<{ ok: boolean; freeBytes: number | null }> {
    try {
      const s = await statfs(uploadDir());
      const free = s.bavail * s.bsize;
      const total = s.blocks * s.bsize;
      return { ok: free >= MIN_FREE_BYTES && (total === 0 || free / total >= MIN_FREE_RATIO), freeBytes: free };
    } catch {
      return { ok: false, freeBytes: null };
    }
  },
  /** Null when backups are not configured: then they neither pass nor fail. */
  async backup(now: Date): Promise<{ ok: boolean | null; ageHours: number | null }> {
    if (!r2Config()) return { ok: null, ageHours: null };
    const last = await prisma.jobRun.findFirst({ where: { job: "backup", status: "OK" }, orderBy: { startedAt: "desc" }, select: { finishedAt: true } });
    if (!last?.finishedAt) return { ok: false, ageHours: null };
    const ageHours = Math.floor((now.getTime() - last.finishedAt.getTime()) / 3600_000);
    return { ok: ageHours <= MAX_BACKUP_AGE_HOURS, ageHours };
  },
};

/** Start of the 5-minute window: one row per window, whichever process records it first. */
export const slotOf = (at: Date) => new Date(Math.floor(at.getTime() / UPTIME_INTERVAL_MS) * UPTIME_INTERVAL_MS);

export async function recordUptimeCheck(port: number, now = new Date()) {
  const [apiOk, dbOk, disk, backup] = await Promise.all([uptimeProbes.api(port), uptimeProbes.db(), uptimeProbes.disk(), uptimeProbes.backup(now)]);
  const problems = [
    !apiOk && "API not answering",
    !dbOk && "database not answering",
    !disk.ok && "disk space low",
    backup.ok === false && "no recent backup",
  ].filter(Boolean);
  const data = {
    slot: slotOf(now),
    apiOk,
    dbOk,
    diskOk: disk.ok,
    diskFreeBytes: disk.freeBytes === null ? null : BigInt(disk.freeBytes),
    backupOk: backup.ok,
    backupAgeHours: backup.ageHours,
    ok: problems.length === 0,
    detail: problems.length ? problems.join(", ") : null,
  };
  // Without the database nothing can be stored; the GitHub Actions monitor still sees that outage.
  if (!dbOk) return data;
  try {
    await prisma.uptimeCheck.create({ data });
  } catch (err) {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
  }
  await prisma.uptimeCheck.deleteMany({ where: { slot: { lt: new Date(now.getTime() - UPTIME_KEEP_DAYS * 86_400_000) } } });
  return data;
}

type Row = { slot: Date; ok: boolean; detail: string | null };

/** Uptime % over the window: windows with a failed check and windows with no check at all (server down) both count as down. */
export function uptimePercent(rows: Row[], from: Date, to: Date, firstEver: Date | null): number | null {
  const start = firstEver && firstEver > from ? slotOf(firstEver) : slotOf(from);
  const expected = Math.max(0, Math.floor((slotOf(to).getTime() - start.getTime()) / UPTIME_INTERVAL_MS) + 1);
  if (expected === 0 || !firstEver) return null;
  const ok = rows.filter((r) => r.slot >= start && r.slot <= to && r.ok).length;
  return Math.round((Math.min(ok, expected) / expected) * 10_000) / 100;
}

/** Runs of consecutive failing or missing windows, newest first. */
export function incidents(rows: Row[], limit = 20) {
  const sorted = [...rows].sort((a, b) => a.slot.getTime() - b.slot.getTime());
  const out: { from: Date; to: Date; reason: string }[] = [];
  let prev: Row | null = null;
  for (const row of sorted) {
    const gap = prev && row.slot.getTime() - prev.slot.getTime() > UPTIME_INTERVAL_MS * 2;
    if (gap) out.push({ from: new Date(prev!.slot.getTime() + UPTIME_INTERVAL_MS), to: row.slot, reason: "No checks recorded (server or API down)" });
    if (!row.ok) {
      const last = out.at(-1);
      if (last && !gap && prev && !prev.ok && last.reason === row.detail) last.to = new Date(row.slot.getTime() + UPTIME_INTERVAL_MS);
      else out.push({ from: row.slot, to: new Date(row.slot.getTime() + UPTIME_INTERVAL_MS), reason: row.detail ?? "Check failed" });
    }
    prev = row;
  }
  return out.reverse().slice(0, limit);
}

export async function uptimeOverview(now = new Date()) {
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const dayAgo = new Date(now.getTime() - 86_400_000);
  const [rows, first, latest] = await Promise.all([
    prisma.uptimeCheck.findMany({ where: { slot: { gte: weekAgo } }, orderBy: { slot: "asc" }, select: { slot: true, ok: true, detail: true } }),
    prisma.uptimeCheck.findFirst({ orderBy: { slot: "asc" }, select: { slot: true } }),
    prisma.uptimeCheck.findFirst({ orderBy: { slot: "desc" } }),
  ]);
  return {
    current: latest && { ...latest, diskFreeBytes: latest.diskFreeBytes === null ? null : Number(latest.diskFreeBytes) },
    uptime24h: uptimePercent(rows, dayAgo, now, first?.slot ?? null),
    uptime7d: uptimePercent(rows, weekAgo, now, first?.slot ?? null),
    incidents: incidents(rows),
  };
}

export const uptimeError = (err: unknown) => console.error(`[uptime] check failed: ${safeMessage(err)}`);
