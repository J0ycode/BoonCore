import argon2 from "argon2";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import { setMailer, type MailMessage } from "../../lib/mailer.js";
import { prisma } from "../../lib/prisma.js";
import { resetServiceSettingsCache } from "../../lib/serviceSettings.js";
import { loginIpLimiter } from "../admin/routes.js";
import { backupTools, runBackup, selectRetention } from "./backup.js";
import { collectDailySummary, formatDailySummary, runDailySummary } from "./dailySummary.js";
import { r2Api, signRequest } from "./r2.js";
import { istClock } from "./runs.js";
import { dueJobs } from "./scheduler.js";
import { incidents, slotOf, uptimePercent } from "./uptime.js";

// Integration tests against the dev database. Job runs use run keys starting "jobtest-"; users "jobs-test-".
const app = createApp();
const password = "jobs-test-password";
const R2_ENV = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"] as const;
const saved = Object.fromEntries(["SMTP_HOST", ...R2_ENV].map((k) => [k, process.env[k]]));
const sent: MailMessage[] = [];

async function cleanup() {
  await prisma.jobRun.deleteMany({ where: { OR: [{ runKey: { startsWith: "jobtest-" } }, { runKey: { startsWith: "2099-" } }] } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "jobs-test-" } } });
  await prisma.setting.deleteMany({ where: { key: { startsWith: "dailySummary." } } });
}

const restoreEnv = () => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetServiceSettingsCache();
};

beforeAll(async () => {
  await cleanup();
  const passwordHash = await argon2.hash(password);
  await prisma.user.create({ data: { username: "jobs-test-owner", name: "Jobs Owner", role: "OWNER", passwordHash, email: "jobs-test-owner@boonbaby.test" } });
  await prisma.user.create({ data: { username: "jobs-test-staff", name: "Jobs Staff", role: "STAFF", passwordHash } });
  setMailer({ name: "test", send: async (m) => void sent.push(m) });
});

afterEach(() => {
  vi.restoreAllMocks();
  restoreEnv();
  sent.length = 0;
});

afterAll(async () => {
  setMailer(null);
  await cleanup();
  await prisma.$disconnect();
});

async function login(username: string) {
  loginIpLimiter.reset();
  const agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
  return agent;
}

