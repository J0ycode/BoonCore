import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { Badge, Banner, Button, Card, EmptyState, ErrorState, LoadingState } from '@boon/ui'
import { formatDateTime } from '../../lib/format.ts'
import { errorMessage, fieldClass } from '../../lib/forms.ts'
import type { Shop } from '../../lib/pos.ts'
import {
  cancelRequest,
  clampQty,
  createRequest,
  declineReturn,
  fetchIncoming,
  fetchMyRequests,
  fetchPicks,
  fetchReturns,
  markPick,
  nextPickStep,
  receivePlan,
  receiveTransfer,
  requestStatusLabel,
  sendPlan,
  sendReturn,
  stockKey,
  type ShopTransfer,
  type StockRequest,
  type StockVariant,
} from '../../lib/stock.ts'

const qtyClass = `${fieldClass} min-h-11 w-20 py-2 text-right text-base tabular-nums`

function useInvalidateStock(shopId: number) {
  const queryClient = useQueryClient()
  return () => void queryClient.invalidateQueries({ queryKey: stockKey(shopId) })
}

const variantText = (v: StockVariant) => `${v.product.name} · ${v.label}`

function VariantCell({ variant }: { variant: StockVariant }) {
  return (
    <>
      <span className="block font-medium">{variantText(variant)}</span>
      <span className="block font-mono text-xs text-ink/60 [overflow-wrap:anywhere]">
        {variant.sku}
        {variant.barcode && ` · ${variant.barcode}`}
      </span>
    </>
  )
}

function QueryStates({ query, empty, emptyText }: { query: { isPending: boolean; isError: boolean; refetch: () => unknown }; empty: boolean; emptyText: string }) {
  if (query.isPending) return <LoadingState />
  if (query.isError) return <ErrorState onRetry={() => query.refetch()} />
  if (empty) return <EmptyState heading="Nothing here">{emptyText}</EmptyState>
  return null
}

// ---------------------------------------------------------------- Incoming transfers

