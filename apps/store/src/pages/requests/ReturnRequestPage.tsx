import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { Banner, Button, Card, ErrorState, LoadingState, Page, PageLayout, StickyActionBar } from '@boon/ui'
import type { VariantRef } from '../../lib/inventory.ts'
import { createReturnRequest, stockRequestsKey } from '../../lib/stockRequests.ts'
import { errorMessage, fieldClass, useLocations, VariantPicker, variantName } from '../inventory/shared.tsx'

type Line = { variant: VariantRef; qty: string }
const qtyValid = (qty: string) => Number.isInteger(Number(qty)) && Number(qty) > 0

/** The store asks a shop to send stock back to MAIN or on to another shop. The shop confirms on its POS Stock page. */
export function ReturnRequestPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const locations = useLocations()
  const active = (locations.data ?? []).filter((l) => l.active && l.type !== 'ONLINE')
  const shops = active.filter((l) => l.type === 'STORE')
  const [fromId, setFromId] = useState('')
  const [pickedTo, setPickedTo] = useState('')
  const toId = pickedTo || String(active.find((l) => l.code === 'MAIN')?.id ?? '')
  const [note, setNote] = useState('')
  const [lines, setLines] = useState<Line[]>([])

  const create = useMutation({
    mutationFn: createReturnRequest,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: stockRequestsKey })
      navigate('/transfers?tab=returns', { replace: true })
    },
  })
  const valid = fromId !== '' && toId !== '' && fromId !== toId && lines.length > 0 && lines.every((l) => qtyValid(l.qty))
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!valid) return
    create.mutate({
      fromLocationId: Number(fromId),
      toLocationId: Number(toId),
      note: note.trim() || undefined,
      lines: lines.map((l) => ({ variantId: l.variant.id, qty: Number(l.qty) })),
    })
  }

  if (locations.isPending) return <LoadingState label="Loading locations…" />
  if (locations.isError) return <ErrorState onRetry={() => locations.refetch()} />

  return (
    <Page title="Ask a shop to send stock back" backTo="/transfers?tab=returns" backLabel="Return requests">
      <form onSubmit={onSubmit}>
        <PageLayout
          main={
            <Card title="Items">
              <VariantPicker label="Add a variant" exclude={lines.map((l) => l.variant.id)} onPick={(variant) => setLines((prev) => [...prev, { variant, qty: '1' }])} />
              {lines.length === 0 ? (
                <p className="mt-4 text-sm text-ink/60">Search by SKU or product name and pick what the shop should send.</p>
              ) : (
                <ul className="mt-4 divide-y divide-ink/5">
                  {lines.map((line) => (
                    <li key={line.variant.id} className="flex items-center gap-3 py-2 text-sm">
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{variantName(line.variant)}</p>
                        <p className="font-mono text-xs text-ink/60">{line.variant.sku}</p>
                      </div>
                      <input
                        type="number"
                        min={1}
                        step={1}
                        inputMode="numeric"
                        aria-label={`Quantity of ${line.variant.sku}`}
                        value={line.qty}
                        aria-invalid={!qtyValid(line.qty)}
                        onChange={(e) => setLines((prev) => prev.map((l) => (l.variant.id === line.variant.id ? { ...l, qty: e.target.value } : l)))}
                        className={`${fieldClass} min-h-11 w-24 tabular-nums`}
                      />
                      <Button variant="plain" size="lg" onClick={() => setLines((prev) => prev.filter((l) => l.variant.id !== line.variant.id))}>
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
                  <span className="mb-1 block font-medium">Shop that sends</span>
                  <select required className={`${fieldClass} min-h-11 w-full`} value={fromId} onChange={(e) => setFromId(e.target.value)}>
                    <option value="">Choose a shop</option>
                    {shops.map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block font-medium">Send to</span>
                  <select required className={`${fieldClass} min-h-11 w-full`} value={toId} onChange={(e) => setPickedTo(e.target.value)}>
                    {active.filter((l) => String(l.id) !== fromId).map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block font-medium">Note <span className="font-normal text-ink/60">(optional)</span></span>
                  <textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={`${fieldClass} w-full`} />
                </label>
              </div>
            </Card>
          }
        />
        {create.isError && <div className="mt-4"><Banner title="Request not sent">{errorMessage(create.error)}</Banner></div>}
        <StickyActionBar>
          <Button type="submit" variant="primary" size="lg" loading={create.isPending} disabled={!valid}>
            Send request to the shop
          </Button>
        </StickyActionBar>
      </form>
    </Page>
  )
}
