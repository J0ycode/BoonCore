#!/usr/bin/env node
// Reads RELEASE_NOTES.md (repo root): one "## V1.4 — <date>" section per release, holding "### New/Improved/Fixed" and "- " bullets.
// Usage (from the repo root):
//   node deploy/release-notes.mjs check V1.4       exits 1 unless V1.4 has a section with at least one bullet (deploy/push.sh)
//   node deploy/release-notes.mjs backfill <file>  fills "notes" on releases.json entries that have a version but no notes
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const NOTES_FILE = "RELEASE_NOTES.md";

/** Version ("V1.4") to the markdown under its "## V1.4 ..." heading, up to the next "## " heading. */
export function parseNotes(text) {
  const notes = new Map();
  let version = null;
  let lines = [];
  const flush = () => {
    if (version && !notes.has(version)) notes.set(version, lines.join("\n").trim());
  };
  for (const line of text.replace(/\r/g, "").split("\n")) {
    const heading = /^##(?!#)\s*(.*)$/.exec(line);
    if (heading) {
      flush();
      version = /^(V\d+\.\d+)\b/.exec(heading[1].trim())?.[1] ?? null;
      lines = [];
    } else if (version) {
      lines.push(line);
    }
  }
  flush();
  return notes;
}

/** Notes for the version, or null when RELEASE_NOTES.md is missing, has no section for it, or the section has no bullet. */
export function notesFor(version, file = NOTES_FILE) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  const body = parseNotes(text).get(version);
  return body && /^\s*[-*] \S/m.test(body) ? body : null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [command, arg] = process.argv.slice(2);
  if (command === "check" && arg) {
    if (!notesFor(arg)) {
      console.error(`No release notes for ${arg}. Add a section to ${NOTES_FILE} before deploying, for example:`);
      console.error(`\n## ${arg} — ${new Date().toISOString().slice(0, 10)}\n\n### New\n- What the owner will notice, in plain words.\n`);
      process.exit(1);
    }
  } else if (command === "backfill" && arg) {
    const log = JSON.parse(readFileSync(arg, "utf8"));
    let filled = 0;
    for (const r of Array.isArray(log.releases) ? log.releases : []) {
      const notes = r && !r.notes && r.version ? notesFor(r.version) : null;
      if (notes) {
        r.notes = notes;
        filled++;
      }
    }
    writeFileSync(arg, `${JSON.stringify(log, null, 2)}\n`);
    console.error(`Filled notes on ${filled} release${filled === 1 ? "" : "s"}.`);
  } else {
    console.error("usage: node deploy/release-notes.mjs check <version> | backfill <releases.json>");
    process.exit(2);
  }
}
