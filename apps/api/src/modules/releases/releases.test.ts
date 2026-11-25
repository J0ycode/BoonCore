import argon2 from "argon2";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import type { StaffRole } from "../../generated/prisma/enums.js";
import { prisma } from "../../lib/prisma.js";
import { loginIpLimiter } from "../admin/routes.js";
import { reauthLimiter } from "../credentials/reauth.js";
import { appliedMigrations } from "./service.js";

const app = createApp();
const password = "rel-test-password";
const users: Record<string, StaffRole> = { "rel-developer": "DEVELOPER", "rel-owner": "OWNER", "rel-store-staff": "STORE_STAFF" };

const LIVE = "a".repeat(40);
const OLD = "b".repeat(40);
const UNKNOWN = "c".repeat(40);
const NOTES = "### New\n- Owner-friendly change.";
const release = (sha: string, subject: string, migrations: string[]) => ({
  sha,
  shortSha: sha.slice(0, 7),
  subject,
  deployedAt: "2026-11-20T10:00:00.000Z",
  deployedBy: "tester",
  dirty: false,
  commits: [{ sha, subject, author: "tester", date: "2026-11-20T09:00:00Z" }],
  migrations,
});

let dir = "";
let applied: string[] = [];
const prevEnv = { file: process.env.RELEASES_FILE, sha: process.env.RELEASE_SHA, version: process.env.RELEASE_VERSION };

async function cleanup() {
  await prisma.releaseRollback.deleteMany({ where: { targetSha: { in: [LIVE, OLD, UNKNOWN] } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "rel-" } } });
}

async function login(username: string) {
  loginIpLimiter.reset();
  const agent = request.agent(app);
  await agent.post("/api/admin/auth/login").send({ username, password }).expect(200);
  return agent;
}

beforeAll(async () => {
  await cleanup();
  const passwordHash = await argon2.hash(password);
  for (const [username, role] of Object.entries(users)) {
    await prisma.user.create({ data: { username, name: username, role, passwordHash } });
  }
  applied = await appliedMigrations();
  dir = await mkdtemp(path.join(os.tmpdir(), "bb-releases-"));
  // OLD knows only the first applied migration, so every later one is "newer than" it.
  await writeFile(
    path.join(dir, "releases.json"),
    JSON.stringify({ releases: [{ ...release(LIVE, "Live release", applied), version: "V1.3", notes: NOTES }, release(OLD, "Old release", applied.slice(0, 1)), { sha: "not-a-sha" }] }),
  );
  process.env.RELEASES_FILE = path.join(dir, "releases.json");
  process.env.RELEASE_SHA = LIVE;
  process.env.RELEASE_VERSION = "V1.3";
});

afterAll(async () => {
  await cleanup();
  await rm(dir, { recursive: true, force: true });
  process.env.RELEASES_FILE = prevEnv.file;
  process.env.RELEASE_SHA = prevEnv.sha;
  if (prevEnv.file === undefined) delete process.env.RELEASES_FILE;
  if (prevEnv.sha === undefined) delete process.env.RELEASE_SHA;
  if (prevEnv.version === undefined) delete process.env.RELEASE_VERSION;
  else process.env.RELEASE_VERSION = prevEnv.version;
});

beforeEach(async () => {
  reauthLimiter.reset();
  await prisma.releaseRollback.deleteMany({ where: { targetSha: { in: [LIVE, OLD, UNKNOWN] } } });
});

describe("public version", () => {
  it("returns only the release version and short sha", async () => {
    const res = await request(app).get("/api/version").expect(200);
    expect(res.body).toEqual({ version: "V1.3", commit: LIVE.slice(0, 7) });
  });
});

describe("role guard", () => {
  it("rejects signed-out requests", async () => {
    await request(app).get("/api/admin/releases").expect(401);
    await request(app).post("/api/admin/releases/rollback").send({}).expect(401);
  });

  it.each(["rel-owner", "rel-store-staff"])("rejects %s", async (username) => {
    const agent = await login(username);
    await agent.get("/api/admin/releases").expect(403);
    await agent.get("/api/admin/releases/current").expect(403);
    await agent.post("/api/admin/releases/rollback").send({ sha: OLD, currentPassword: password, acknowledgeDatabase: true }).expect(403);
    expect(await prisma.releaseRollback.count({ where: { targetSha: OLD } })).toBe(0);
  });
});

