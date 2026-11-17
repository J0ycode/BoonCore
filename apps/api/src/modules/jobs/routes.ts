import { Router } from "express";
import { audit } from "../../lib/audit.js";
import { startBackupNow, KEEP_DAILY, KEEP_WEEKLY } from "./backup.js";
import { dailySummaryConfig, dailySummaryConfigBody, saveDailySummaryConfig, sendDailySummaryTest } from "./dailySummary.js";
import { r2Config } from "./r2.js";
import { recentRuns } from "./runs.js";
import { uptimeOverview } from "./uptime.js";

/** Ops "Daily email", "Backups" and "Uptime". Mounted behind requireStaff and DEVELOPER/OWNER (access.full) in app.ts. */
export const systemRouter = Router();

systemRouter.get("/daily-summary", async (_req, res) => {
  res.json({ config: await dailySummaryConfig(), runs: await recentRuns("daily-summary") });
});

systemRouter.put("/daily-summary", async (req, res) => {
  const body = dailySummaryConfigBody.parse(req.body);
  const config = await saveDailySummaryConfig(body);
  await audit(req, { action: "daily_summary.update", targetType: "Setting", targetId: "dailySummary", fields: ["enabled", "recipients"] });
  res.json({ config });
});

systemRouter.post("/daily-summary/test", async (req, res) => {
  const result = await sendDailySummaryTest();
  await audit(req, { action: "daily_summary.test", targetType: "Setting", targetId: "dailySummary" });
  res.json(result);
});

systemRouter.get("/backups", async (_req, res) => {
  // Only whether R2 is set up; no setting value (not even the bucket) leaves the server.
  res.json({ configured: r2Config() !== null, retention: { daily: KEEP_DAILY, weekly: KEEP_WEEKLY }, runs: await recentRuns("backup", 20) });
});

systemRouter.post("/backups/run", async (req, res) => {
  const result = await startBackupNow();
  await audit(req, { action: "backup.run", targetType: "JobRun", targetId: "backup" });
  res.status(202).json(result);
});

systemRouter.get("/uptime", async (_req, res) => {
  res.json(await uptimeOverview());
});
