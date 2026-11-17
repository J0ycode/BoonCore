import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";

export type JobName = "daily-summary" | "backup";

const IST_OFFSET_MS = 330 * 60_000;

/** IST calendar date (YYYY-MM-DD) and minutes since IST midnight. */
export function istClock(now = new Date()) {
  const t = new Date(now.getTime() + IST_OFFSET_MS);
  return { ymd: t.toISOString().slice(0, 10), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

/**
 * Takes the run for (job, runKey). The unique key makes it at most once across restarts and processes: the first
 * insert wins, every other caller gets null.
 */
export async function claimRun(job: JobName, runKey: string): Promise<number | null> {
  try {
    const row = await prisma.jobRun.create({ data: { job, runKey, status: "RUNNING" } });
    return row.id;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return null;
    throw err;
  }
}

export async function finishRun(id: number, status: "OK" | "FAILED" | "SKIPPED", detail: string, sizeBytes?: number) {
  await prisma.jobRun.update({
    where: { id },
    data: { status, detail: detail.slice(0, 500), finishedAt: new Date(), ...(sizeBytes !== undefined && { sizeBytes: BigInt(sizeBytes) }) },
  });
}

/** Recent runs for ops, newest first (sizes as numbers for JSON). */
export async function recentRuns(job: JobName, take = 10) {
  const rows = await prisma.jobRun.findMany({ where: { job }, orderBy: { startedAt: "desc" }, take });
  return rows.map((r) => ({ ...r, sizeBytes: r.sizeBytes === null ? null : Number(r.sizeBytes) }));
}

/** A message safe for logs and ops: one line, no longer than 300 characters. */
export const safeMessage = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/\s+/g, " ").slice(0, 300);
