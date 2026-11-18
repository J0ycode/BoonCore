import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Card, EmptyState, ErrorState, Page, ResponsiveTable, Toolbar, useDebounced } from '@boon/ui'
import { customersQueryKey, fetchCustomers, type WebsiteCustomer } from '../../lib/customers.ts'
import { formatDateTime, formatPaise } from '../../lib/format.ts'
import { nextParams, Pagination } from '../inventory/shared.tsx'

const lastOrder = (c: WebsiteCustomer) => (c.lastOrderAt ? formatDateTime(c.lastOrderAt) : '—')

/** Website customers (a website order or account) with their online orders only. Shop-only customers are not here. */
export function CustomersPage() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const page = Number(params.get('page')) || 1
  const list = useQuery({
    queryKey: [...customersQueryKey, q, page],
    queryFn: () => fetchCustomers({ q: q || undefined, page }),
    placeholderData: keepPreviousData,
  })
  const [text, setText] = useState(q)
  // The search box writes to the URL once typing pauses, so each keystroke does not hit the API.
  const settled = useDebounced(text.trim())
  useEffect(() => {
    if (settled !== q) setParams((p) => nextParams(p, { q: settled || undefined }), { replace: true })
  }, [settled, q, setParams])
  const customers = list.data?.customers

  return (
    <Page title="Customers" subtitle="People who order or have an account on the website. Totals count online orders only.">
      <Toolbar search={text} onSearch={setText} searchLabel="Search customers" searchPlaceholder="Name, phone or email" />
      <Card flush>
        {list.isError && !customers ? (
          <ErrorState onRetry={() => list.refetch()} />
        ) : customers?.length === 0 ? (
          <EmptyState heading={q ? 'No customers match' : 'No website customers yet'}>{q ? 'Try a different search.' : null}</EmptyState>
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
                {
                  id: 'customer',
                  header: 'Customer',
                  cell: (c) => (
                    <>
                      {c.name}
                      {c.email && <span className="block text-xs font-normal text-ink/60">{c.email}</span>}
                    </>
                  ),
                },
                { id: 'phone', header: 'Phone', cell: (c) => c.phone ?? '—' },
                { id: 'orders', header: 'Orders', numeric: true, cell: (c) => c.orderCount },
                { id: 'spent', header: 'Total spent', numeric: true, cell: (c) => formatPaise(c.totalSpent) },
                { id: 'last', header: 'Last order', cell: lastOrder },
              ]}
              card={{
                primary: (c) => c.name,
                secondary: (c) => [c.phone ?? c.email, `Last order ${lastOrder(c)}`].filter(Boolean).join(' · '),
                trailing: (c) => (
                  <>
                    <span className="font-medium">{formatPaise(c.totalSpent)}</span>
                    <span className="text-[13px] text-muted">{c.orderCount} orders</span>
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
                onPage={(p) => setParams(nextParams(params, { page: String(p) }))}
              />
            )}
          </>
        )}
      </Card>
    </Page>
  )
}
