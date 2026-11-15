import { useState } from 'react'
import { applyUpdate, usePwa } from '@boon/ui/pwa'

/** Bottom notices for the installed shop: offline state and "new version available". Reload happens only on tap. */
export function PwaStatus() {
  const { updateReady, online } = usePwa()
  const [reloading, setReloading] = useState(false)
  if (online && !updateReady) return null

  const reload = () => {
    setReloading(true)
    applyUpdate().catch(() => setReloading(false))
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center gap-2 p-3 print:hidden">
      {!online && (
        <div role="status" className="pointer-events-auto w-full max-w-md rounded-card bg-night px-5 py-3 text-sm text-white shadow-lift">
          <p className="font-semibold">You're offline</p>
          <p className="mt-0.5 text-white/80">You can keep browsing pages you've opened. Checkout and your account need a connection.</p>
        </div>
      )}
      {updateReady && (
        <div role="status" className="pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-card border border-line bg-white px-5 py-3 text-sm shadow-lift">
          <p className="flex-1">A new version of the shop is available.</p>
          <button type="button" onClick={reload} disabled={reloading} className="btn btn-primary">
            {reloading ? 'Reloading…' : 'Reload'}
          </button>
        </div>
      )}
    </div>
  )
}
