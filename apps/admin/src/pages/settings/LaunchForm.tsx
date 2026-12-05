import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { Banner, Button, ErrorState, LoadingState } from '@boon/ui'
import { fetchLaunch, fromIstInput, launchQueryKey, saveLaunch, toIstInput, type LaunchState } from '../../lib/launch.ts'
import { errorMessage, fieldClass } from '../inventory/shared.tsx'

/** Website launch: when cart and checkout open, plus a switch to open them now. Shop and API both follow it. */
export function LaunchCard() {
  const launch = useQuery({ queryKey: launchQueryKey, queryFn: fetchLaunch })
  if (launch.isPending) return <LoadingState />
  if (launch.isError) return <ErrorState onRetry={() => launch.refetch()} />
  return <LaunchForm key={`${launch.data.launchAt}|${launch.data.openNow}`} state={launch.data} />
}

function LaunchForm({ state }: { state: LaunchState }) {
  const ids = { at: useId(), open: useId() }
  const queryClient = useQueryClient()
  const [at, setAt] = useState(toIstInput(state.launchAt))
  const [openNow, setOpenNow] = useState(state.openNow)
  const iso = fromIstInput(at)
  const save = useMutation({
    mutationFn: () => saveLaunch({ launchAt: iso!, openNow }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: launchQueryKey }),
  })
  const dirty = iso !== state.launchAt || openNow !== state.openNow
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (iso) save.mutate()
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      {save.isError && <Banner>{errorMessage(save.error)}</Banner>}
      {dirty && !iso && <Banner tone="warning">Enter the launch date and time.</Banner>}
      {save.isSuccess && !dirty && <Banner tone="success">Launch settings saved. The shop follows them within a minute.</Banner>}
      <p className="text-sm">
        Cart and checkout are <strong>{state.open ? 'open' : 'closed until launch'}</strong>.
      </p>
      <div>
        <label htmlFor={ids.at} className="block text-sm font-medium">Launch date and time (India time)</label>
        <input id={ids.at} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className={`${fieldClass} mt-1`} />
      </div>
      <label htmlFor={ids.open} className="flex items-center gap-2 text-sm font-medium">
        <input id={ids.open} type="checkbox" checked={openNow} onChange={(e) => setOpenNow(e.target.checked)} />
        Open cart &amp; checkout now (ignores the date)
      </label>
      <p className="text-xs text-ink/60">Until launch, every product shows "Launching" and orders are refused by the server.</p>
      <Button type="submit" variant="primary" loading={save.isPending} disabled={!dirty || !iso}>Save launch settings</Button>
    </form>
  )
}
