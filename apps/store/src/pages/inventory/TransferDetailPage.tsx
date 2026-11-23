import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { Banner, Button, Card, EmptyState, ErrorState, LoadingState, Page, PageLayout, ResponsiveTable, StickyActionBar } from '@boon/ui'
import { ApiError } from '../../lib/api.ts'
import { formatDateTime } from '../../lib/format.ts'
import {
  advanceTransfer,
  createTransfers,
  fetchTransfer,
  inventoryQueryKey,
  transferQueryKey,
  type Transfer,
  type StockedVariant,
  type TransferAction,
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

/** `qty` is keyed by destination key; a blank or 0 sends none of that item there. */
type Line = { variant: StockedVariant; qty: Record<number, string> }
type Destination = { key: number; toId: string }

const qtyOf = (qty: string | undefined) => (qty?.trim() ? Number(qty) : 0)
const qtyValid = (qty: string | undefined) => Number.isInteger(qtyOf(qty)) && qtyOf(qty) >= 0

function NewTransfer() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const locations = useLocations()
  const active = locations.data?.filter((l) => l.active) ?? []
  const [pickedFrom, setPickedFrom] = useState('')
  // New transfers usually leave the MAIN warehouse, so it is preselected until the user picks another source.
  const fromId = pickedFrom || String(active.find((l) => l.code === 'MAIN')?.id ?? '')
  const [destinations, setDestinations] = useState<Destination[]>([{ key: 1, toId: '' }])
  const nextKey = useRef(2)
  const [note, setNote] = useState('')
  const [lines, setLines] = useState<Line[]>([])

  const create = useMutation({
    mutationFn: createTransfers,
    onSuccess: async (transfers) => {
      await queryClient.invalidateQueries({ queryKey: inventoryQueryKey })
      navigate(transfers.length === 1 ? `/transfers/${transfers[0].id}` : '/transfers', { replace: true })
    },
  })

  const total = (line: Line) => destinations.reduce((sum, d) => sum + qtyOf(line.qty[d.key]), 0)
  const overStock = (line: Line) => total(line) > (line.variant.available ?? 0)
  const toIds = destinations.map((d) => d.toId)
  const routeValid = fromId !== '' && toIds.every((id) => id !== '' && id !== fromId) && new Set(toIds).size === toIds.length
  const linesValid =
    lines.length > 0 && lines.every((l) => destinations.every((d) => qtyValid(l.qty[d.key])) && total(l) > 0 && !overStock(l))
  const everyDestinationGets = destinations.every((d) => lines.some((l) => qtyOf(l.qty[d.key]) > 0))
  const valid = routeValid && linesValid && everyDestinationGets
  const nameOf = (id: string) => active.find((l) => String(l.id) === id)?.name ?? 'destination'

  const changeSource = (id: string) => {
    setPickedFrom(id)
    // The stock shown on each line belongs to the old source, so the items start over.
    setLines([])
  }
  const setQty = (variantId: number, key: number, qty: string) =>
    setLines((prev) => prev.map((l) => (l.variant.id === variantId ? { ...l, qty: { ...l.qty, [key]: qty } } : l)))
  const addDestination = () => {
    setDestinations((prev) => [...prev, { key: nextKey.current, toId: '' }])
    nextKey.current += 1
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!valid) return
    create.mutate({
      fromLocationId: Number(fromId),
      note: note.trim() || undefined,
      destinations: destinations.map((d) => ({
        toLocationId: Number(d.toId),
        items: lines.filter((l) => qtyOf(l.qty[d.key]) > 0).map((l) => ({ variantId: l.variant.id, qty: qtyOf(l.qty[d.key]) })),
      })),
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
              {fromId === '' ? (
                <p className="text-sm text-ink/60">Choose the location the stock leaves from first.</p>
              ) : (
                <VariantPicker
                  label="Add a variant to this transfer"
                  locationId={Number(fromId)}
                  exclude={lines.map((l) => l.variant.id)}
                  onPick={(variant) =>
                    setLines((prev) => [
                      ...prev,
                      { variant, qty: destinations.length === 1 && (variant.available ?? 0) > 0 ? { [destinations[0].key]: '1' } : {} },
                    ])
                  }
                />
              )}
              {fromId !== '' && lines.length === 0 ? (
                <p className="mt-4 text-sm text-ink/60">Search by SKU or product name and pick the variants to move.</p>
              ) : (
                <ul className="mt-4 divide-y divide-ink/5">
                  {lines.map((line) => (
                    <li key={line.variant.id} className="py-3 text-sm">
                      <div className="flex items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{variantName(line.variant)}</p>
                          <p className="font-mono text-xs text-ink/60">{line.variant.sku}</p>
                          <p id={`stock-${line.variant.id}`} className={`text-xs ${overStock(line) ? 'text-critical' : 'text-ink/60'}`}>
                            {line.variant.available ?? 0} in stock · {total(line)} to send
                            {overStock(line) && ' (more than the source holds)'}
                          </p>
                        </div>
                        <Button variant="plain" onClick={() => setLines((prev) => prev.filter((l) => l.variant.id !== line.variant.id))}>
                          Remove<span className="sr-only"> {line.variant.sku}</span>
                        </Button>
                      </div>
                      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {destinations.map((d) => (
                          <label key={d.key} className="flex items-center justify-between gap-2">
                            <span className="min-w-0 truncate text-ink/80">
                              <span className="sr-only">Quantity of {line.variant.sku} to </span>
                              {d.toId ? nameOf(d.toId) : 'Destination not chosen'}
                            </span>
                            <input
                              type="number"
                              min={0}
                              step={1}
                              inputMode="numeric"
                              value={line.qty[d.key] ?? ''}
                              aria-invalid={!qtyValid(line.qty[d.key]) || overStock(line)}
                              aria-describedby={`stock-${line.variant.id}`}
                              onChange={(e) => setQty(line.variant.id, d.key, e.target.value)}
                              className={`${fieldClass} w-24 shrink-0 tabular-nums`}
                            />
                          </label>
                        ))}
                      </div>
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
                  <select required className={`${fieldClass} w-full`} value={fromId} onChange={(e) => changeSource(e.target.value)}>
                    <option value="">Choose a location</option>
                    {active.map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </label>
                {destinations.map((d, i) => (
                  <div key={d.key} className="flex items-end gap-2">
                    <label className="block min-w-0 flex-1">
                      <span className="mb-1 block font-medium">To{destinations.length > 1 ? ` (${i + 1})` : ''}</span>
                      <select
                        required
                        className={`${fieldClass} w-full`}
                        value={d.toId}
                        onChange={(e) => setDestinations((prev) => prev.map((x) => (x.key === d.key ? { ...x, toId: e.target.value } : x)))}
                      >
                        <option value="">Choose a location</option>
                        {active
                          .filter((l) => String(l.id) !== fromId && (String(l.id) === d.toId || !toIds.includes(String(l.id))))
                          .map((l) => (
                            <option key={l.id} value={l.id}>{l.name}</option>
                          ))}
                      </select>
                    </label>
                    {destinations.length > 1 && (
                      <Button variant="plain" onClick={() => setDestinations((prev) => prev.filter((x) => x.key !== d.key))}>
                        Remove<span className="sr-only"> destination {i + 1}</span>
                      </Button>
                    )}
                  </div>
                ))}
                {destinations.length < active.length - 1 && (
                  <Button variant="secondary" icon="plus" onClick={addDestination}>Add destination</Button>
                )}
                <label className="block">
                  <span className="mb-1 block font-medium">Note <span className="font-normal text-ink/60">(optional)</span></span>
                  <textarea rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className={`${fieldClass} w-full`} />
                </label>
              </div>
            </Card>
          }
        />
        {routeValid && linesValid && !everyDestinationGets && (
          <p className="mt-4 text-sm text-critical">Give each destination at least one item, or remove it.</p>
        )}
        {create.isError && <div className="mt-4"><Banner title="Transfer not created">{errorMessage(create.error)}</Banner></div>}
        <StickyActionBar
          note={destinations.length > 1 ? 'Saves one draft per destination. Stock moves only when you send each one.' : 'Stock moves only when you send the transfer.'}
        >
          <Button type="submit" variant="primary" disabled={!valid} loading={create.isPending} loadingLabel="Saving…">
            {destinations.length > 1 ? 'Save drafts' : 'Save draft'}
          </Button>
        </StickyActionBar>
      </form>
    </Page>
  )
}

const actionCopy: Record<TransferAction, { label: string; busy: string; confirm: string }> = {
  send: { label: 'Send', busy: 'Sending…', confirm: 'Stock leaves the source location now.' },
  receive: { label: 'Receive', busy: 'Receiving…', confirm: 'Stock is added to the destination now.' },
  cancel: { label: 'Cancel transfer', busy: 'Cancelling…', confirm: 'If the transfer was sent, its stock goes back to the source.' },
}

function ItemQty({ item }: { item: Transfer['items'][number] }) {
  return (
    <>
      {item.qty}
      {item.receivedQty != null && item.receivedQty < item.qty && <span className="block text-xs text-critical">{item.receivedQty} received</span>}
    </>
  )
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
      actions={actions[1] ? [{ label: actionCopy[actions[1]].label, icon: 'close', critical: actions[1] === 'cancel', onSelect: () => setConfirming(actions[1]) }] : []}
    >
      <PageLayout
        main={
          <Card title={`Items · ${totalUnits} units`} flush>
            <ResponsiveTable
              label="Transfer items"
              rows={t.items}
              rowKey={(item) => item.id}
              columns={[
                { id: 'variant', header: 'Variant', cell: (item) => <span className="font-medium">{variantName(item.variant)}</span> },
                { id: 'sku', header: 'SKU', cell: (item) => <span className="font-mono text-xs text-ink/70">{item.variant.sku}</span> },
                { id: 'qty', header: 'Quantity', numeric: true, cell: (item) => <ItemQty item={item} /> },
              ]}
              card={{
                primary: (item) => variantName(item.variant),
                secondary: (item) => <span className="font-mono text-xs">{item.variant.sku}</span>,
                trailing: (item) => <ItemQty item={item} />,
              }}
            />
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
