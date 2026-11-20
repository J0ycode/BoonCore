import { ensurePastDaysFinal } from "../pos/service.js";
import { runBackup } from "./backup.js";
import { runDailySummary } from "./dailySummary.js";
import { istClock, safeMessage } from "./runs.js";
import { recordUptimeCheck, UPTIME_INTERVAL_MS, uptimeError } from "./uptime.js";

/** 21:30 IST until midnight: a start-up later that evening still sends today's summary. */
export const SUMMARY_FROM_MINUTES = 21 * 60 + 30;
/** 02:30 to 06:00 IST: quiet hours for the nightly backup. */
export const BACKUP_FROM_MINUTES = 2 * 60 + 30;
export const BACKUP_UNTIL_MINUTES = 6 * 60;

/** Which daily jobs are due at this moment (IST). Each job's own JobRun lock stops a second run that day. */
export function dueJobs(now: Date) {
  const { minutes } = istClock(now);
  return {
    dailySummary: minutes >= SUMMARY_FROM_MINUTES,
    backup: minutes >= BACKUP_FROM_MINUTES && minutes < BACKUP_UNTIL_MINUTES,
  };
}

let busy = false;

async function tick() {
  if (busy) return;
  busy = true;
  try {
    const now = new Date();
    const due = dueJobs(now);
    if (due.dailySummary) await runDailySummary(now);
    if (due.backup) await runBackup(istClock(now).ymd, now);
    // Closes yesterday's shop days soon after IST midnight; a no-op for the rest of the day.
    await ensurePastDaysFinal(now);
  } catch (err) {
    console.error(`[scheduler] ${safeMessage(err)}`);
  } finally {
    busy = false;
  }
}

/**
 * In-process scheduler: checks the IST clock every minute, and records an uptime check every 5 minutes. Past shop days
 * are also finalized right at start-up, so a restart never leaves one open.
 */
export function startScheduledJobs(port: number) {
  ensurePastDaysFinal().catch((err: unknown) => console.error(`[scheduler] ${safeMessage(err)}`));
  const jobs = setInterval(() => void tick(), 60_000);
  jobs.unref();
  const uptime = setInterval(() => {
    recordUptimeCheck(port).catch(uptimeError);
  }, UPTIME_INTERVAL_MS);
  uptime.unref();
  return [jobs, uptime];
}
