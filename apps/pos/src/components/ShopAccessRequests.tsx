import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Banner, Button, ErrorState, Field, Input, LoadingState, Select } from '@boon/ui'
import { errorMessage } from '../lib/forms.ts'
import { formatIst, shopsQueryKey } from '../lib/pos.ts'
import {
  accessKey,
  cancelShopAccess,
  decisionText,
  durationText,
  fetchMyShopAccess,
  requestableShops,
  requestShopAccess,
  shopAccessQueryKey,
  type MyShopAccess,
} from '../lib/shopAccess.ts'

const HOURS = Array.from({ length: 12 }, (_, i) => i + 1)

/**
 * Shop picker section for STAFF and STORE_STAFF: shops they are not assigned to, with "Request access", the pending
 * state (cancel) and today's decision. Polls while a request waits and refreshes the shop list once one is approved.
 */
export function ShopAccessRequests() {
  const queryClient = useQueryClient()
  const access = useQuery({
    queryKey: shopAccessQueryKey,
    queryFn: async () => {
      const before = queryClient.getQueryData<MyShopAccess[]>(shopAccessQueryKey)
      const items = await fetchMyShopAccess()
      if (before && accessKey(before) !== accessKey(items)) void queryClient.invalidateQueries({ queryKey: shopsQueryKey })
      return items
    },
    refetchInterval: (query) => (query.state.data?.some((s) => s.pending) ? 15_000 : false),
  })

  if (access.isPending) return <LoadingState label="Loading other shops…" />
  if (access.isError) return <ErrorState message="Could not load other shops." onRetry={() => access.refetch()} />
  const granted = access.data.filter((s) => s.grant && !s.assigned)
  const others = requestableShops(access.data)
  if (granted.length === 0 && others.length === 0) return null

  return (
    <section aria-labelledby="other-shops" className="mt-8">
      <h2 id="other-shops" className="text-lg font-semibold">
        Other shops
      </h2>
      <p className="mt-1 text-sm text-ink/60">To work at a shop you are not assigned to, ask the owner. You can use it once they approve.</p>
      <ul className="mt-3 grid gap-3">
        {granted.map((s) => (
          <li key={s.id} className="rounded-xl border border-line bg-surface p-4">
            <span className="block font-semibold">{s.name}</span>
            <span className="text-sm text-success">
              Approved{s.grant?.validUntil ? ` until ${formatIst(s.grant.validUntil)}` : ''}. Pick it above.
            </span>
          </li>
        ))}
        {others.map((s) => (
          <ShopRow key={s.id} shop={s} />
        ))}
      </ul>
    </section>
  )
}

function ShopRow({ shop }: { shop: MyShopAccess }) {
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  const [hours, setHours] = useState('')
  const refresh = () => queryClient.invalidateQueries({ queryKey: shopAccessQueryKey })
  const send = useMutation({
    mutationFn: () => requestShopAccess(shop.id, note.trim(), hours ? Number(hours) : null),
    onSuccess: () => {
      setAsking(false)
      setNote('')
      return refresh()
    },
  })
  const cancel = useMutation({ mutationFn: () => cancelShopAccess(shop.pending!.id), onSuccess: refresh })
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    send.mutate()
  }

  return (
    <li className="rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="block font-semibold">{shop.name}</span>
          {shop.pending ? (
            <span className="block text-sm text-ink/70" role="status">
              Waiting for approval · {durationText(shop.pending.requestedHours)} · asked {formatIst(shop.pending.createdAt)}
            </span>
          ) : (
            shop.lastDecision && <span className="block text-sm text-critical">{decisionText(shop.lastDecision)}</span>
          )}
        </div>
        {shop.pending ? (
          <Button size="sm" onClick={() => cancel.mutate()} loading={cancel.isPending}>
            Cancel request
          </Button>
        ) : (
          !asking && (
            <Button size="sm" variant="primary" onClick={() => setAsking(true)}>
              Request access
            </Button>
          )
        )}
      </div>
      {cancel.isError && <Banner tone="critical">{errorMessage(cancel.error)}</Banner>}
      {asking && !shop.pending && (
        <form onSubmit={onSubmit} className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto]">
          <Field label="Reason">
            <Input value={note} required minLength={3} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Covering for a colleague" />
          </Field>
          <Field label="For">
            <Select value={hours} onChange={(e) => setHours(e.target.value)}>
              <option value="">Today only</option>
              {HOURS.map((h) => (
                <option key={h} value={h}>
                  {durationText(h)}
                </option>
              ))}
            </Select>
          </Field>
          {send.isError && (
            <div className="sm:col-span-2">
              <Banner tone="critical">{errorMessage(send.error)}</Banner>
            </div>
          )}
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" variant="primary" loading={send.isPending}>
              Send request
            </Button>
            <Button type="button" onClick={() => setAsking(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </li>
  )
}
