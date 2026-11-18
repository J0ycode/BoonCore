import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Card, EmptyState, ErrorState, Page, Pagination, ResponsiveTable, Toolbar, useDebounced } from '@boon/ui'
import { fetchShopCustomers, type ShopCustomer } from '../../lib/customers.ts'
import { formatDateTime, formatPaise } from '../../lib/format.ts'

const lastVisit = (c: ShopCustomer) => (c.lastOrderAt ? formatDateTime(c.lastOrderAt) : '—')

/** Shop customers (a POS bill) with their shop bills only. Website-only customers are not here. */
export function CustomersPage() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const page = Number(params.get('page')) || 1
  const list = useQuery({
    queryKey: ['pos', 'customers', q, page],
    queryFn: () => fetchShopCustomers({ q: q || undefined, page }),
    placeholderData: keepPreviousData,
  })
  const [text, setText] = useState(q)
  // Search once typing pauses, so each keystroke does not hit the API. A new search starts at page 1.
  const settled = useDebounced(text.trim())
  useEffect(() => {
    if (settled !== q) setParams(settled ? { q: settled } : {}, { replace: true })
  }, [settled, q, setParams])
  const customers = list.data?.customers

  return (
    <Page title="Customers" subtitle="People billed at the shop. Totals count shop bills only.">
      <Toolbar search={text} onSearch={setText} searchLabel="Search customers" searchPlaceholder="Name, phone or email" />
      <Card flush>
        {list.isError && !customers ? (
          <ErrorState onRetry={() => list.refetch()} />
        ) : customers?.length === 0 ? (
          <EmptyState heading={q ? 'No customers match' : 'No shop customers yet'}>{q ? 'Try a different search.' : null}</EmptyState>
        ) : (
          <>
            <ResponsiveTable
              label="Customers"
              rows={customers}
              rowKey={(c) => c.id}
              loading={list.isPending}
              stale={list.isPlaceholderData}
              rowHref={(c) => `/customers/${c.id}`}
              columns={[
                { id: 'customer', header: 'Customer', cell: (c) => c.name },
                { id: 'phone', header: 'Phone', cell: (c) => c.phone ?? '—' },
                { id: 'bills', header: 'Bills', numeric: true, cell: (c) => c.orderCount },
                { id: 'value', header: 'Value', numeric: true, cell: (c) => formatPaise(c.totalSpent) },
                { id: 'last', header: 'Last visit', cell: lastVisit },
              ]}
              card={{
                primary: (c) => c.name,
                secondary: (c) => [c.phone, `Last visit ${lastVisit(c)}`].filter(Boolean).join(' · '),
                trailing: (c) => (
                  <>
                    <span className="font-medium">{formatPaise(c.totalSpent)}</span>
                    <span className="text-[13px] text-muted">{c.orderCount} bills</span>
                  </>
                ),
              }}
            />
            {list.data && (
              <Pagination
                page={list.data.page}
                total={list.data.total}
                pageSize={list.data.pageSize}
                noun="customers"
                onPage={(p) => setParams(q ? { q, page: String(p) } : { page: String(p) })}
              />
            )}
          </>
        )}
      </Card>
    </Page>
  )
}
