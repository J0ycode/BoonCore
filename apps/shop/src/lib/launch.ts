/** Public ordering opens at 00:00 IST on 10 December 2026 (18:30 UTC the day before). */
export const LAUNCH_AT = Date.UTC(2026, 11, 9, 18, 30)

export const LAUNCH_WHATSAPP_TEXT = 'Hi Boon Baby! Add me to the launch list for the 10 December offer.'

/** Whole days, hours and minutes left until launch (minutes rounded up), or null once it has passed. */
export function timeToLaunch(now: number) {
  const ms = LAUNCH_AT - now
  if (ms <= 0) return null
  const totalMinutes = Math.ceil(ms / 60_000)
  return { days: Math.floor(totalMinutes / 1440), hours: Math.floor((totalMinutes % 1440) / 60), minutes: totalMinutes % 60 }
}
