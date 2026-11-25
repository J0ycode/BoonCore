import { readFile } from "node:fs/promises";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";

/**
 * Release history written by deploy/push.sh on the host (/opt/boonbaby/releases/releases.json), mounted read-only.
 * Newest first. The API never writes it; the host-side rollback watcher is the only thing that changes what runs.
 */
export const releasesFile = () => process.env.RELEASES_FILE?.trim() || "/data/releases/releases.json";

/** Baked into the api image at build time (Dockerfile ARG RELEASE_SHA), so it always names the code actually running. */
export function currentSha(): string | null {
  const sha = process.env.RELEASE_SHA?.trim().toLowerCase();
  return sha && FULL_SHA.test(sha) ? sha : null;
}

export const FULL_SHA = /^[0-9a-f]{40}$/;

/** The release version ("V1.4") baked in at build time (Dockerfile ARG RELEASE_VERSION from the repo's VERSION file). */
export function currentVersion(): string | null {
  const version = process.env.RELEASE_VERSION?.trim();
  return version && RELEASE_VERSION.test(version) ? version : null;
}

export const RELEASE_VERSION = /^V\d+\.\d+$/;

/** A rollback request not picked up by the watcher within this long is failed, so it never fires by surprise later. */
export const PENDING_EXPIRY_MS = 30 * 60_000;

const commitSchema = z.object({ sha: z.string(), subject: z.string(), author: z.string(), date: z.string() });

const releaseSchema = z.object({
  sha: z.string().regex(FULL_SHA),
  shortSha: z.string().max(40),
  /** Release version ("V1.4"); missing on releases recorded before versioning. */
  version: z.string().regex(RELEASE_VERSION).optional(),
  subject: z.string(),
  deployedAt: z.string(),
  deployedBy: z.string(),
  /** Deployed from a working tree with uncommitted changes: the code is not exactly the commit. */
  dirty: z.boolean().default(false),
  /** Owner-friendly summary (markdown) from RELEASE_NOTES.md; missing on releases recorded before notes. */
  notes: z.string().max(20_000).optional(),
  /** Commits since the previous release, newest first. */
  commits: z.array(commitSchema).default([]),
  /** Prisma migration folder names in this release's code. */
  migrations: z.array(z.string()).default([]),
});

export type Release = z.infer<typeof releaseSchema>;

/** Valid entries of the releases log; a missing file means no release has been recorded yet. Bad entries are skipped. */
export async function readReleases(): Promise<{ configured: boolean; releases: Release[] }> {
  let raw: string;
  try {
    raw = await readFile(releasesFile(), "utf8");
  } catch {
    return { configured: false, releases: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.error("[releases] releases.json is not valid JSON");
    return { configured: true, releases: [] };
  }
  const list = (parsed as { releases?: unknown })?.releases;
  if (!Array.isArray(list)) return { configured: true, releases: [] };
  const releases: Release[] = [];
  for (const entry of list) {
    const r = releaseSchema.safeParse(entry);
    if (r.success) releases.push(r.data);
  }
  return { configured: true, releases };
}

/** Migrations the database has applied, oldest first. Rolling the code back never rolls these back. */
export async function appliedMigrations(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ migration_name: string }[]>`
    SELECT migration_name FROM "_prisma_migrations"
    WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY finished_at, migration_name`;
  return rows.map((r) => r.migration_name);
}

/** Applied migrations the release's code does not know about: they stay applied if that release goes back live. */
export const migrationsNewerThan = (release: Release, applied: string[]) => {
  const known = new Set(release.migrations);
  return applied.filter((m) => !known.has(m));
};

/** Fails PENDING requests the watcher never picked up (not installed or not running). */
export async function expireStaleRequests(now = new Date()) {
  await prisma.releaseRollback.updateMany({
    where: { status: "PENDING", createdAt: { lt: new Date(now.getTime() - PENDING_EXPIRY_MS) } },
    data: { status: "FAILED", finishedAt: now, detail: "Not picked up within 30 minutes. Is the rollback watcher installed on the server?" },
  });
}

export const rollbackSelect = {
  id: true,
  targetSha: true,
  fromSha: true,
  status: true,
  requestedByName: true,
  detail: true,
  createdAt: true,
  startedAt: true,
  finishedAt: true,
} as const;
