import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useDeferredValue, useState, type ReactNode } from 'react'
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState, Pagination, Toolbar } from '@boon/ui'
import { fieldClass } from '../../lib/forms.ts'
import {
  fetchStockCategories,
  fetchVerifyItems,
  mrpText,
  sinceQuickPicks,
  verifyItemsKey,
  type VerifyFilters,
  type VerifyItem,
} from '../../lib/stock.ts'

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0')
const diffTone = (n: number) => (n > 0 ? 'text-success' : n < 0 ? 'text-critical' : 'text-ink/60')
const whenOf = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })

function Select({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  return (
    <label className="grid gap-1 text-sm sm:flex sm:items-center">
      <span className="font-medium sm:sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={fieldClass}>
        {children}
      </select>
    </label>
  )
}

/** Every size at the shop, marked Verified when counted since the chosen day. Tapping a row opens the count form. */
export function VerifyItemList({ shopId, onPick }: { shopId: number; onPick: (item: VerifyItem) => void }) {
  const picks = sinceQuickPicks()
  const defaults: VerifyFilters = { since: picks.today, status: 'all', q: '', stock: 'all', diff: 'all', sort: 'name', page: 1 }
  const [f, setF] = useState<VerifyFilters>(defaults)
  const q = useDeferredValue(f.q)
  const set = (patch: Partial<VerifyFilters>) => setF((prev) => ({ ...prev, page: 1, ...patch }))

  const categories = useQuery({ queryKey: ['pos', 'stock-categories'], queryFn: fetchStockCategories, staleTime: 300_000 })
  const items = useQuery({
    queryKey: [...verifyItemsKey(shopId), { ...f, q }],
    queryFn: () => fetchVerifyItems(shopId, { ...f, q }),
    placeholderData: keepPreviousData,
    staleTime: 0,
  })
  const s = items.data?.summary
  const pct = s && s.total > 0 ? Math.round((s.verified / s.total) * 100) : 0
  const active = [f.status !== 'all', f.categoryId, f.stock !== 'all', f.diff !== 'all', f.sort !== 'name'].filter(Boolean).length

  return (
    <Card title="All sizes" flush>
      <div className="space-y-3 border-b border-line p-4">
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Verified since</span>
            <input type="date" value={f.since} max={picks.today} required onChange={(e) => e.target.value && set({ since: e.target.value })} className={fieldClass} />
          </label>
          {(
            [
              ['Today', picks.today],
              ['This week', picks.week],
              ['This month', picks.month],
            ] as const
          ).map(([label, ymd]) => (
            <Button key={label} variant={f.since === ymd ? 'primary' : 'plain'} aria-pressed={f.since === ymd} onClick={() => set({ since: ymd })}>
              {label}
            </Button>
          ))}
        </div>

        {s && (
          <div aria-live="polite">
            <p className="text-sm">
              <span className="font-semibold tabular-nums">{s.verified}</span> of <span className="tabular-nums">{s.total}</span> verified ·{' '}
              <span className="tabular-nums">{s.unverified}</span> not verified · <span className="tabular-nums">{s.difference}</span> with difference
            </p>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-line" role="progressbar" aria-label="Verified" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
              <div className="h-full w-full origin-left bg-success transition-transform" style={{ transform: `scaleX(${pct / 100})` }} />
            </div>
          </div>
        )}

        <Toolbar
          search={f.q}
          onSearch={(v) => set({ q: v })}
          searchLabel="Search sizes"
          searchPlaceholder="Product, SKU or barcode"
          activeFilters={active}
          onClearFilters={() => setF({ ...defaults, since: f.since, q: f.q })}
          filters={
            <>
              <Select label="Status" value={f.status} onChange={(v) => set({ status: v as VerifyFilters['status'] })}>
                <option value="all">All statuses</option>
                <option value="verified">Verified</option>
                <option value="unverified">Not verified</option>
                <option value="difference">Verified with difference</option>
                <option value="matching">Verified matching</option>
              </Select>
              <Select label="Category" value={String(f.categoryId ?? '')} onChange={(v) => set({ categoryId: v ? Number(v) : undefined })}>
                <option value="">All categories</option>
                {categories.data?.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
              <Select label="Stock level" value={f.stock} onChange={(v) => set({ stock: v as VerifyFilters['stock'] })}>
                <option value="all">Any stock</option>
                <option value="in">In stock</option>
                <option value="low">Low stock</option>
                <option value="zero">Zero</option>
                <option value="negative">Negative</option>
              </Select>
              <Select label="Difference" value={f.diff} onChange={(v) => set({ diff: v as VerifyFilters['diff'] })}>
                <option value="all">Any difference</option>
                <option value="plus">More than system (+)</option>
                <option value="minus">Less than system (−)</option>
              </Select>
              <Select label="Sort" value={f.sort} onChange={(v) => set({ sort: v as VerifyFilters['sort'] })}>
                <option value="name">Sort: name</option>
                <option value="quantity">Sort: quantity</option>
                <option value="verified">Sort: last verified</option>
                <option value="difference">Sort: difference</option>
              </Select>
            </>
          }
        />
      </div>

      {items.isPending ? (
        <LoadingState label="Loading sizes…" />
      ) : items.isError ? (
        <ErrorState onRetry={() => void items.refetch()} />
      ) : items.data.items.length === 0 ? (
        <EmptyState heading="No sizes match">Change the filters or search.</EmptyState>
      ) : (
        <ul className="divide-y divide-line">
          {items.data.items.map((it) => (
            <li key={it.variantId}>
              <button
                type="button"
                onClick={() => onPick(it)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ink/5 focus-visible:outline-2 focus-visible:outline-indigo"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {it.productName} <span className="text-ink/60">· {it.label}</span>
                  </span>
                  <span className="block text-xs text-ink/60">
                    {[it.sku, mrpText(it.mrp, it.price), `System ${it.quantity}`, it.verifiedAt && `${whenOf(it.verifiedAt)}`, it.verifiedBy].filter(Boolean).join(' · ')}
                  </span>
                </span>
                {it.verifiedAt ? (
                  <span className="flex items-center gap-2">
                    <Badge tone="success">Verified</Badge>
                    <span className={`w-10 text-right font-semibold tabular-nums ${diffTone(it.delta ?? 0)}`}>{signed(it.delta ?? 0)}</span>
                  </span>
                ) : (
                  <Badge tone="neutral">Not verified</Badge>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {items.data && <Pagination page={f.page} total={items.data.total} pageSize={items.data.pageSize} noun="sizes" onPage={(page) => setF((prev) => ({ ...prev, page }))} />}
    </Card>
  )
}
