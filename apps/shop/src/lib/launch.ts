import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { get } from './api.ts'

/** Default launch: 00:00 IST on 15 December 2026 (18:30 UTC the day before). The admin can change it (GET /api/launch). */
export const LAUNCH_AT = Date.UTC(2026, 11, 14, 18, 30)

export const LAUNCH_WHATSAPP_TEXT = 'Hi Boon Baby! Add me to the launch list for the 15 December offer.'

/** Whole days, hours and minutes left until launch (minutes rounded up), or null once it has passed. */
export function timeToLaunch(now: number, launchAt = LAUNCH_AT) {
  const ms = launchAt - now
  if (ms <= 0) return null
  const totalMinutes = Math.ceil(ms / 60_000)
  return { days: Math.floor(totalMinutes / 1440), hours: Math.floor((totalMinutes % 1440) / 60), minutes: totalMinutes % 60 }
}

/** "15 December" in India time. */
export const launchDay = (launchAt: number) =>
  new Date(launchAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' })

/** "15 Dec", for badges. */
export const launchDayShort = (launchAt: number) =>
  new Date(launchAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })

type LaunchState = { launchAt: string; openNow: boolean; open: boolean }

/**
 * Whether cart and checkout are open. Follows the admin setting, and flips at the launch instant without a reload.
 * Until the setting loads it assumes closed before the default launch, so nothing can be ordered early.
 */
export function useLaunch() {
  const { data } = useQuery({ queryKey: ['launch'], queryFn: () => get<LaunchState>('/launch'), staleTime: 30_000, refetchInterval: 5 * 60_000 })
  const launchAt = data ? Date.parse(data.launchAt) : LAUNCH_AT
  const [now, setNow] = useState(Date.now)
  const open = Boolean(data?.openNow) || now >= launchAt
  useEffect(() => {
    if (open) return
    const t = setTimeout(() => setNow(Date.now()), Math.min(Math.max(launchAt - Date.now(), 1000), 60_000))
    return () => clearTimeout(t)
  }, [open, launchAt, now])
  return { launchAt, open, now }
}
