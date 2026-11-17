import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Banner, Button, Card, Checkbox, EmptyState, ErrorState, Field, IconButton, Input, LoadingState, Page, Select, StickyActionBar } from '@boon/ui'
import { errorMessage } from '../../components/shared.tsx'
import { formatPaise } from '../../lib/format.ts'
import {
  fetchFavourites,
  fetchPosSettings,
  fetchPosShops,
  moveItem,
  posSettingsQueryKey,
  saveFavourites,
  savePosSettings,
  searchPosProducts,
  type PosItem,
  type PosSettings,
} from '../../lib/posSettings.ts'

const MAX_FAVOURITES = 48

function CapsCard() {
  const queryClient = useQueryClient()
  const settings = useQuery({ queryKey: posSettingsQueryKey, queryFn: fetchPosSettings })
  // Edits live in a draft until saved; with no draft the form shows the saved values.
  const [draft, setDraft] = useState<PosSettings | null>(null)
  const save = useMutation({
    mutationFn: savePosSettings,
    onSuccess: (saved) => {
      queryClient.setQueryData(posSettingsQueryKey, saved)
      setDraft(null)
    },
  })
  if (settings.isPending) return <Card title="Discounts and rounding"><LoadingState /></Card>
  if (settings.isError) return <Card title="Discounts and rounding"><ErrorState onRetry={() => settings.refetch()} /></Card>
  const form = draft ?? settings.data
  const pct = (value: string) => Math.min(100, Math.max(0, Math.round(Number(value) || 0)))
  const submit = (e: FormEvent) => {
    e.preventDefault()
    save.mutate(form)
  }

  return (
    <Card title="Discounts and rounding" subtitle="Shop staff may give up to these discounts. More needs an owner's username and password at the till. Owners and developers are not capped.">
      <form onSubmit={submit} className="space-y-4">
        {save.isError && <Banner tone="critical">{errorMessage(save.error)}</Banner>}
        {save.isSuccess && !draft && <Banner tone="success">Saved.</Banner>}
        <div className="flex flex-wrap gap-4">
          <Field label="Line discount cap (%)" help="Off a product's list price, including price changes.">
            <Input type="number" min={0} max={100} step={1} value={form.maxLineDiscountPct} onChange={(e) => setDraft({ ...form, maxLineDiscountPct: pct(e.target.value) })} />
          </Field>
          <Field label="Bill discount cap (%)" help="Off the bill subtotal.">
            <Input type="number" min={0} max={100} step={1} value={form.maxBillDiscountPct} onChange={(e) => setDraft({ ...form, maxBillDiscountPct: pct(e.target.value) })} />
          </Field>
        </div>
        <Checkbox label="Round bill totals to the nearest rupee" checked={form.roundOff} onChange={(e) => setDraft({ ...form, roundOff: e.target.checked })} />
        <Checkbox
          label="Require a 4-digit PIN for attendance"
          help="When staff mark a colleague's attendance on a shared till or store device, that colleague types their own PIN (4 to 6 digits). Developers set PINs on the Roles page."
          checked={form.attendanceRequirePin}
          onChange={(e) => setDraft({ ...form, attendanceRequirePin: e.target.checked })}
        />
        <StickyActionBar>
          {draft && <Button onClick={() => setDraft(null)}>Discard changes</Button>}
          <Button type="submit" variant="primary" disabled={!draft} loading={save.isPending} loadingLabel="Saving…">Save</Button>
        </StickyActionBar>
      </form>
    </Card>
  )
}

