import { spawn } from "node:child_process";
import { createWriteStream, existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { uploadDir } from "../../lib/config.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { r2Api, r2Config } from "./r2.js";
import { claimRun, finishRun, istClock, safeMessage } from "./runs.js";

export const BACKUP_PREFIX = "backups/";
export const KEEP_DAILY = 14;
export const KEEP_WEEKLY = 8;
/** A RUNNING row older than this is a run cut off by a restart, not one still going. */
const STALE_RUN_MS = 3 * 3600_000;

/** Monday (YYYY-MM-DD) of the week a date falls in. */
const weekOf = (ymd: string) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};

/**
 * Keeps the newest 14 backup days, plus one per week (that week's newest day) for the 8 weeks before them, so 22 at most.
 * Weeks already holding a daily backup do not count towards the 8. Everything else is removed.
 */
export function selectRetention(dates: string[]): { keep: string[]; remove: string[] } {
  const sorted = [...new Set(dates)].sort().reverse();
  const daily = sorted.slice(0, KEEP_DAILY);
  const keep = new Set(daily);
  const weeks = new Set(daily.map(weekOf));
  let weekly = 0;
  for (const date of sorted.slice(KEEP_DAILY)) {
    if (weekly >= KEEP_WEEKLY) break;
    const week = weekOf(date);
    if (weeks.has(week)) continue;
    weeks.add(week);
    keep.add(date);
    weekly += 1;
  }
  return { keep: sorted.filter((d) => keep.has(d)), remove: sorted.filter((d) => !keep.has(d)) };
}

/** Runs a command and gzips its stdout into `file`. stderr is kept (last 500 characters) for the error message. */
async function gzipCommand(cmd: string, args: string[], env: NodeJS.ProcessEnv, file: string) {
  const child = spawn(cmd, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-500);
  });
  const exited = new Promise<number>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });
  await pipeline(child.stdout, createGzip(), createWriteStream(file, { mode: 0o600 }));
  const code = await exited;
  if (code !== 0) throw new Error(`${cmd} failed (exit ${code}): ${stderr.trim() || "no output"}`);
}

/** The commands, on one object so tests can replace them with vi.spyOn. */
export const backupTools = {
  /** pg_dump of DATABASE_URL as plain SQL, gzipped. The password goes in PGPASSWORD, never on the command line. */
  async dumpDatabase(file: string) {
    const url = new URL(process.env.DATABASE_URL ?? "");
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, PGPASSWORD: decodeURIComponent(url.password) };
    const sslmode = url.searchParams.get("sslmode");
    if (sslmode) env.PGSSLMODE = sslmode;
    await gzipCommand(
      "pg_dump",
      [
        "--no-owner",
        "--no-privileges",
        "-h",
        url.hostname,
        "-p",
        url.port || "5432",
        "-U",
        decodeURIComponent(url.username),
        "-d",
        decodeURIComponent(url.pathname.slice(1)),
      ],
      env,
      file,
    );
  },
  /** The whole uploads directory (product images and the .bills purchase bill files), minus the rebuildable OCR cache. */
  async archiveUploads(file: string) {
    const dir = uploadDir();
    if (!existsSync(dir)) throw new Error("uploads directory not found");
    await gzipCommand("tar", ["-c", "-C", dir, "--exclude=./.ocr-cache", "."], { PATH: process.env.PATH }, file);
  },
};

const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;

export type BackupOutcome = { status: "disabled" | "already" | "ok" | "failed"; detail?: string };

/**
 * One backup: dump + uploads archive to R2 under backups/<IST date>/, then retention. Disabled (no row, nothing run)
 * until all four r2.* settings are set. A scheduled run uses the IST date as its run key, so it happens once a day.
 */
export async function runBackup(runKey: string, now = new Date()): Promise<BackupOutcome> {
  const cfg = r2Config();
  if (!cfg) return { status: "disabled" };
  const running = await prisma.jobRun.findFirst({
    where: { job: "backup", status: "RUNNING", startedAt: { gt: new Date(now.getTime() - STALE_RUN_MS) } },
    select: { id: true },
  });
  if (running) return { status: "already" };
  const id = await claimRun("backup", runKey);
  if (id === null) return { status: "already" };

  const day = istClock(now).ymd;
  const tmp = await mkdtemp(path.join(os.tmpdir(), "bb-backup-"));
  try {
    const dbFile = path.join(tmp, "db.sql.gz");
    const uploadsFile = path.join(tmp, "uploads.tar.gz");
    await backupTools.dumpDatabase(dbFile);
    await backupTools.archiveUploads(uploadsFile);
    const dbSize = await r2Api.putFile(cfg, `${BACKUP_PREFIX}${day}/db.sql.gz`, dbFile, "application/gzip");
    const uploadsSize = await r2Api.putFile(cfg, `${BACKUP_PREFIX}${day}/uploads.tar.gz`, uploadsFile, "application/gzip");

    const objects = await r2Api.list(cfg, BACKUP_PREFIX);
    const dateOf = (key: string) => /^backups\/(\d{4}-\d{2}-\d{2})\//.exec(key)?.[1];
    const { remove } = selectRetention(objects.map((o) => dateOf(o.key)).filter((d): d is string => Boolean(d)));
    const doomed = new Set(remove);
    for (const o of objects) {
      const date = dateOf(o.key);
      if (date && doomed.has(date)) await r2Api.remove(cfg, o.key);
    }
    const detail = `Database ${mb(dbSize)}, uploads ${mb(uploadsSize)}${remove.length ? `; removed ${remove.length} old day(s)` : ""}`;
    await finishRun(id, "OK", detail, dbSize + uploadsSize);
    return { status: "ok", detail };
  } catch (err) {
    const detail = safeMessage(err);
    console.error(`[backup] failed: ${detail}`);
    await finishRun(id, "FAILED", detail);
    return { status: "failed", detail };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/**
 * Ops "Run now". A backup can take minutes, longer than a proxied request may stay open, so it runs in the background
 * and the page follows its JobRun row. Refused while another backup is running.
 */
export async function startBackupNow(): Promise<{ status: "started" }> {
  if (!r2Config()) throw new HttpError(400, "Backups are off: fill in the four R2 settings first");
  const running = await prisma.jobRun.findFirst({
    where: { job: "backup", status: "RUNNING", startedAt: { gt: new Date(Date.now() - STALE_RUN_MS) } },
    select: { id: true },
  });
  if (running) throw new HttpError(409, "A backup is already running");
  runBackup(`manual-${Date.now()}`).catch((err) => console.error(`[backup] manual run failed: ${safeMessage(err)}`));
  return { status: "started" };
}
