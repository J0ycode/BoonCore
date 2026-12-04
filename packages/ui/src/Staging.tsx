import { useEffect, useState, type FormEvent } from 'react'
import { Button } from './Button.tsx'
import { Dialog } from './Dialog.tsx'

/** True in builds for the test (staging) site, made with VITE_STAGING=1. */
export const isStagingBuild = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_STAGING === '1'

/** Staging only: the signed-in tester's real role and the role it acts as (null until one is picked). */
export type TesterInfo = { realRole: string; actingAs: string | null }

const ACTING_ROLES = [
  { role: 'OWNER', label: 'Owner' },
  { role: 'DEVELOPER', label: 'Developer' },
  { role: 'STORE_STAFF', label: 'Store staff' },
  { role: 'STAFF', label: 'Shop staff' },
] as const

const labelOf = (role: string) => ACTING_ROLES.find((r) => r.role === role)?.label ?? role

/** A fixed "TEST SITE" strip on every page of a staging build, so it is never mistaken for the live site. */
export function StagingBanner() {
  if (!isStagingBuild) return null
  return (
    <div
      role="note"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-[100] bg-critical-fill py-0.5 text-center text-xs font-bold tracking-wider text-white print:hidden"
    >
      TEST SITE · not the live shop ·{' '}
      {/* All apps share the one test host; its root is the page that picks a dashboard. */}
      <a href="/" className="pointer-events-auto underline focus-visible:outline-2 focus-visible:outline-white">
        Switch dashboard
      </a>
    </div>
  )
}

type Shop = { id: number; name: string }

/** "Acting as X · Switch" for a tester on the staging site. Picking a role re-issues the session and reloads the app. */
export function TesterSwitch({ tester }: { tester?: TesterInfo | null }) {
  const [open, setOpen] = useState(false)
  const [role, setRole] = useState<string>(tester?.actingAs ?? tester?.realRole ?? 'OWNER')
  const [shopIds, setShopIds] = useState<number[]>([])
  const [shops, setShops] = useState<Shop[] | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const limited = role === 'STAFF' || role === 'STORE_STAFF'

  useEffect(() => {
    if (!open || shops) return
    let live = true
    fetch('/api/admin/auth/act-as/shops', { credentials: 'same-origin' })
      .then((res) => (res.ok ? (res.json() as Promise<{ shops: Shop[] }>) : Promise.reject(new Error('Could not load shops'))))
      .then((body) => live && setShops(body.shops))
      .catch(() => live && setError('Could not load shops'))
    return () => {
      live = false
    }
  }, [open, shops])

  if (!isStagingBuild || !tester) return null

  async function submit(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError('')
    const res = await fetch('/api/admin/auth/act-as', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role, ...(limited && { shops: shopIds }) }),
    }).catch(() => null)
    if (res?.ok) {
      window.location.reload()
      return
    }
    const body = res ? ((await res.json().catch(() => null)) as { error?: string } | null) : null
    setError(body?.error ?? 'Could not switch role')
    setSaving(false)
  }

  const toggleShop = (id: number) => setShopIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))

  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        {tester.actingAs ? `Acting as ${labelOf(tester.actingAs)} · Switch` : 'Pick test role'}
      </Button>
      <Dialog open={open} title="Act as" onClose={() => setOpen(false)}>
        <form onSubmit={submit} className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-semibold">Role</legend>
            {ACTING_ROLES.map((r) => (
              <label key={r.role} className="flex items-center gap-2 text-sm">
                <input type="radio" name="acting-role" value={r.role} checked={role === r.role} onChange={() => setRole(r.role)} />
                {r.label}
              </label>
            ))}
          </fieldset>
          {limited && (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-semibold">Shops</legend>
              {!shops && !error && <p className="text-sm text-ink/60">Loading shops…</p>}
              {shops?.length === 0 && <p className="text-sm text-ink/60">No active shops.</p>}
              {shops?.map((shop) => (
                <label key={shop.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={shopIds.includes(shop.id)} onChange={() => toggleShop(shop.id)} />
                  {shop.name}
                </label>
              ))}
            </fieldset>
          )}
          {error && (
            <p role="alert" className="text-sm text-critical">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Switching…' : 'Switch'}
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  )
}