function FavouritesEditor({ shopId }: { shopId: number }) {
  const queryClient = useQueryClient()
  const key = [...posSettingsQueryKey, 'favourites', shopId]
  const saved = useQuery({ queryKey: key, queryFn: () => fetchFavourites(shopId) })
  const [draft, setDraft] = useState<PosItem[] | null>(null)
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const results = useQuery({ queryKey: [...key, 'search', search], queryFn: () => searchPosProducts(shopId, search), enabled: search !== '' })
  const save = useMutation({
    mutationFn: (items: PosItem[]) => saveFavourites(shopId, items.map((i) => i.variantId)),
    onSuccess: (items) => {
      queryClient.setQueryData(key, items)
      setDraft(null)
    },
  })

  if (saved.isPending) return <LoadingState />
  if (saved.isError) return <ErrorState onRetry={() => saved.refetch()} />
  const list = draft ?? saved.data
  const inList = new Set(list.map((i) => i.variantId))

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section aria-labelledby="quick-items-heading">
        <h3 id="quick-items-heading" className="mb-2 font-medium">Quick items ({list.length}/{MAX_FAVOURITES})</h3>
        {save.isError && <div className="mb-2"><Banner tone="critical">{errorMessage(save.error)}</Banner></div>}
        {list.length === 0 ? (
          <p className="text-sm text-ink/70">No quick items for this shop. Search for products to add.</p>
        ) : (
          <ol className="divide-y divide-line rounded-lg border border-line">
            {list.map((item, index) => (
              <li key={item.variantId} className="flex items-center gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  {item.productName} <span className="text-ink/60">· {item.label} · {item.sku}</span>
                </span>
                <span className="tabular-nums">{formatPaise(item.price)}</span>
                <IconButton icon="back" label={`Move ${item.productName} up`} className="rotate-90" disabled={index === 0} onClick={() => setDraft(moveItem(list, index, -1))} />
                <IconButton icon="back" label={`Move ${item.productName} down`} className="-rotate-90" disabled={index === list.length - 1} onClick={() => setDraft(moveItem(list, index, 1))} />
                <IconButton icon="trash" label={`Remove ${item.productName}`} onClick={() => setDraft(list.filter((i) => i.variantId !== item.variantId))} />
              </li>
            ))}
          </ol>
        )}
        <div className="mt-3 flex gap-2">
          <Button variant="primary" disabled={!draft} loading={save.isPending} loadingLabel="Saving…" onClick={() => save.mutate(list)}>Save quick items</Button>
          {draft && <Button onClick={() => setDraft(null)}>Discard changes</Button>}
        </div>
      </section>

      <section aria-labelledby="add-items-heading">
        <h3 id="add-items-heading" className="mb-2 font-medium">Add products</h3>
        <form
          className="flex items-end gap-2"
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            setSearch(q.trim())
          }}
        >
          <Field label="Name, SKU or barcode" className="flex-1">
            <Input value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />
          </Field>
          <Button type="submit" icon="search">Search</Button>
        </form>
        <div className="mt-3">
          {search === '' ? null : results.isPending ? (
            <LoadingState />
          ) : results.isError ? (
            <ErrorState onRetry={() => results.refetch()} />
          ) : results.data.length === 0 ? (
            <p className="text-sm text-ink/70">No products match “{search}”.</p>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {results.data.map((item) => (
                <li key={item.variantId} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1">
                    {item.productName} <span className="text-ink/60">· {item.label} · {item.sku} · {item.quantity} in shop</span>
                  </span>
                  <Button
                    size="sm"
                    icon="plus"
                    disabled={inList.has(item.variantId) || list.length >= MAX_FAVOURITES}
                    onClick={() => setDraft([...list, item])}
                  >
                    {inList.has(item.variantId) ? 'Added' : 'Add'}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  )
}

function FavouritesCard() {
  const shops = useQuery({ queryKey: [...posSettingsQueryKey, 'shops'], queryFn: fetchPosShops })
  const [choice, setChoice] = useState<number | null>(null)
  const shopId = choice ?? shops.data?.[0]?.id ?? null

  return (
    <Card title="Quick items" subtitle="Favourite products shown as buttons on each shop's till, in this order.">
      {shops.isPending ? (
        <LoadingState />
      ) : shops.isError ? (
        <ErrorState onRetry={() => shops.refetch()} />
      ) : !shopId ? (
        <EmptyState heading="No active shops" />
      ) : (
        <div className="space-y-4">
          <Field label="Shop">
            <Select value={shopId} onChange={(e) => setChoice(Number(e.target.value))}>
              {shops.data.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <FavouritesEditor key={shopId} shopId={shopId} />
        </div>
      )}
    </Card>
  )
}

export function PosSettingsPage() {
  return (
    <Page title="POS settings" subtitle="Till discount caps, rounding and quick items. Every change is recorded in the audit log.">
      <CapsCard />
      <FavouritesCard />
    </Page>
  )
}
