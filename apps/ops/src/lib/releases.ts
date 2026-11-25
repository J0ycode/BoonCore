import { request } from './api.ts'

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
