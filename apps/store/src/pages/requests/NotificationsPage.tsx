import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { Badge, Banner, Button, ButtonLink, Card, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { formatDateTime } from '../../lib/format.ts'
import { inventoryQueryKey } from '../../lib/inventory.ts'
import {
  approvePlan,
  approveRequest,
  cancelReturnRequest,
  declineRequest,
  fetchStockRequests,
  fetchStoreNotifications,
  markAllStoreNotificationsRead,
  markStoreNotificationRead,
  requestStatusLabel,
  stockRequestsKey,
  storeNotificationsKey,
  type StockRequest,
} from '../../lib/stockRequests.ts'
import { errorMessage, fieldClass, useLocations, variantName } from '../inventory/shared.tsx'

function useRefresh() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: stockRequestsKey })
    void queryClient.invalidateQueries({ queryKey: inventoryQueryKey })
  }
}

function ShopRequestCard({ req }: { req: StockRequest }) {
  const locations = useLocations()
  const refresh = useRefresh()
  const [edits, setEdits] = useState<Record<number, string>>({})
  const [sourceId, setSourceId] = useState(String(req.fromLocation.id))
  const [note, setNote] = useState('')
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState('')
  const plan = approvePlan(req.lines, edits)
  const approve = useMutation({
    mutationFn: () => approveRequest(req.id, { sourceLocationId: Number(sourceId), lines: plan.lines, note: note.trim() || undefined }),
    onSuccess: refresh,
  })
  const decline = useMutation({ mutationFn: () => declineRequest(req.id, reason), onSuccess: refresh })
  const sources = (locations.data ?? []).filter((l) => l.active && l.type !== 'ONLINE' && l.id !== req.toLocation.id)
  const error = approve.error ?? decline.error

  return (
    <Card title={`${req.toLocation.name} asks for stock`} subtitle={`${req.number} · ${formatDateTime(req.createdAt)}${req.createdBy ? ` by ${req.createdBy.name}` : ''}`}>
      {req.note && <p className="mb-3 text-sm text-ink/70">{req.note}</p>}
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Requested items</caption>
        <thead className="border-b border-line text-xs font-semibold text-ink/70">
          <tr>
            <th scope="col" className="py-2">Variant</th>
            <th scope="col" className="py-2 text-right">Asked</th>
            <th scope="col" className="py-2 text-right">Send</th>
          </tr>
        </thead>
        <tbody>
          {req.lines.map((line, n) => (
            <tr key={line.id} className="border-b border-ink/5 last:border-0">
              <td className="py-2">
                <span className="block font-medium">{variantName(line.variant)}</span>
                <span className="font-mono text-xs text-ink/60">{line.variant.sku}</span>
              </td>
              <td className="py-2 text-right tabular-nums">{line.qty}</td>
              <td className="py-2 text-right">
                <input
                  type="number"
                  min={0}
                  max={line.qty}
                  inputMode="numeric"
                  aria-label={`Send of ${line.variant.sku}`}
                  value={edits[line.id] ?? String(plan.lines[n].qty)}
                  onChange={(e) => setEdits((cur) => ({ ...cur, [line.id]: e.target.value }))}
                  className={`${fieldClass} min-h-11 w-20 text-right tabular-nums`}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {declining ? (
        <label className="mt-3 block text-sm font-medium">
          Reason for declining
          <textarea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className={`${fieldClass} mt-1 w-full`} rows={2} />
        </label>
      ) : (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-medium">
            Send from
            <select value={sourceId} onChange={(e) => setSourceId(e.target.value)} className={`${fieldClass} mt-1 min-h-11 w-full`}>
              {sources.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-medium">
            Note to the shop (optional)
            <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className={`${fieldClass} mt-1 min-h-11 w-full`} />
          </label>
        </div>
      )}
      {error && <div className="mt-3"><Banner>{errorMessage(error)}</Banner></div>}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {declining ? (
          <>
            <Button size="lg" onClick={() => setDeclining(false)}>Back</Button>
            <Button variant="critical" size="lg" loading={decline.isPending} disabled={reason.trim().length < 3} onClick={() => decline.mutate()}>
              Decline {req.number}
            </Button>
          </>
        ) : (
          <>
            <Button size="lg" onClick={() => setDeclining(true)}>Decline…</Button>
            <Button variant="primary" size="lg" loading={approve.isPending} disabled={plan.total === 0} onClick={() => approve.mutate()}>
              {plan.full ? 'Approve & send' : `Send ${plan.total} pcs (partial)`}
            </Button>
          </>
        )}
      </div>
    </Card>
  )
}

function ReturnRequestRow({ req }: { req: StockRequest }) {
  const refresh = useRefresh()
  const cancel = useMutation({ mutationFn: () => cancelReturnRequest(req.id), onSuccess: refresh })
  const asked = req.lines.reduce((s, l) => s + l.qty, 0)
  const sent = req.lines.reduce((s, l) => s + l.sentQty, 0)
  return (
    <li className="flex flex-wrap items-center gap-3 py-2 text-sm">
      <span className="min-w-0 flex-1">
        <span className="font-medium">{req.number}</span> · {req.fromLocation.name} → {req.toLocation.name} · {sent > 0 ? `${sent} of ${asked}` : asked} pcs
        <span className="ml-2"><Badge tone={req.status === 'DECLINED' ? 'critical' : req.status === 'OPEN' ? 'attention' : 'success'}>{requestStatusLabel[req.status]}</Badge></span>
        {req.decisionNote && <span className="block text-ink/60">{req.decisionNote}</span>}
        {req.transfers.map((t) => (
          <Link key={t.id} to={`/transfers/${t.id}`} className="mr-2 inline-flex min-h-11 items-center text-indigo hover:underline">{t.number}</Link>
        ))}
      </span>
      {req.status === 'OPEN' && (
        <Button size="lg" loading={cancel.isPending} onClick={() => cancel.mutate()}>Cancel {req.number}</Button>
      )}
      {cancel.isError && <span className="basis-full"><Banner>{errorMessage(cancel.error)}</Banner></span>}
    </li>
  )
}

export function StoreNotificationsPage() {
  const queryClient = useQueryClient()
  const notes = useQuery({ queryKey: storeNotificationsKey, queryFn: fetchStoreNotifications, refetchInterval: 30_000 })
  const open = useQuery({ queryKey: [...stockRequestsKey, 'shop-open'], queryFn: () => fetchStockRequests({ type: 'SHOP_REQUEST', status: 'OPEN' }) })
  const returns = useQuery({ queryKey: [...stockRequestsKey, 'returns'], queryFn: () => fetchStockRequests({ type: 'RETURN_REQUEST' }) })
  const refreshNotes = () => void queryClient.invalidateQueries({ queryKey: storeNotificationsKey })
  const readAll = useMutation({ mutationFn: markAllStoreNotificationsRead, onSuccess: refreshNotes })
  const readOne = useMutation({ mutationFn: markStoreNotificationRead, onSuccess: refreshNotes })

  return (
    <Page
      title="Notifications"
      subtitle="Shop requests, shop receipts and return requests"
      primaryAction={<ButtonLink to="/notifications/return-request" variant="primary">Ask a shop to send back</ButtonLink>}
    >
      <div className="space-y-6">
        <section aria-labelledby="shop-requests" className="space-y-3">
          <h2 id="shop-requests" className="text-base font-semibold">Shop requests waiting</h2>
          {open.isPending && <LoadingState />}
          {open.isError && <ErrorState onRetry={() => open.refetch()} />}
          {open.data?.items.length === 0 && <EmptyState heading="No open shop requests">New requests from the POS show up here.</EmptyState>}
          {open.data?.items.map((r) => <ShopRequestCard key={r.id} req={r} />)}
        </section>

        <Card
          title="Recent notifications"
          actions={<Button loading={readAll.isPending} disabled={!notes.data?.unread} onClick={() => readAll.mutate()}>Mark all read</Button>}
        >
          {notes.isPending && <LoadingState />}
          {notes.isError && <ErrorState onRetry={() => notes.refetch()} />}
          {notes.data?.items.length === 0 && <p className="text-sm text-ink/60">Nothing yet.</p>}
          {readOne.isError && <Banner>{errorMessage(readOne.error)}</Banner>}
          <ul className="divide-y divide-ink/5">
            {notes.data?.items.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="min-w-0 flex-1 text-sm">
                  <span className={n.readAt ? '' : 'font-semibold'}>
                    {!n.readAt && <span className="sr-only">Unread: </span>}
                    {n.summary}
                  </span>
                  <span className="block text-xs text-ink/60">{formatDateTime(n.createdAt)}</span>
                </span>
                {n.link && n.link !== '/notifications' && (
                  <Link to={n.link} onClick={() => !n.readAt && readOne.mutate(n.id)} className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-indigo hover:underline">
                    Open
                  </Link>
                )}
                {!n.readAt && (
                  <Button size="lg" aria-label={`Mark read: ${n.summary}`} onClick={() => readOne.mutate(n.id)}>Mark read</Button>
                )}
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Return and move requests">
          {returns.isPending && <LoadingState />}
          {returns.isError && <ErrorState onRetry={() => returns.refetch()} />}
          {returns.data?.items.length === 0 && <p className="text-sm text-ink/60">No return requests yet.</p>}
          <ul className="divide-y divide-ink/5">{returns.data?.items.map((r) => <ReturnRequestRow key={r.id} req={r} />)}</ul>
        </Card>
      </div>
    </Page>
  )
}
