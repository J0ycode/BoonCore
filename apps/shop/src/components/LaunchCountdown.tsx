import { useEffect, useState } from 'react'
import { LAUNCH_WHATSAPP_TEXT, timeToLaunch } from '../lib/launch.ts'
import { usePublicSettings } from '../lib/settings.ts'
import { WhatsAppIcon } from './Icons.tsx'

/**
 * Pre-launch band shown until ordering opens. Hidden if the page loads after launch; if launch passes while
 * the page is open it keeps its size and says ordering is open, so nothing below moves.
 */
export function LaunchCountdown() {
  const [now, setNow] = useState(Date.now)
  const [shown] = useState(() => timeToLaunch(Date.now()) !== null)
  const { whatsappNumber } = usePublicSettings()
  const left = timeToLaunch(now)
  const launched = left === null

  useEffect(() => {
    if (!shown || launched) return
    const t = setInterval(() => setNow(Date.now()), 10_000)
    return () => clearInterval(t)
  }, [shown, launched])

  if (!shown) return null
  const units = left
    ? [
        { unit: 'd', value: left.days, label: left.days === 1 ? 'day' : 'days' },
        { unit: 'h', value: left.hours, label: left.hours === 1 ? 'hour' : 'hours' },
        { unit: 'm', value: left.minutes, label: left.minutes === 1 ? 'minute' : 'minutes' },
      ]
    : []

  return (
    <section aria-labelledby="launch-heading" className="bg-sky-50">
      <div className="container-page flex flex-col items-start gap-5 py-8 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 id="launch-heading" className="type-h2">{left ? 'Ordering opens 10 December' : 'Ordering is now open'}</h2>
          <p className="sr-only">Online ordering opens at midnight India time on 10 December 2026.</p>
          <div aria-hidden className="mt-3 flex min-h-16 gap-3">
            {units.map((u) => (
              <div key={u.unit} className="grid w-20 place-items-center rounded-2xl bg-white py-2 shadow-sm">
                <span className="text-2xl font-semibold tabular-nums text-ink">{String(u.value).padStart(2, '0')}</span>
                <span className="text-xs text-muted">{u.label}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="min-h-12">
          {whatsappNumber && (
            <a
              href={`https://wa.me/${whatsappNumber.replace(/\D/g, '')}?text=${encodeURIComponent(LAUNCH_WHATSAPP_TEXT)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-primary btn-lg"
            >
              <WhatsAppIcon width={20} height={20} aria-hidden /> Get the launch code on WhatsApp
            </a>
          )}
        </div>
      </div>
    </section>
  )
}
