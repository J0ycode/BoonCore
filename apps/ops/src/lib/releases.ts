import { request } from './api.ts'
// Bundled at build time: the fallback for releases recorded before notes were stored with them.
import bundledNotesText from '../../../../RELEASE_NOTES.md?raw'

export type ReleaseCommit = { sha: string; subject: string; author: string; date: string }

/** One deploy recorded by deploy/push.sh. */
export type Release = {
  sha: string
  shortSha: string
  /** Release version ("V1.4"); missing on releases recorded before versioning. */
  version?: string
  subject: string
  deployedAt: string
  deployedBy: string
  /** Deployed with uncommitted changes: the code is not exactly the commit. */
  dirty: boolean
  /** Owner-friendly summary (markdown) from RELEASE_NOTES.md; missing on releases recorded before notes. */
  notes?: string
  commits: ReleaseCommit[]
  migrations: string[]
  isCurrent: boolean
  /** Applied in the database but unknown to this release; they stay applied if it goes back live. */
  migrationsNewerThanRelease: string[]
}

export type RollbackStatus = 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED'

export type Rollback = {
  id: number
  targetSha: string
  fromSha: string | null
  status: RollbackStatus
  requestedByName: string
  detail: string | null
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
}

export type ReleasesInfo = {
  /** False until the first push.sh deploy has written releases.json on the server. */
  configured: boolean
  current: { sha: string | null; shortSha: string | null; version: string | null }
  appliedMigrations: string[]
  releases: Release[]
  rollbacks: Rollback[]
}

export const releasesKey = ['ops', 'releases'] as const
export const fetchReleases = () => request<ReleasesInfo>('GET', '/releases')
export const requestRollback = (sha: string, currentPassword: string) =>
  request<{ rollback: Rollback }>('POST', '/releases/rollback', { sha, currentPassword, acknowledgeDatabase: true })

export const isActiveRollback = (r: Rollback) => r.status === 'PENDING' || r.status === 'RUNNING'

/** Version ("V1.4") to the markdown under its "## V1.4 ..." heading in RELEASE_NOTES.md (same rules as deploy/release-notes.mjs). */
export function parseReleaseNotes(text: string): Map<string, string> {
  const notes = new Map<string, string>()
  let version: string | null = null
  let lines: string[] = []
  const flush = () => {
    if (version && !notes.has(version)) notes.set(version, lines.join('\n').trim())
  }
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const heading = /^##(?!#)\s*(.*)$/.exec(line)
    if (heading) {
      flush()
      version = /^(V\d+\.\d+)\b/.exec(heading[1].trim())?.[1] ?? null
      lines = []
    } else if (version) {
      lines.push(line)
    }
  }
  flush()
  return notes
}

const bundledNotes = parseReleaseNotes(bundledNotesText)

/** The release's stored notes, else the bundled RELEASE_NOTES.md section for its version, else null. */
export const notesForRelease = (version: string | null | undefined, stored?: string) =>
  stored?.trim() || (version ? bundledNotes.get(version) : undefined) || null

export type NotesGroup = { heading: string | null; bullets: string[]; text: string[] }

/** Splits release notes into "### heading" groups of "- " bullets and plain lines. */
export function notesGroups(markdown: string): NotesGroup[] {
  const groups: NotesGroup[] = []
  let group: NotesGroup | null = null
  for (const raw of markdown.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const heading = /^#{1,6}\s+(.*)$/.exec(line)
    if (heading) {
      group = { heading: heading[1], bullets: [], text: [] }
      groups.push(group)
      continue
    }
    if (!group) {
      group = { heading: null, bullets: [], text: [] }
      groups.push(group)
    }
    const bullet = /^[-*]\s+(.*)$/.exec(line)
    if (bullet) group.bullets.push(bullet[1])
    else group.text.push(line)
  }
  return groups
}