describe("release history", () => {
  it("lists valid releases with the current badge and the migrations a rollback leaves applied", async () => {
    const agent = await login("rel-developer");
    const res = await agent.get("/api/admin/releases").expect(200);
    expect(res.body.configured).toBe(true);
    expect(res.body.current).toEqual({ sha: LIVE, shortSha: LIVE.slice(0, 7), version: "V1.3" });
    expect(res.body.releases.map((r: { sha: string }) => r.sha)).toEqual([LIVE, OLD]);
    const [live, old] = res.body.releases;
    expect(live.isCurrent).toBe(true);
    expect(live.migrationsNewerThanRelease).toEqual([]);
    expect(old.isCurrent).toBe(false);
    expect(old.migrationsNewerThanRelease).toEqual(applied.slice(1));

    const current = await agent.get("/api/admin/releases/current").expect(200);
    expect(current.body.release.subject).toBe("Live release");
    expect(current.body.release.notes).toBe(NOTES);
    expect(current.body.release.commits).toEqual([{ sha: LIVE, subject: "Live release", author: "tester", date: "2026-11-20T09:00:00Z" }]);
  });

  it("returns release notes and commits, and no notes for releases recorded before them", async () => {
    const agent = await login("rel-developer");
    const res = await agent.get("/api/admin/releases").expect(200);
    const [live, old] = res.body.releases;
    expect(live).toMatchObject({ version: "V1.3", notes: NOTES });
    expect(live.commits).toHaveLength(1);
    expect(old.notes).toBeUndefined();
    expect(old.commits[0]).toMatchObject({ sha: OLD, subject: "Old release" });
  });
});

describe("rollback request", () => {
  const body = { sha: OLD, currentPassword: password, acknowledgeDatabase: true };

  it("validates the sha, the database tick box and the password", async () => {
    const agent = await login("rel-developer");
    await agent.post("/api/admin/releases/rollback").send({ ...body, sha: "main; rm -rf /" }).expect(400);
    await agent.post("/api/admin/releases/rollback").send({ ...body, acknowledgeDatabase: false }).expect(400);
    await agent.post("/api/admin/releases/rollback").send({ sha: OLD, currentPassword: password }).expect(400);
    const wrong = await agent.post("/api/admin/releases/rollback").send({ ...body, currentPassword: "wrong" }).expect(400);
    expect(wrong.body.error).toBe("Your password is incorrect");
    await agent.post("/api/admin/releases/rollback").send({ ...body, sha: UNKNOWN }).expect(404);
    await agent.post("/api/admin/releases/rollback").send({ ...body, sha: LIVE }).expect(409);
    expect(await prisma.releaseRollback.count({ where: { targetSha: { in: [LIVE, OLD, UNKNOWN] } } })).toBe(0);
  });

  it("records a PENDING request, audits it, notifies owners and allows only one at a time", async () => {
    const agent = await login("rel-developer");
    const res = await agent.post("/api/admin/releases/rollback").send({ ...body, sha: OLD.toUpperCase() }).expect(201);
    expect(res.body.rollback).toMatchObject({ targetSha: OLD, fromSha: LIVE, status: "PENDING", requestedByName: "rel-developer" });
    const dev = await prisma.user.findUniqueOrThrow({ where: { username: "rel-developer" } });
    expect(await prisma.auditLog.count({ where: { actorId: dev.id, action: "release.rollback_request", targetId: OLD.slice(0, 7) } })).toBe(1);
    await expect
      .poll(() => prisma.securityAlert.count({ where: { dedupeKey: `release-rollback-${res.body.rollback.id}`, category: "LOGIN" } }))
      .toBe(1);

    await agent.post("/api/admin/releases/rollback").send(body).expect(409);
    const list = await agent.get("/api/admin/releases").expect(200);
    expect(list.body.rollbacks[0]).toMatchObject({ id: res.body.rollback.id, status: "PENDING" });

    await prisma.securityAlert.deleteMany({ where: { dedupeKey: `release-rollback-${res.body.rollback.id}` } });
    await prisma.auditLog.deleteMany({ where: { actorId: dev.id } });
  });

  it("fails a request the watcher never picked up, so a new one can be made", async () => {
    const stale = await prisma.releaseRollback.create({
      data: { targetSha: OLD, fromSha: LIVE, requestedByName: "rel-developer", createdAt: new Date(Date.now() - 31 * 60_000) },
    });
    const agent = await login("rel-developer");
    await agent.get("/api/admin/releases").expect(200);
    expect((await prisma.releaseRollback.findUniqueOrThrow({ where: { id: stale.id } })).status).toBe("FAILED");
    const res = await agent.post("/api/admin/releases/rollback").send(body).expect(201);
    await prisma.securityAlert.deleteMany({ where: { dedupeKey: `release-rollback-${res.body.rollback.id}` } });
  });
});
