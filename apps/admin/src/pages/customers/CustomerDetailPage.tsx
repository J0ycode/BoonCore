import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { Card, EmptyState, ErrorState, LoadingState, Page, ResponsiveTable } from '@boon/ui'
import { customersQueryKey, fetchCustomer } from '../../lib/customers.ts'
import { formatDateTime, formatPaise } from '../../lib/format.ts'
import { errorMessage } from '../inventory/shared.tsx'
import { OrderStatusBadge } from '../orders/shared.tsx'

/** One website customer with their ONLINE orders; shop bills are not shown (or sent) here. */
export function CustomerDetailPage() {
  const id = Number(useParams().id) || 0
  const detail = useQuery({ queryKey: [...customersQueryKey, 'detail', id], queryFn: () => fetchCustomer(id), enabled: id > 0 })

  if (id > 0 && detail.isPending) return <Page title="Customer" backTo="/customers"><LoadingState /></Page>
  if (!detail.data) {
    return (
      <Page title="Customer" backTo="/customers">
        <Card><ErrorState message={errorMessage(detail.error, 'Customer not found.')} onRetry={() => detail.refetch()} /></Card>
      </Page>
    )
  }
  const { customer, orders } = detail.data

  return (
    <Page title={customer.name} subtitle={`Customer since ${formatDateTime(customer.createdAt)}`} backTo="/customers" backLabel="Back to customers">
      <Card title="Summary">
        <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
          {[
            ['Phone', customer.phone ?? '—'],
            ['Email', customer.email ?? '—'],
            ['Online orders', `${customer.orderCount} · ${formatPaise(customer.totalSpent)}`],
            ['Last online order', customer.lastOrderAt ? formatDateTime(customer.lastOrderAt) : '—'],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-ink/60">{label}</dt>
              <dd className="break-words font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card title="Online orders" flush>
        {orders.length === 0 ? (
          <EmptyState heading="No online orders yet" />
        ) : (
          <ResponsiveTable
            label="Online orders"
            rows={orders}
            rowKey={(o) => o.id}
            rowHref={(o) => `/orders/${encodeURIComponent(o.orderNo)}`}
            columns={[
              { id: 'order', header: 'Order', cell: (o) => <span className="font-medium">{o.orderNo}</span> },
              { id: 'date', header: 'Date', cell: (o) => formatDateTime(o.createdAt) },
              { id: 'status', header: 'Status', cell: (o) => <OrderStatusBadge status={o.status} /> },
              { id: 'items', header: 'Items', numeric: true, cell: (o) => o.itemCount },
              { id: 'total', header: 'Total', numeric: true, cell: (o) => formatPaise(o.total) },
            ]}
            card={{
              primary: (o) => o.orderNo,
              secondary: (o) => `${formatDateTime(o.createdAt)} · ${o.itemCount} items`,
              trailing: (o) => (
                <>
                  <span className="font-medium">{formatPaise(o.total)}</span>
                  <OrderStatusBadge status={o.status} />
                </>
              ),
            }}
          />
        )}
      </Card>
    </Page>
  )
}
