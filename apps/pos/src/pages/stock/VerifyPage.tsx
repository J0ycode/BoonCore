import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type FormEvent } from 'react'
import { Banner, Button, Card, Dialog, EmptyState, ErrorState, LoadingState, Page } from '@boon/ui'
import { useShop } from '../../components/Layout.tsx'
import { errorMessage, fieldClass } from '../../lib/forms.ts'
import type { ProductHit } from '../../lib/pos.ts'
import { fetchVerifications, isLargeDifference, saveVerification, stockKey, verificationsKey, verifyItemsKey, mrpText, type VerifyItem } from '../../lib/stock.ts'
import { ScanBar } from '../till/ScanBar.tsx'
import { VerifyItemList } from './VerifyItemList.tsx'

type Target = Pick<ProductHit, 'variantId' | 'productName' | 'label' | 'sku' | 'quantity' | 'price'> & { mrp: number | null }

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0')
const diffTone = (n: number) => (n > 0 ? 'text-success' : n < 0 ? 'text-critical' : 'text-ink/60')
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })

/** Count the shelf one size at a time. Each confirmed count is saved at once and sets the shop's stock to it. */
export function VerifyPage() {
  const shop = useShop()
  const queryClient = useQueryClient()
  const scanRef = useRef<HTMLInputElement>(null)
  const [term, setTerm] = useState('')
  const [hit, setHit] = useState<Target | null>(null)
  const [counted, setCounted] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)

  const list = useQuery({ queryKey: verificationsKey(shop.id), queryFn: () => fetchVerifications(shop.id), staleTime: 0 })
  const save = useMutation({
    mutationFn: saveVerification,
    onSuccess: (r) => {
      setSaved(`${r.movement.variant.product.name} · ${r.movement.variant.label}: stock set to ${r.counted} (${signed(r.delta)}).`)
      setHit(null)
      setCounted('')
      setConfirming(false)
      void queryClient.invalidateQueries({ queryKey: verificationsKey(shop.id) })
      void queryClient.invalidateQueries({ queryKey: verifyItemsKey(shop.id) })
      void queryClient.invalidateQueries({ queryKey: stockKey(shop.id) })
      void queryClient.invalidateQueries({ queryKey: ['pos', 'search', shop.id] })
      scanRef.current?.focus()
    },
    onError: () => setConfirming(false),
  })

  const count = counted.trim() === '' ? null : Number(counted)
  const valid = count !== null && Number.isInteger(count) && count >= 0 && count <= 100_000
  const diff = hit && valid ? count - hit.quantity : null

  const pick = (h: Target) => {
    setHit(h)
    setTerm('')
    setCounted('')
    setSaved(null)
    save.reset()
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!hit || !valid) return
    if (isLargeDifference(hit.quantity, count)) setConfirming(true)
    else save.mutate({ locationId: shop.id, variantId: hit.variantId, counted: count })
  }

  return (
    <Page title="Stock verification" subtitle={`Count each size on the shelf at ${shop.name} and save it.`} narrow>
      <ScanBar shopId={shop.id} term={term} onTermChange={setTerm} onAdd={pick} inputRef={scanRef} placeholder="Scan barcode or type SKU / name" actionLabel="Verify" />
      {saved && <Banner tone="success">{saved}</Banner>}

      {hit && (
        <Card title={`${hit.productName} · ${hit.label}`} subtitle={`${hit.sku} · ${mrpText(hit.mrp, hit.price)}`}>
          <form onSubmit={submit} className="space-y-3">
            <p>
              System quantity: <span className="font-semibold tabular-nums">{hit.quantity}</span>
            </p>
            <div>
              <label htmlFor="counted" className="mb-1 block text-sm font-medium">
                Counted quantity
              </label>
              <input
                id="counted"
                type="number"
                inputMode="numeric"
                min={0}
                max={100_000}
                step={1}
                required
                autoFocus
                value={counted}
                onChange={(e) => setCounted(e.target.value)}
                className={`${fieldClass} w-40`}
              />
            </div>
            {diff !== null && (
              <p aria-live="polite">
                Difference: <span className={`font-semibold tabular-nums ${diffTone(diff)}`}>{signed(diff)}</span>
              </p>
            )}
            {save.isError && <Banner>{errorMessage(save.error, 'Could not save the count. Try again.')}</Banner>}
            <div className="flex gap-2">
              <Button type="submit" variant="primary" disabled={!valid} loading={save.isPending} loadingLabel="Saving…">
                Save count
              </Button>
              <Button variant="plain" onClick={() => setHit(null)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Dialog open={confirming && hit !== null && diff !== null} title="Large difference" onClose={() => setConfirming(false)}>
        {hit && diff !== null && (
          <div className="space-y-4">
            <p>
              The system shows {hit.quantity} but you counted {count}. Stock will change by{' '}
              <span className={`font-semibold ${diffTone(diff)}`}>{signed(diff)}</span>. Count again if unsure.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="plain" onClick={() => setConfirming(false)}>
                Go back
              </Button>
              <Button
                variant="primary"
                loading={save.isPending}
                loadingLabel="Saving…"
                onClick={() => valid && save.mutate({ locationId: shop.id, variantId: hit.variantId, counted: count })}
              >
                Save anyway
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      <Card title="Verified today" flush>
        {list.isPending ? (
          <LoadingState label="Loading counts…" />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : list.data.length === 0 ? (
          <EmptyState heading="Nothing verified yet today">Scan or search a product to start counting.</EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {list.data.map((v) => (
              <li key={v.id} className="flex items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {v.variant.product.name} <span className="text-ink/60">· {v.variant.label}</span>
                  </span>
                  <span className="block text-xs text-ink/60">
                    {[v.note, v.user?.name, timeOf(v.createdAt)].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className={`font-semibold tabular-nums ${diffTone(v.delta)}`}>{signed(v.delta)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <VerifyItemList
        shopId={shop.id}
        onPick={(it: VerifyItem) => {
          pick({ variantId: it.variantId, productName: it.productName, label: it.label, sku: it.sku, quantity: it.quantity, mrp: it.mrp, price: it.price })
          window.scrollTo({ top: 0, behavior: 'smooth' })
        }}
      />
    </Page>
  )
}
