import { Router } from "express";
import { z } from "zod";
import { audit } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../middleware/error.js";
import { assertCurrentPassword, currentPassword } from "../credentials/reauth.js";
import { createNotification, istTime, notifyInBackground } from "../security/notify.js";
import {
  FULL_SHA,
  appliedMigrations,
  currentSha,
  currentVersion,
  expireStaleRequests,
  migrationsNewerThan,
  readReleases,
  rollbackSelect,
} from "./service.js";

/** Mounted at /api/admin/releases behind requireStaff + requireRole(access.dev), DEVELOPER only (see app.ts). */
export const releasesRouter = Router();

/** The running version and its release entry (null when this build was not deployed by push.sh). */
releasesRouter.get("/current", async (_req, res) => {
  const sha = currentSha();
  const { releases } = await readReleases();
  res.json({ sha, shortSha: sha?.slice(0, 7) ?? null, version: currentVersion(), release: releases.find((r) => r.sha === sha) ?? null });
});

/** Release history (newest first) with what each rollback would leave applied, and recent rollback requests. */
releasesRouter.get("/", async (_req, res) => {
  await expireStaleRequests();
  const [{ configured, releases }, applied, rollbacks] = await Promise.all([
    readReleases(),
    appliedMigrations(),
    prisma.releaseRollback.findMany({ orderBy: { id: "desc" }, take: 10, select: rollbackSelect }),
  ]);
  const sha = currentSha();
  res.json({
    configured,
    current: { sha, shortSha: sha?.slice(0, 7) ?? null, version: currentVersion() },
    appliedMigrations: applied,
    releases: releases.map((r) => ({ ...r, isCurrent: r.sha === sha, migrationsNewerThanRelease: migrationsNewerThan(r, applied) })),
    rollbacks,
  });
});

const rollbackBody = z.object({
  sha: z.string().trim().toLowerCase().regex(FULL_SHA, "Pick a release from the list"),
  currentPassword,
  /** The database is never rolled back: newer migrations stay applied under the older code. */
  acknowledgeDatabase: z.literal(true, { error: "Tick the box to confirm the database is not rolled back" }),
});

/** Records a rollback request. The host-side watcher (deploy/rollback-watcher.sh) carries it out within a minute. */
releasesRouter.post("/rollback", async (req, res) => {
  const { sha, currentPassword: password } = rollbackBody.parse(req.body);
  await assertCurrentPassword(req.staff!.id, password);
  const { releases } = await readReleases();
  const target = releases.find((r) => r.sha === sha);
  if (!target) throw new HttpError(404, "That release is not in the release history");
  const running = currentSha();
  if (sha === running) throw new HttpError(409, "That release is already live");

  await expireStaleRequests();
  const active = await prisma.releaseRollback.findFirst({ where: { status: { in: ["PENDING", "RUNNING"] } }, select: { id: true } });
  if (active) throw new HttpError(409, "A rollback is already waiting or running. Wait for it to finish.");

  const user = await prisma.user.findUnique({ where: { id: req.staff!.id }, select: { name: true } });
  const name = user?.name ?? "A developer";
  const rollback = await prisma.releaseRollback.create({
    data: { targetSha: sha, fromSha: running, requestedById: req.staff!.id, requestedByName: name },
    select: rollbackSelect,
  });
  await audit(req, { action: "release.rollback_request", targetType: "release", targetId: sha.slice(0, 7) });
  notifyInBackground(() =>
    createNotification({
      // LOGIN reaches owners and developers (SECURITY is developer-only), and owners must hear about a rollback.
      category: "LOGIN",
      kind: "release-rollback",
      key: `release-rollback-${rollback.id}`,
      summary: `${name} asked to roll the website back to version ${target.shortSha} (${target.subject}) at ${istTime(rollback.createdAt)}`,
      app: "ops",
      actorUserId: req.staff!.id,
      dedupeKey: `release-rollback-${rollback.id}`,
    }),
  );
  res.status(201).json({ rollback });
});
