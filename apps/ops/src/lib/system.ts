import { request } from './api.ts'

/** One scheduled run (daily email or backup). Detail is a short, secret-free outcome line. */
export type JobRun = {
  id: number
  job: string
  runKey: string
  status: 'RUNNING' | 'OK' | 'FAILED' | 'SKIPPED'
  startedAt: string
  finishedAt: string | null
  detail: string | null
  sizeBytes: number | null
}

export type DailySummaryConfig = {
  enabled: boolean
  /** Saved list; empty means the default (active owners' emails). */
  recipients: string[]
  defaultRecipients: string[]
  effectiveRecipients: string[]
  smtpConfigured: boolean
}

export const dailySummaryKey = ['ops', 'system', 'daily-summary'] as const
export const fetchDailySummary = () => request<{ config: DailySummaryConfig; runs: JobRun[] }>('GET', '/system/daily-summary')
export const saveDailySummary = async (enabled: boolean, recipients: string) =>
  (await request<{ config: DailySummaryConfig }>('PUT', '/system/daily-summary', { enabled, recipients })).config
export const sendDailySummaryTest = () => request<{ sentTo: string[] }>('POST', '/system/daily-summary/test')

export type BackupsInfo = { configured: boolean; retention: { daily: number; weekly: number }; runs: JobRun[] }
export const backupsKey = ['ops', 'system', 'backups'] as const
export const fetchBackups = () => request<BackupsInfo>('GET', '/system/backups')
export const runBackupNow = () => request<{ status: 'started' }>('POST', '/system/backups/run')

export type UptimeCheck = {
  slot: string
  apiOk: boolean
  dbOk: boolean
  diskOk: boolean
  diskFreeBytes: number | null
  backupOk: boolean | null
  backupAgeHours: number | null
  ok: boolean
  detail: string | null
}
export type UptimeOverview = {
  current: UptimeCheck | null
  uptime24h: number | null
  uptime7d: number | null
  incidents: { from: string; to: string; reason: string }[]
}
export const uptimeKey = ['ops', 'system', 'uptime'] as const
export const fetchUptime = () => request<UptimeOverview>('GET', '/system/uptime')

/** "1.4 GB", "820 MB". */
export function formatBytes(bytes: number | null) {
  if (bytes === null) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i++
  }
  return `${value >= 10 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`
}

/** "45 min", "3 h 10 min" between two instants. */
export function formatDuration(fromIso: string, toIso: string) {
  const minutes = Math.max(0, Math.round((new Date(toIso).getTime() - new Date(fromIso).getTime()) / 60_000))
  if (minutes < 60) return `${minutes} min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m ? `${h} h ${m} min` : `${h} h`
}