function ReceiveForm({ shop, transfer }: { shop: Shop; transfer: ShopTransfer }) {
  const [edits, setEdits] = useState<Record<number, number>>({})
  const [note, setNote] = useState('')
  const noteId = useId()
  const invalidate = useInvalidateStock(shop.id)
  const plan = receivePlan(transfer.items, edits)
  const confirm = useMutation({
    mutationFn: () => receiveTransfer(shop.id, transfer.id, plan.lines, note),
    onSuccess: invalidate,
    onError: (err) => {
      // Someone else confirmed it already: show the fresh state.
      if (errorMessage(err).includes('already')) invalidate()
    },
  })
  const needsNote = plan.short > 0 && !note.trim()

  return (
    <Card title={`${transfer.number} from ${transfer.fromLocation.name}`} subtitle={`Sent ${transfer.sentAt ? formatDateTime(transfer.sentAt) : ''}${transfer.request ? ` · for ${transfer.request.number}` : ''}`}>
      {transfer.note && <p className="mb-3 text-sm text-ink/70">{transfer.note}</p>}
      <table className="w-full text-sm">
        <thead className="text-left text-ink/60">
          <tr>
            <th scope="col" className="py-2 font-medium">Item</th>
            <th scope="col" className="py-2 text-right font-medium">Sent</th>
            <th scope="col" className="py-2 text-right font-medium">Received</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink/5">
          {transfer.items.map((item, n) => (
            <tr key={item.id}>
              <td className="py-2"><VariantCell variant={item.variant} /></td>
              <td className="py-2 text-right tabular-nums">{item.qty}</td>
              <td className="py-2 text-right">
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={item.qty}
                  aria-label={`Received of ${variantText(item.variant)}`}
                  value={plan.lines[n].receivedQty}
                  onChange={(e) => setEdits((cur) => ({ ...cur, [item.id]: clampQty(e.target.value, item.qty) }))}
                  className={qtyClass}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <label htmlFor={noteId} className="mt-3 block text-sm font-medium">
        Note {plan.short > 0 ? `(required: ${plan.short} short)` : '(optional)'}
      </label>
      <textarea
        id={noteId}
        value={note}
        maxLength={500}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Missing or damaged pieces"
        className={`${fieldClass} mt-1 min-h-16 w-full text-base`}
      />
      {confirm.isError && <div className="mt-3"><Banner>{errorMessage(confirm.error)}</Banner></div>}
      <div className="mt-3 flex justify-end">
        <Button variant="primary" size="lg" loading={confirm.isPending} disabled={needsNote} onClick={() => confirm.mutate()}>
          Confirm receipt
        </Button>
      </div>
    </Card>
  )
}

export function IncomingPanel({ shop }: { shop: Shop }) {
  const incoming = useQuery({ queryKey: [...stockKey(shop.id), 'incoming'], queryFn: () => fetchIncoming(shop.id) })
  return (
    <div className="space-y-4">
      <QueryStates query={incoming} empty={!!incoming.data && incoming.data.open.length === 0} emptyText="No stock is on its way to this shop." />
      {incoming.data?.open.map((t) => <ReceiveForm key={t.id} shop={shop} transfer={t} />)}
      {incoming.data && incoming.data.recent.length > 0 && (
        <Card title="Recently received">
          <ul className="divide-y divide-ink/5 text-sm">
            {incoming.data.recent.map((t) => {
              const sent = t.items.reduce((s, i) => s + i.qty, 0)
              const got = t.items.reduce((s, i) => s + (i.receivedQty ?? i.qty), 0)
              return (
                <li key={t.id} className="py-2">
                  <span className="font-medium">{t.number}</span> from {t.fromLocation.name}: {got} of {sent} pcs
                  {t.receivedBy && ` · ${t.receivedBy.name}`}
                  {t.receivedAt && ` · ${formatDateTime(t.receivedAt)}`}
                  {got < sent && <span className="ml-2"><Badge tone="warning">{sent - got} short</Badge></span>}
                  {t.receiveNote && <span className="block text-ink/60">{t.receiveNote}</span>}
                </li>
              )
            })}
          </ul>
        </Card>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Return / move requests from the store

function ReturnForm({ shop, req }: { shop: Shop; req: StockRequest }) {
  const [edits, setEdits] = useState<Record<number, number>>({})
  const [note, setNote] = useState('')
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState('')
  const invalidate = useInvalidateStock(shop.id)
  const plan = sendPlan(req.lines, edits)
  const send = useMutation({ mutationFn: () => sendReturn(shop.id, req.id, plan.lines, note), onSuccess: invalidate })
  const decline = useMutation({ mutationFn: () => declineReturn(shop.id, req.id, reason), onSuccess: invalidate })
  const error = send.error ?? decline.error

  return (
    <Card title={`${req.number}: send to ${req.toLocation.name}`} subtitle={`Asked ${formatDateTime(req.createdAt)}${req.createdBy ? ` by ${req.createdBy.name}` : ''}`}>
      {req.note && <p className="mb-3 text-sm text-ink/70">{req.note}</p>}
      <table className="w-full text-sm">
        <thead className="text-left text-ink/60">
          <tr>
            <th scope="col" className="py-2 font-medium">Item</th>
            <th scope="col" className="py-2 text-right font-medium">Asked</th>
            <th scope="col" className="py-2 text-right font-medium">Send</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink/5">
          {req.lines.map((line, n) => (
            <tr key={line.id}>
              <td className="py-2"><VariantCell variant={line.variant} /></td>
              <td className="py-2 text-right tabular-nums">{line.qty}</td>
              <td className="py-2 text-right">
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={line.qty}
                  aria-label={`Send of ${variantText(line.variant)}`}
                  value={plan.lines[n].qty}
                  onChange={(e) => setEdits((cur) => ({ ...cur, [line.id]: clampQty(e.target.value, line.qty) }))}
                  className={qtyClass}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-ink/60">You cannot send more than this shop has on hand; the server checks it.</p>
      {declining ? (
        <div className="mt-3">
          <label className="block text-sm font-medium">
            Reason for declining
            <textarea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className={`${fieldClass} mt-1 min-h-16 w-full text-base`} />
          </label>
        </div>
      ) : (
        <label className="mt-3 block text-sm font-medium">
          Note (optional)
          <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className={`${fieldClass} mt-1 min-h-11 w-full text-base`} />
        </label>
      )}
      {error && <div className="mt-3"><Banner>{errorMessage(error)}</Banner></div>}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {declining ? (
          <>
            <Button size="lg" onClick={() => setDeclining(false)}>Back</Button>
            <Button variant="critical" size="lg" loading={decline.isPending} disabled={reason.trim().length < 3} onClick={() => decline.mutate()}>
              Decline request
            </Button>
          </>
        ) : (
          <>
            <Button size="lg" onClick={() => setDeclining(true)}>Decline…</Button>
            <Button variant="primary" size="lg" loading={send.isPending} disabled={plan.total === 0} onClick={() => send.mutate()}>
              Send {plan.total} pcs
            </Button>
          </>
        )}
      </div>
    </Card>
  )
}

function RecentRequests({ items }: { items: StockRequest[] }) {
  if (items.length === 0) return null
  return (
    <Card title="Earlier">
      <ul className="divide-y divide-ink/5 text-sm">
        {items.map((r) => {
          const asked = r.lines.reduce((s, l) => s + l.qty, 0)
          const sent = r.lines.reduce((s, l) => s + l.sentQty, 0)
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="font-medium">{r.number}</span>
              <Badge tone={r.status === 'DECLINED' ? 'critical' : r.status === 'CANCELLED' ? 'neutral' : 'success'}>{requestStatusLabel[r.status]}</Badge>
              <span className="text-ink/70">
                {sent > 0 ? `${sent} of ${asked} pcs` : `${asked} pcs`}
                {r.decidedAt && ` · ${formatDateTime(r.decidedAt)}`}
                {r.transfers.length > 0 && ` · ${r.transfers.map((t) => t.number).join(', ')}`}
              </span>
              {r.decisionNote && <span className="basis-full text-ink/60">{r.decisionNote}</span>}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

export function ReturnsPanel({ shop }: { shop: Shop }) {
  const returns = useQuery({ queryKey: [...stockKey(shop.id), 'returns'], queryFn: () => fetchReturns(shop.id) })
  return (
    <div className="space-y-4">
      <QueryStates query={returns} empty={!!returns.data && returns.data.open.length === 0} emptyText="The store has not asked this shop to send anything." />
      {returns.data?.open.map((r) => <ReturnForm key={r.id} shop={shop} req={r} />)}
      {returns.data && <RecentRequests items={returns.data.recent} />}
    </div>
  )
}

// ---------------------------------------------------------------- Website order picks

export function PicksPanel({ shop }: { shop: Shop }) {
  const picks = useQuery({ queryKey: [...stockKey(shop.id), 'picks'], queryFn: () => fetchPicks(shop.id) })
  const invalidate = useInvalidateStock(shop.id)
  const step = useMutation({
    mutationFn: ({ id, next }: { id: number; next: 'picked' | 'handed-over' }) => markPick(shop.id, id, next),
    onSettled: invalidate,
  })

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink/70">Stock for these website orders was already taken from this shop at checkout. Pick the items and hand them to the dispatch team.</p>
      {step.isError && <Banner>{errorMessage(step.error)}</Banner>}
      <QueryStates query={picks} empty={picks.data?.length === 0} emptyText="No website orders to pick from this shop." />
      {picks.data?.map((order) => (
        <Card key={order.orderNo} title={`Order ${order.orderNo}`} subtitle={`${formatDateTime(order.createdAt)} · ${order.status === 'PACKED' ? 'Packed' : 'Paid'}`}>
          <ul className="divide-y divide-ink/5 text-sm">
            {order.lines.map((line) => {
              const next = nextPickStep(line)
              return (
                <li key={line.orderItemId} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block font-medium">
                      {line.productName} · {line.variantLabel} <span className="tabular-nums">× {line.qty}</span>
                    </span>
                    <span className="block font-mono text-xs text-ink/60">{line.sku}{line.barcode && ` · ${line.barcode}`}</span>
                    <span className="block text-xs text-ink/70">
                      {line.handedOverAt
                        ? `Handed over by ${line.handedOverBy ?? 'staff'} · ${formatDateTime(line.handedOverAt)}`
                        : line.pickedAt
                          ? `Picked by ${line.pickedBy ?? 'staff'} · ${formatDateTime(line.pickedAt)}`
                          : 'Not picked yet'}
                    </span>
                  </span>
                  {next && (
                    <Button
                      variant={next === 'picked' ? 'primary' : 'secondary'}
                      size="lg"
                      loading={step.isPending && step.variables?.id === line.orderItemId}
                      onClick={() => step.mutate({ id: line.orderItemId, next })}
                    >
                      {next === 'picked' ? 'Mark picked' : 'Mark handed over'}
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        </Card>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- Requests to the store

export type DraftLine = { variant: StockVariant; qty: number }

export function RequestsPanel({
  shop,
  draft,
  onDraftChange,
  onPrefill,
  prefilling,
}: {
  shop: Shop
  draft: Record<number, DraftLine>
  onDraftChange: (next: Record<number, DraftLine>) => void
  onPrefill: () => void
  prefilling: boolean
}) {
  const [note, setNote] = useState('')
  const requests = useQuery({ queryKey: [...stockKey(shop.id), 'requests'], queryFn: () => fetchMyRequests(shop.id) })
  const invalidate = useInvalidateStock(shop.id)
  const lines = Object.values(draft)
  const create = useMutation({
    mutationFn: () => createRequest(shop.id, lines.map((l) => ({ variantId: l.variant.id, qty: l.qty })), note),
    onSuccess: () => {
      onDraftChange({})
      setNote('')
      invalidate()
    },
  })
  const cancel = useMutation({ mutationFn: (id: number) => cancelRequest(shop.id, id), onSettled: invalidate })

  const setQty = (variantId: number, qty: number) => {
    const next = { ...draft }
    if (qty <= 0) delete next[variantId]
    else next[variantId] = { ...next[variantId], qty }
    onDraftChange(next)
  }

  return (
    <div className="space-y-4">
      <Card
        title="New request to the store"
        actions={<Button loading={prefilling} onClick={onPrefill}>Add low-stock sizes</Button>}
      >
        {lines.length === 0 ? (
          <p className="text-sm text-ink/70">Add sizes with “Request” on the Stock tab, or add every low-stock size here.</p>
        ) : (
          <ul className="divide-y divide-ink/5 text-sm">
            {lines.map((l) => (
              <li key={l.variant.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0"><VariantCell variant={l.variant} /></span>
                <span className="flex items-center gap-2">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={10000}
                    aria-label={`Quantity of ${variantText(l.variant)}`}
                    value={l.qty}
                    onChange={(e) => setQty(l.variant.id, clampQty(e.target.value, 10000))}
                    className={qtyClass}
                  />
                  <Button size="lg" aria-label={`Remove ${variantText(l.variant)}`} onClick={() => setQty(l.variant.id, 0)}>Remove</Button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <label className="mt-3 block text-sm font-medium">
          Note (optional)
          <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className={`${fieldClass} mt-1 min-h-11 w-full text-base`} />
        </label>
        {create.isError && <div className="mt-3"><Banner>{errorMessage(create.error)}</Banner></div>}
        {create.isSuccess && <div className="mt-3"><Banner tone="success">Request {create.data.number} sent to the store.</Banner></div>}
        <div className="mt-3 flex justify-end">
          <Button variant="primary" size="lg" loading={create.isPending} disabled={lines.length === 0} onClick={() => create.mutate()}>
            Send request ({lines.length} {lines.length === 1 ? 'size' : 'sizes'})
          </Button>
        </div>
      </Card>

      {cancel.isError && <Banner>{errorMessage(cancel.error)}</Banner>}
      <QueryStates query={requests} empty={false} emptyText="" />
      {requests.data && requests.data.open.length > 0 && (
        <Card title="Waiting for the store">
          <ul className="divide-y divide-ink/5 text-sm">
            {requests.data.open.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span>
                  <span className="font-medium">{r.number}</span> · {r.lines.reduce((s, l) => s + l.qty, 0)} pcs in {r.lines.length} lines · {formatDateTime(r.createdAt)}
                </span>
                <Button size="lg" loading={cancel.isPending && cancel.variables === r.id} onClick={() => cancel.mutate(r.id)}>
                  Cancel {r.number}
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {requests.data && <RecentRequests items={requests.data.recent} />}
    </div>
  )
}
