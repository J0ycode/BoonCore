import { usePwa } from './pwa.ts'

type PwaStatusProps = {
  /** What stops working offline in this app, e.g. "Sales can't be taken until the connection is back." */
  offlineMessage?: string
}

/** Fixed offline notice for the staff apps (new versions apply by themselves, see startPwa). Hidden when printing. */
export function PwaStatus({ offlineMessage = 'Saving, loading and other actions need a connection. They will work again once you are back online.' }: PwaStatusProps) {
  const { online } = usePwa()
  if (online) return null

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 p-3 print:hidden">
      <div role="status" className="pointer-events-auto w-full max-w-md rounded-xl border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning shadow-pop">
        <p className="font-semibold">You're offline</p>
        <p className="mt-0.5">{offlineMessage}</p>
      </div>
    </div>
  )
}
