import { useState } from 'react'
import { applyUpdate, usePwa } from './pwa.ts'

type PwaStatusProps = {
  /** What stops working offline in this app, e.g. "Sales can't be taken until the connection is back." */
  offlineMessage?: string
}

/**
 * Fixed notices for the staff apps: offline state and "new version available". Reloading only ever happens on click,
 * so a sale or a half-filled form is never lost to an update. Hidden when printing.
 */
export function PwaStatus({ offlineMessage = 'Saving, loading and other actions need a connection. They will work again once you are back online.' }: PwaStatusProps) {
  const { updateReady, online } = usePwa()
  const [reloading, setReloading] = useState(false)
  if (online && !updateReady) return null

  const reload = () => {
    setReloading(true)
    applyUpdate().catch(() => setReloading(false))
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 p-3 print:hidden">
      {!online && (
        <div role="status" className="pointer-events-auto w-full max-w-md rounded-xl border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning shadow-pop">
          <p className="font-semibold">You're offline</p>
          <p className="mt-0.5">{offlineMessage}</p>
        </div>
      )}
      {updateReady && (
        <div role="status" className="pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl bg-night px-4 py-3 text-sm text-on-night shadow-pop">
          <p className="flex-1">A new version is available.</p>
          <button
            type="button"
            onClick={reload}
            disabled={reloading}
            className="min-h-10 rounded-lg bg-surface px-4 font-semibold text-night hover:bg-mist focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-night disabled:opacity-60"
          >
            {reloading ? 'Reloading…' : 'Reload'}
          </button>
        </div>
      )}
    </div>
  )
}
