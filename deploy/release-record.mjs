#!/usr/bin/env node
// Builds the next releases.json for deploy/push.sh (runs on the deploying machine, from the repo root).
// Usage: node deploy/release-record.mjs <previous releases.json> <output file> <deployer>
// Prints the full shas of releases dropped from the log (their image tags are removed on the server), one per line.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { notesFor } from "./release-notes.mjs";

const KEEP = 10;
const MAX_COMMITS = 50;
const [prevFile, outFile, deployer] = process.argv.slice(2);
if (!prevFile || !outFile || !deployer) {
  console.error("usage: node deploy/release-record.mjs <previous releases.json> <output file> <deployer>");
  process.exit(2);
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

let previous = [];
try {
  const parsed = JSON.parse(readFileSync(prevFile, "utf8"));
  if (Array.isArray(parsed.releases)) previous = parsed.releases.filter((r) => r && /^[0-9a-f]{40}$/.test(r.sha));
} catch {
  // First recorded release, or an unreadable log: start a new one.
}

const sha = git("rev-parse", "HEAD");
// deploy/push.sh has already set VERSION for this release ("1.4" is shown as V1.4).
const version = `V${readFileSync("VERSION", "utf8").trim()}`;
const dirty = git("status", "--porcelain", "--untracked-files=no") !== "";

// Commits since the previous release; the last MAX_COMMITS when that commit is unknown here (or on the first release).
const prevSha = previous[0]?.sha;
let range = ["-n", String(MAX_COMMITS), "HEAD"];
if (prevSha && prevSha !== sha) {
  try {
    git("cat-file", "-e", `${prevSha}^{commit}`);
    range = ["-n", String(MAX_COMMITS), `${prevSha}..HEAD`];
  } catch {
    // Previous release commit not in this clone.
  }
} else if (prevSha === sha) {
  range = ["-n", "1", "HEAD"];
}
const commits = git("log", "--format=%H%x1f%s%x1f%an%x1f%cI", ...range)
  .split("\n")
  .filter(Boolean)
  .map((line) => {
    const [c, subject, author, date] = line.split("\x1f");
    return { sha: c, subject, author, date };
  });

const migrationsDir = path.join("apps", "api", "prisma", "migrations");
const migrations = readdirSync(migrationsDir)
  .filter((name) => statSync(path.join(migrationsDir, name)).isDirectory())
  .sort();

const now = new Date();
const ist = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(now);
const entry = {
  sha,
  shortSha: sha.slice(0, 7),
  version,
  subject: git("log", "-1", "--format=%s"),
  deployedAt: now.toISOString(),
  deployedAtIst: `${ist} IST`,
  deployedBy: deployer,
  dirty,
  // Owner-friendly summary from RELEASE_NOTES.md (deploy/push.sh has checked it exists).
  notes: notesFor(version) ?? undefined,
  commits,
  migrations,
};
// Releases recorded before notes existed get theirs from RELEASE_NOTES.md.
for (const r of previous) {
  if (!r.notes && r.version) r.notes = notesFor(r.version) ?? undefined;
}

// Newest first; a redeploy of the same commit replaces its older entry.
const all = [entry, ...previous.filter((r) => r.sha !== sha)];
const kept = all.slice(0, KEEP);
writeFileSync(outFile, `${JSON.stringify({ releases: kept }, null, 2)}\n`);
for (const r of all.slice(KEEP)) console.log(r.sha);
