import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { Banner, Button, Card, EmptyState, ErrorState, LoadingState, Page, PageLayout } from '@boon/ui'
import { ApiError } from '../../lib/api.ts'
import { formatDateTime } from '../../lib/format.ts'
import {
  advanceTransfer,
  createTransfer,
  fetchTransfer,
  inventoryQueryKey,
  transferQueryKey,
  type Transfer,
  type TransferAction,
  type VariantRef,
} from '../../lib/inventory.ts'
import { Dialog, errorMessage, fieldClass, TransferStatusBadge, useLocations, VariantPicker, variantName } from './shared.tsx'

export function TransferDetailPage() {
  const { id } = useParams()
  if (id === 'new') return <NewTransfer />
  const transferId = Number(id)
  return Number.isInteger(transferId) && transferId > 0 ? <ExistingTransfer id={transferId} /> : <MissingTransfer />
}

const MissingTransfer = () => (
  <Page title="Transfer not found" backTo="/transfers" backLabel="Transfers" narrow>
    <EmptyState heading="This transfer does not exist">It may have been deleted, or the link is wrong.</EmptyState>
  </Page>
)

type Line = { variant: VariantRef; qty: string }

function NewTransfer() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const locations = useLocations()
  const active = locations.data?.filter((l) => l.active) ?? []
  const [pickedFrom, setPickedFrom] = useState('')
  // New transfers usually leave the MAIN warehouse, so it is preselected until the user picks another source.
  const fromId = pickedFrom || String(active.find((l) => l.code === 'MAIN')?.id ?? '')
  const [toId, setToId] = useState('')
  const [note, setNote] = useState('')
  const [lines, setLines] = useState<Line[]>([])

  const create = useMutation({
    mutationFn: createTransfer,
    onSuccess: async (transfer) => {
      await queryClient.invalidateQueries({ queryKey: inventoryQueryKey })
      navigate(`/transfers/${transfer.id}`, { replace: true })
    },
  })

  const qtyValid = (qty: string) => Number.isInteger(Number(qty)) && Number(qty) > 0
  const valid = fromId !== '' && toId !== '' && fromId !== toId && lines.length > 0 && lines.every((l) => qtyValid(l.qty))

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!valid) return
    create.mutate({
      fromLocationId: Number(fromId),
      toLocationId: Number(toId),
      note: note.trim() || undefined,
      items: lines.map((l) => ({ variantId: l.variant.id, qty: Number(l.qty) })),
    })
  }

  if (locations.isPending) return <LoadingState label="Loading locations…" />
  if (locations.isError) return <ErrorState onRetry={() => locations.refetch()} />

  return (
    <Page title="Create transfer" backTo="/transfers" backLabel="Transfers">
      <form onSubmit={onSubmit}>
        <PageLayout
          main={
            <Card title="Items">
              <VariantPicker
                label="Add a variant to this transfer"
                exclude={lines.map((l) => l.variant.id)}
                onPick={(variant) => setLines((prev) => [...prev, { variant, qty: '1' }])}
              />
              {lines.length === 0 ? (
                <p className="mt-4 text-sm text-ink/60">Search by SKU or product name and pick the variants to move.</p>
              ) : (
                <ul className="mt-4 divide-y divide-ink/5">
                  {lines.map((line) => (
                    <li key={line.variant.id} className="flex items-center gap-3 py-2 text-sm">
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{variantName(line.variant)}</p>
                        <p className="font-mono text-xs text-ink/60">{line.variant.sku}</p>
                      </div>
                      <label className="sr-only" htmlFor={`qty-${line.variant.id}`}>Quantity of {line.variant.sku}</label>
                      <input
                        id={`qty-${line.variant.id}`}
                        type="number"
                        min={1}
                        step={1}
                        inputMode="numeric"
                        value={line.qty}
                        aria-invalid={!qtyValid(line.qty)}
                        onChange={(e) =>
                          setLines((prev) => prev.map((l) => (l.variant.id === line.variant.id ? { ...l, qty: e.target.value } : l)))
                        }
                        className={`${fieldClass} w-24 tabular-nums`}
                      />
                      <Button variant="plain" onClick={() => setLines((prev) => prev.filter((l) => l.variant.id !== line.variant.id))}>
                        Remove<span className="sr-only"> {line.variant.sku}</span>
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          }
          aside={
            <Card title="Route">
              <div className="space-y-3 text-sm">
                <label className="block">
                  <span className="mb-1 block font-medium">From</span>
                  <select required className={`${fieldClass} w-full`} value={fromId} onChange={(e) => setPickedFrom(e.target.value)}>
                    <option value="">Choose a location</option>
                    {active.map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block font-medium">To</span>
                  <select required className={`${fieldClass} w-full`} value={toId} onChange={(e) => setToId(e.target.value)}>
                    <option value="">Choose a location</option>
                    {active.filter((l) => String(l.id) !== fromId).map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block font-medium">Note <span className="font-normal text-ink/60">(optional)</span></span>
                  <textarea rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className={`${fieldClass} w-full`} />
                </label>
                {create.isError && <Banner title="Transfer not created">{errorMessage(create.error)}</Banner>}
                <Button type="submit" variant="primary" className="w-full" disabled={!valid} loading={create.isPending} loadingLabel="Saving…">
                  Save draft
                </Button>
                <p className="text-xs text-ink/60">Stock moves only when you send the transfer.</p>
              </div>
            </Card>
          }
        />
      </form>
    </Page>
  )
}

const actionCopy: Record<TransferAction, { label: string; busy: string; confirm: string }> = {
  send: { label: 'Send', busy: 'Sending…', confirm: 'Stock leaves the source location now.' },
  receive: { label: 'Receive', busy: 'Receiving…', confirm: 'Stock is added to the destination now.' },
  cancel: { label: 'Cancel transfer', busy: 'Cancelling…', confirm: 'If the transfer was sent, its stock goes back to the source.' },
}

function ExistingTransfer({ id }: { id: number }) {
  const queryClient = useQueryClient()
  const transfer = useQuery({ queryKey: transferQueryKey(id), queryFn: () => fetchTransfer(id) })
  const [confirming, setConfirming] = useState<TransferAction | null>(null)
  const advance = useMutation({
    mutationFn: (action: TransferAction) => advanceTransfer(id, action),
    onSuccess: (updated) => {
      queryClient.setQueryData(transferQueryKey(id), updated)
      setConfirming(null)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: inventoryQueryKey }),
  })

  if (transfer.isPending) return <LoadingState label="Loading transfer…" />
  if (transfer.isError) {
    if (transfer.error instanceof ApiError && transfer.error.status === 404) return <MissingTransfer />
    return <ErrorState onRetry={() => transfer.refetch()} />
  }
  const t: Transfer = transfer.data
  const actions: TransferAction[] = t.status === 'DRAFT' ? ['send', 'cancel'] : t.status === 'SENT' ? ['receive', 'cancel'] : []
  const totalUnits = t.items.reduce((sum, i) => sum + i.qty, 0)

  return (
    <Page
      title={t.number}
      titleMeta={<TransferStatusBadge status={t.status} />}
      backTo="/transfers"
      backLabel="Transfers"
      primaryAction={
        actions[0] && <Button variant="primary" onClick={() => setConfirming(actions[0])}>{actionCopy[actions[0]].label}</Button>
      }
      secondaryActions={actions[1] && <Button onClick={() => setConfirming(actions[1])}>{actionCopy[actions[1]].label}</Button>}
    >
      <PageLayout
        main={
          <Card title={`Items · ${totalUnits} units`} flush>
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Transfer items</caption>
              <thead className="border-b border-line bg-mist/70 text-xs font-semibold text-ink/70">
                <tr>
                  <th scope="col" className="px-4 py-2">Variant</th>
                  <th scope="col" className="px-4 py-2">SKU</th>
                  <th scope="col" className="px-4 py-2 text-right">Quantity</th>
                </tr>
              </thead>
              <tbody>
                {t.items.map((item) => (
                  <tr key={item.id} className="border-b border-ink/5 last:border-0">
                    <td className="px-4 py-2 font-medium">{variantName(item.variant)}</td>
                    <td className="px-4 py-2 font-mono text-xs text-ink/70">{item.variant.sku}</td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {item.qty}
                      {item.receivedQty != null && item.receivedQty < item.qty && (
                        <span className="block text-xs text-critical">{item.receivedQty} received</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        }
        aside={
          <Card title="Details">
            <dl className="space-y-2 text-sm">
              <div><dt className="text-ink/60">From</dt><dd className="font-medium">{t.fromLocation.name}</dd></div>
              <div><dt className="text-ink/60">To</dt><dd className="font-medium">{t.toLocation.name}</dd></div>
              <div><dt className="text-ink/60">Created</dt><dd>{formatDateTime(t.createdAt)} by {t.createdBy.name}</dd></div>
              {t.sentAt && <div><dt className="text-ink/60">Sent</dt><dd>{formatDateTime(t.sentAt)}</dd></div>}
              {t.receivedAt && <div><dt className="text-ink/60">Received</dt><dd>{formatDateTime(t.receivedAt)}{t.receivedBy && ` by ${t.receivedBy.name}`}</dd></div>}
              {t.receiveNote && <div><dt className="text-ink/60">Receipt note</dt><dd className="whitespace-pre-line">{t.receiveNote}</dd></div>}
              {t.request && <div><dt className="text-ink/60">For request</dt><dd>{t.request.number}</dd></div>}
              {t.cancelledAt && <div><dt className="text-ink/60">Cancelled</dt><dd>{formatDateTime(t.cancelledAt)}</dd></div>}
              {t.note && <div><dt className="text-ink/60">Note</dt><dd className="whitespace-pre-line">{t.note}</dd></div>}
            </dl>
          </Card>
        }
      />
      <Dialog
        open={confirming !== null}
        title={confirming ? `${actionCopy[confirming].label} ${t.number}?` : ''}
        onClose={() => {
          setConfirming(null)
          advance.reset()
        }}
      >
        {confirming && (
          <div className="space-y-4 text-sm">
            <p>{actionCopy[confirming].confirm}</p>
            {advance.isError && <Banner title="Not changed">{errorMessage(advance.error)}</Banner>}
            <div className="flex justify-end gap-2">
              <Button onClick={() => setConfirming(null)}>Back</Button>
              <Button
                variant={confirming === 'cancel' ? 'critical' : 'primary'}
                loading={advance.isPending}
                loadingLabel={actionCopy[confirming].busy}
                onClick={() => advance.mutate(confirming)}
              >
                {actionCopy[confirming].label}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </Page>
  )
}
