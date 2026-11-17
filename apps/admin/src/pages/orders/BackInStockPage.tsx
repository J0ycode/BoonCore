import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Badge, Banner, Button, EmptyState, ErrorState, LoadingState, Page, ResponsiveTable, Sheet, type Column } from '@boon/ui'
import { formatDateTime } from '../../lib/format.ts'
import { backInStockQueryKey, fetchBackInStock, fetchBackInStockProduct, type BackInStockProduct, type BackInStockRequest } from '../../lib/refunds.ts'

const STATUS: Record<BackInStockRequest['status'], { label: string; tone: 'neutral' | 'attention' | 'success' }> = {
  WAITING: { label: 'Waiting', tone: 'neutral' },
  PENDING: { label: 'Back in stock, not told yet', tone: 'attention' },
  SENT: { label: 'Emailed', tone: 'success' },
}

function RequestsSheet({ product, onClose }: { product: BackInStockProduct; onClose: () => void }) {
  const requests = useQuery({ queryKey: [...backInStockQueryKey, product.productId], queryFn: () => fetchBackInStockProduct(product.productId) })
  return (
    <Sheet open title={product.name} onClose={onClose} size="lg">
      {requests.isPending ? (
        <LoadingState label="Loading requests…" />
      ) : requests.isError ? (
        <ErrorState onRetry={() => requests.refetch()} />
      ) : (
        <ul className="divide-y divide-line text-sm" aria-label="Requests">
          {requests.data.items.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span>
                <span className="font-medium">{r.email ?? r.phone}</span>
                {r.email && r.phone && <span className="text-ink/60"> · {r.phone}</span>}
                <span className="block text-xs text-ink/60">Size {r.size} · asked {formatDateTime(r.createdAt)}</span>
              </span>
              <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  )
}

const columns: Column<BackInStockProduct>[] = [
  { id: 'name', header: 'Product', cell: (p) => <span className="font-medium">{p.name}</span> },
  { id: 'sizes', header: 'Sizes asked for', cell: (p) => p.sizes.map((s) => `${s.label} (${s.open})${s.inStock ? ' in stock' : ''}`).join(', ') || '—' },
  { id: 'waiting', header: 'Waiting', numeric: true, cell: (p) => p.waiting },
  { id: 'pending', header: 'To tell', numeric: true, cell: (p) => p.pending },
  { id: 'sent', header: 'Emailed', numeric: true, cell: (p) => p.sent },
]

/** Owner/developer: who asked to be told when a size is back, per product. */
export function BackInStockPage() {
  const list = useQuery({ queryKey: backInStockQueryKey, queryFn: fetchBackInStock })
  const [open, setOpen] = useState<BackInStockProduct | null>(null)
  return (
    <Page title="Back in stock requests" subtitle="Customers who asked to be told when a sold-out size returns. The most asked-for products come first.">
      {list.data && !list.data.smtpConfigured && (
        <Banner tone="warning">
          Email is not set up, so notices stay "not told yet". Customers who gave a phone number wait for WhatsApp, which comes later.
        </Banner>
      )}
      <ResponsiveTable
        label="Back in stock requests by product"
        rows={list.data?.items}
        rowKey={(p) => p.productId}
        columns={columns}
        card={{ primary: (p) => p.name, secondary: (p) => `${p.waiting} waiting · ${p.pending} to tell · ${p.sent} emailed` }}
        rowActions={(p) => <Button size="sm" onClick={() => setOpen(p)}>View requests</Button>}
        loading={list.isPending}
        error={list.isError}
        onRetry={() => list.refetch()}
        empty={<EmptyState heading="No requests yet" icon="bell">Sold-out sizes on the website show a "Notify me" form.</EmptyState>}
      />
      {open && <RequestsSheet product={open} onClose={() => setOpen(null)} />}
    </Page>
  )
}
