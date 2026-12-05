import { request } from './api.ts'

export type LaunchState = { launchAt: string; openNow: boolean; open: boolean }
export type Visitors = { liveNow: number; visitors: number; launched: boolean; launchAt: string }

export const launchQueryKey = ['admin', 'launch'] as const
export const visitorsQueryKey = ['admin', 'launch', 'visitors'] as const

export const fetchLaunch = () => request<LaunchState>('GET', '/launch')
export const saveLaunch = (body: { launchAt: string; openNow: boolean }) => request<LaunchState>('PUT', '/launch', body)
export const fetchVisitors = () => request<Visitors>('GET', '/launch/visitors')

/** ISO instant to the value of a datetime-local input in India time ("2026-12-15T00:00"). */
export function toIstInput(iso: string) {
  const ist = new Date(Date.parse(iso) + 330 * 60_000)
  return ist.toISOString().slice(0, 16)
}

/** A datetime-local value read as India time, to an ISO instant; null if incomplete. */
export function fromIstInput(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null
  const ms = Date.parse(`${value}:00+05:30`)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

/** "15 Dec" in India time. */
export const launchDayShort = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })
