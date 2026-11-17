import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { Badge, EmptyState, Page, ResponsiveTable, Tabs, type Column } from '@boon/ui'
import { formatDateTime } from '../../lib/format.ts'
import { fetchOnlineOrders, onlineOrdersKey, type FulfilStatus, type OnlineOrderRow } from '../../lib/onlineOrders.ts'

const TABS: { id: FulfilStatus; label: string }[] = [
  { id: 'PAID', label: 'To pack' },
  { id: 'PACKED', label: 'To ship' },
]

const columns: Column<OnlineOrderRow>[] = [
  { id: 'order', header: 'Order', cell: (o) => <span className="font-medium">{o.orderNo}</span> },
  { id: 'paid', header: 'Paid', cell: (o) => (o.paidAt ? formatDateTime(o.paidAt) : '—') },
  { id: 'to', header: 'Ship to', cell: (o) => `${o.shipName}, ${o.shipCity} ${o.shipPincode}` },
  { id: 'items', header: 'Items', numeric: true, cell: (o) => o.units },
  { id: 'gift', header: 'Gift wrap', cell: (o) => (o.giftWrap ? <Badge tone="attention">Gift wrap</Badge> : '') },
]

/** Store staff, owner and developer: paid website orders to pick, pack and ship (oldest paid first). */
export function OnlineOrdersPage() {
  const [params, setParams] = useSearchParams()
  const tab: FulfilStatus = params.get('tab') === 'PACKED' ? 'PACKED' : 'PAID'
  const orders = useQuery({ queryKey: [...onlineOrdersKey, tab], queryFn: () => fetchOnlineOrders(tab) })

  return (
    <Page
      title="Online orders"
      subtitle="Website orders that are paid. Pick and pack them, then add the courier and tracking number when they ship."
      tabs={<Tabs label="Order status" items={TABS} value={tab} onChange={(id) => setParams(id === 'PAID' ? {} : { tab: id })} />}
    >
      <ResponsiveTable
        label={tab === 'PAID' ? 'Orders to pack' : 'Orders to ship'}
        rows={orders.data?.items}
        rowKey={(o) => o.orderNo}
        columns={columns}
        rowHref={(o) => `/online-orders/${encodeURIComponent(o.orderNo)}`}
        card={{
          primary: (o) => o.orderNo,
          secondary: (o) => `${o.shipName}, ${o.shipCity} · ${o.units} item${o.units === 1 ? '' : 's'}`,
          trailing: (o) => (o.giftWrap ? <Badge tone="attention">Gift</Badge> : null),
        }}
        loading={orders.isPending}
        error={orders.isError}
        onRetry={() => orders.refetch()}
        stale={orders.isFetching && !orders.isPending}
        empty={
          <EmptyState heading={tab === 'PAID' ? 'Nothing to pack' : 'Nothing waiting to ship'} icon="orders">
            New paid website orders show up here.
          </EmptyState>
        }
      />
    </Page>
  )
}