describe("/api/health", () => {
  it("answers 200 with no data when the database responds", async () => {
    const res = await request(app).get("/api/health").expect(200);
    expect(res.body).toEqual({ status: "ok" });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("answers 503 when the database does not", async () => {
    vi.spyOn(prisma, "$queryRaw").mockRejectedValueOnce(new Error("connection refused"));
    const res = await request(app).get("/api/health").expect(503);
    expect(JSON.stringify(res.body)).not.toContain("connection refused");
  });
});

describe("scheduler clock", () => {
  it("runs the summary from 21:30 IST and the backup between 02:30 and 06:00 IST", () => {
    expect(dueJobs(new Date("2026-11-17T16:00:00Z"))).toEqual({ dailySummary: true, backup: false }); // 21:30 IST
    expect(dueJobs(new Date("2026-11-17T15:59:00Z"))).toEqual({ dailySummary: false, backup: false });
    expect(dueJobs(new Date("2026-11-17T21:00:00Z"))).toEqual({ dailySummary: false, backup: true }); // 02:30 IST
    expect(dueJobs(new Date("2026-11-18T00:30:00Z"))).toEqual({ dailySummary: false, backup: false }); // 06:00 IST
    expect(istClock(new Date("2026-11-17T19:00:00Z")).ymd).toBe("2026-11-18");
  });
});

describe("daily summary email", () => {
  const at = new Date("2099-01-05T16:05:00Z"); // 21:35 IST

  it("skips without SMTP and claims nothing", async () => {
    delete process.env.SMTP_HOST;
    resetServiceSettingsCache();
    expect(await runDailySummary(at)).toBe("skipped");
    expect(await prisma.jobRun.count({ where: { job: "daily-summary", runKey: "2099-01-05" } })).toBe(0);
  });

  it("sends once per IST day to the owner emails, even when called again", async () => {
    process.env.SMTP_HOST = "smtp.test";
    resetServiceSettingsCache();
    expect(await runDailySummary(at)).toBe("sent");
    expect(await runDailySummary(new Date(at.getTime() + 60_000))).toBe("already");
    const results = await Promise.all([runDailySummary(at), runDailySummary(at)]);
    expect(results).toEqual(["already", "already"]);
    const mine = sent.filter((m) => m.to === "jobs-test-owner@boonbaby.test");
    expect(mine).toHaveLength(1);
    expect(mine[0].subject).toContain("2099-01-05");
    const run = await prisma.jobRun.findUniqueOrThrow({ where: { job_runKey: { job: "daily-summary", runKey: "2099-01-05" } } });
    expect(run.status).toBe("OK");
  });

  it("does nothing when turned off in ops, and uses saved recipients", async () => {
    process.env.SMTP_HOST = "smtp.test";
    resetServiceSettingsCache();
    const owner = await login("jobs-test-owner");
    await owner.put("/api/admin/system/daily-summary").send({ enabled: false, recipients: "a@boonbaby.test, b@boonbaby.test" }).expect(200);
    expect(await runDailySummary(new Date("2099-01-06T16:05:00Z"))).toBe("skipped");
    await owner.put("/api/admin/system/daily-summary").send({ enabled: true, recipients: "a@boonbaby.test,b@boonbaby.test" }).expect(200);
    await owner.post("/api/admin/system/daily-summary/test").expect(200);
    expect(sent.map((m) => m.to).sort()).toEqual(["a@boonbaby.test", "b@boonbaby.test"]);
    await owner.put("/api/admin/system/daily-summary").send({ enabled: true, recipients: "not-an-email" }).expect(400);
    // STAFF cannot see or change it.
    const staff = await login("jobs-test-staff");
    await staff.get("/api/admin/system/daily-summary").expect(403);
  });

  it("reports sales, to-do counts, attendance and staff activity", async () => {
    const summary = await collectDailySummary("2099-01-05");
    expect(summary.attendance.absent).toContain("Jobs Staff");
    const { subject, text } = formatDailySummary({
      ...summary,
      pos: { orders: 2, revenue: 150_000, byShop: [{ locationId: 1, name: "Nenmara", orders: 2, revenue: 150_000 }] },
      online: { orders: 1, revenue: 50_000 },
      total: { orders: 3, revenue: 200_000, discount: 10_000 },
      topProducts: [{ productId: 1, name: "Muslin swaddle", qty: 3, revenue: 90_000 }],
      ordersToPack: 4,
      lowStockCount: 7,
      refundsToDo: { count: 1, amount: 49_900 },
      cashWithdrawals: [{ amount: 100_000, category: "Owner", createdByName: "Asha", approverName: "Owner", createdAt: new Date("2099-01-05T10:00:00Z"), location: { name: "Nenmara" } }],
    });
    expect(subject).toBe("Boon Baby daily summary 2099-01-05: Rs 2,000.00");
    for (const line of [
      "  - Nenmara: Rs 1,500.00 (2 bill(s))",
      "Website: Rs 500.00 from 1 order(s)",
      "  - Muslin swaddle: 3 sold, Rs 900.00",
      "Website orders waiting to pack: 4",
      "Low-stock items: 7",
      "Refunds to do: 1 (Rs 499.00)",
      "Cash withdrawals: 1",
    ]) {
      expect(text).toContain(line);
    }
    expect(text).toMatch(/Absent \(\d+\): .*Jobs Staff/);
  });
});

describe("R2 backups", () => {
  it("keeps 14 daily and 8 weekly backups", () => {
    const dates = Array.from({ length: 120 }, (_, i) => new Date(Date.UTC(2026, 10, 17) - i * 86_400_000).toISOString().slice(0, 10));
    const { keep, remove } = selectRetention(dates);
    expect(keep.slice(0, 14)).toEqual(dates.slice(0, 14));
    // The 14 daily backups reach back to Wednesday 2026-11-04; the weekly ones are the Sundays of the 8 weeks before.
    const weekly = keep.filter((d) => !dates.slice(0, 14).includes(d));
    expect(weekly).toEqual(["2026-11-01", "2026-10-25", "2026-10-18", "2026-10-11", "2026-10-04", "2026-09-27", "2026-09-20", "2026-09-13"]);
    expect(keep).toHaveLength(22);
    expect(keep.length + remove.length).toBe(120);
    expect(selectRetention(["2026-01-01", "2026-01-01"]).keep).toEqual(["2026-01-01"]);
  });

  it("does nothing until all four R2 settings are set", async () => {
    for (const key of R2_ENV) delete process.env[key];
    process.env.R2_ACCOUNT_ID = "acc";
    resetServiceSettingsCache();
    const dump = vi.spyOn(backupTools, "dumpDatabase");
    expect(await runBackup("jobtest-disabled")).toEqual({ status: "disabled" });
    expect(dump).not.toHaveBeenCalled();
    expect(await prisma.jobRun.count({ where: { runKey: "jobtest-disabled" } })).toBe(0);
    const owner = await login("jobs-test-owner");
    const res = await owner.get("/api/admin/system/backups").expect(200);
    expect(res.body.configured).toBe(false);
    await owner.post("/api/admin/system/backups/run").expect(400);
  });

  it("uploads both archives, applies retention and never exposes the secret", async () => {
    Object.assign(process.env, { R2_ACCOUNT_ID: "acc123", R2_ACCESS_KEY_ID: "AKIDTEST", R2_SECRET_ACCESS_KEY: "super-secret-value-123", R2_BUCKET: "bb" });
    resetServiceSettingsCache();
    vi.spyOn(backupTools, "dumpDatabase").mockResolvedValue();
    vi.spyOn(backupTools, "archiveUploads").mockResolvedValue();
    const put = vi.spyOn(r2Api, "putFile").mockResolvedValue(2_097_152);
    const old = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 10, 17) - i * 86_400_000).toISOString().slice(0, 10));
    vi.spyOn(r2Api, "list").mockResolvedValue(old.flatMap((d) => [{ key: `backups/${d}/db.sql.gz`, size: 1 }, { key: `backups/${d}/uploads.tar.gz`, size: 1 }]));
    const removed: string[] = [];
    vi.spyOn(r2Api, "remove").mockImplementation(async (_cfg, key) => void removed.push(key));

    const result = await runBackup("jobtest-ok", new Date("2026-11-17T21:00:00Z"));
    expect(result.status).toBe("ok");
    expect(put.mock.calls.map((c) => c[1])).toEqual(["backups/2026-11-18/db.sql.gz", "backups/2026-11-18/uploads.tar.gz"]);
    const removedDays = new Set(removed.map((k) => k.split("/")[1]));
    expect(removedDays.size).toBe(30 - selectRetention(old).keep.length);
    expect(await runBackup("jobtest-ok")).toEqual({ status: "already" });

    const owner = await login("jobs-test-owner");
    const res = await owner.get("/api/admin/system/backups").expect(200);
    expect(res.body.configured).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain("super-secret-value-123");
    expect(res.body.runs.find((r: { runKey: string }) => r.runKey === "jobtest-ok")).toMatchObject({ status: "OK", sizeBytes: 4_194_304 });
  });

  it("records a failure with a safe message", async () => {
    Object.assign(process.env, { R2_ACCOUNT_ID: "acc123", R2_ACCESS_KEY_ID: "AKIDTEST", R2_SECRET_ACCESS_KEY: "super-secret-value-123", R2_BUCKET: "bb" });
    resetServiceSettingsCache();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(backupTools, "dumpDatabase").mockRejectedValue(new Error("pg_dump failed (exit 1): connection refused"));
    const result = await runBackup("jobtest-fail");
    expect(result).toEqual({ status: "failed", detail: "pg_dump failed (exit 1): connection refused" });
    expect((await prisma.jobRun.findFirstOrThrow({ where: { runKey: "jobtest-fail" } })).status).toBe("FAILED");
  });

  it("signs requests with SigV4 without putting the secret in them", () => {
    const signed = signRequest(
      { accountId: "acc", accessKeyId: "AKID", secretAccessKey: "s3cr3t-value", bucket: "bb" },
      "GET",
      "",
      { "list-type": "2", prefix: "backups/" },
      new Date("2026-11-17T21:00:00Z"),
    );
    expect(signed.url).toBe("https://acc.r2.cloudflarestorage.com/bb?list-type=2&prefix=backups%2F");
    expect(signed.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKID\/20261117\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
    expect(JSON.stringify(signed)).not.toContain("s3cr3t-value");
  });
});

describe("uptime", () => {
  const t0 = new Date("2026-11-17T00:00:00Z");
  const slot = (i: number) => new Date(t0.getTime() + i * 5 * 60_000);

  it("counts failed and missing 5-minute windows as down", () => {
    const rows = [0, 1, 2, 3, 6, 7].map((i) => ({ slot: slot(i), ok: i !== 3, detail: i === 3 ? "database not answering" : null }));
    // Windows 0-7: 0,1,2,6,7 ok; 3 failed; 4,5 missing.
    expect(uptimePercent(rows, t0, slot(7), t0)).toBe(62.5);
    expect(slotOf(new Date(t0.getTime() + 7 * 60_000))).toEqual(slot(1));
    const found = incidents(rows);
    expect(found.map((i) => i.reason)).toEqual(["No checks recorded (server or API down)", "database not answering"]);
    expect(uptimePercent([], t0, slot(3), null)).toBeNull();
  });

  it("serves the overview to the owner", async () => {
    const owner = await login("jobs-test-owner");
    const res = await owner.get("/api/admin/system/uptime").expect(200);
    expect(res.body).toHaveProperty("uptime24h");
    expect(Array.isArray(res.body.incidents)).toBe(true);
  });
});
