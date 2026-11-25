import { usePwa } from '@boon/ui/pwa'

/** Bottom offline notice for the installed shop. New versions apply by themselves (see startPwa in main.tsx). */
export function PwaStatus() {
  const { online } = usePwa()
  if (online) return null

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center gap-2 p-3 print:hidden">
      <div role="status" className="pointer-events-auto w-full max-w-md rounded-card bg-night px-5 py-3 text-sm text-white shadow-lift">
        <p className="font-semibold">You're offline</p>
        <p className="mt-0.5 text-white/80">You can keep browsing pages you've opened. Checkout and your account need a connection.</p>
      </div>
    </div>
  )
}
