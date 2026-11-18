import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Banner, Button, buttonClass, Card, ErrorState, LoadingState, Page, PageLayout, ResponsiveTable } from '@boon/ui'
import { OrderDeleteDialog } from '../../components/OrderDeleteDialog.tsx'
import { ApiError } from '../../lib/api.ts'
import { dashboardQueryKey } from '../../lib/dashboard.ts'
import { formatDateTime, formatPaise } from '../../lib/format.ts'
import {
  changeOrderStatus,
  createInvoice,
  fetchOrder,
  fetchOrderMessage,
  invoicePdfUrl,
  logOrderMessage,
  packingSlipUrl,
  orderQueryKey,
  ordersQueryKey,
  pickStatusText,
  saveOrderNote,
  statusLabels,
  templateLabels,
  type MessageTemplateKey,
  type Order,
  type OrderStatus,
  type StatusChange,
} from '../../lib/orders.ts'
import { Dialog, errorMessage, fieldClass } from '../inventory/shared.tsx'
import { OrderStatusBadge } from './shared.tsx'

const INVOICEABLE: OrderStatus[] = ['PAID', 'PACKED', 'SHIPPED', 'DELIVERED']
const templateForStatus: Partial<Record<OrderStatus, MessageTemplateKey>> = {
  PAID: 'ORDER_CONFIRMED',
  PACKED: 'PACKED',
  SHIPPED: 'SHIPPED',
  DELIVERED: 'DELIVERED',
  CANCELLED: 'CANCELLED',
}

export function OrderDetailPage() {
  const orderNo = useParams().orderNo ?? ''
  const order = useQuery({ queryKey: orderQueryKey(orderNo), queryFn: () => fetchOrder(orderNo), enabled: orderNo !== '' })

  if (order.isPending) return <LoadingState label="Loading order…" />
  if (order.isError) {
    const missing = order.error instanceof ApiError && order.error.status === 404
    return (
      <Page title="Order" backTo="/orders" backLabel="Orders">
        <Card>
          <ErrorState message={missing ? 'This order does not exist.' : undefined} onRetry={missing ? undefined : () => order.refetch()} />
        </Card>
      </Page>
    )
  }
  return <OrderView order={order.data} />
}

function useOrderUpdate(orderNo: string) {
  const queryClient = useQueryClient()
  return async (updated?: Order) => {
    if (updated) queryClient.setQueryData(orderQueryKey(orderNo), updated)
    // The orders prefix covers this order's detail too; the dashboard counts change with every status move.
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ordersQueryKey }),
      queryClient.invalidateQueries({ queryKey: dashboardQueryKey }),
    ])
  }
}

function OrderView({ order }: { order: Order }) {
  const [dialog, setDialog] = useState<'ship' | 'cancel' | 'delete' | null>(null)
  const refresh = useOrderUpdate(order.orderNo)
  const navigate = useNavigate()
  const status = useMutation({
    mutationFn: (change: StatusChange) => changeOrderStatus(order.orderNo, change),
    onSuccess: async (updated) => {
      setDialog(null)
      await refresh(updated)
    },
  })
  const next = order.nextStatuses

  return (
    <Page
      title={order.orderNo}
      titleMeta={<OrderStatusBadge status={order.status} />}
      subtitle={`Placed ${formatDateTime(order.createdAt)} · ${order.channel === 'POS' ? 'In store' : 'Online'} · Billed by ${order.cashierName ?? '—'} · Assisted by ${order.assistedByName ?? '—'}`}
      backTo="/orders"
      backLabel="Orders"
      actions={[
        ...(next.includes('CANCELLED') ? [{ label: 'Cancel order', icon: 'close' as const, critical: true, onSelect: () => setDialog('cancel') }] : []),
        { label: `Delete order`, icon: 'trash', critical: true, onSelect: () => setDialog('delete') },
      ]}
      primaryAction={
        next.includes('PACKED') ? (
          <Button variant="primary" loading={status.isPending} onClick={() => status.mutate({ status: 'PACKED' })}>Mark as packed</Button>
        ) : next.includes('SHIPPED') ? (
          <Button variant="primary" onClick={() => setDialog('ship')}>Mark as shipped</Button>
        ) : next.includes('DELIVERED') ? (
          <Button variant="primary" loading={status.isPending} onClick={() => status.mutate({ status: 'DELIVERED' })}>Mark as delivered</Button>
        ) : undefined
      }
    >
      <OrderDeleteDialog
        orderNo={dialog === 'delete' ? order.orderNo : null}
        onClose={() => setDialog(null)}
        onDeleted={() => {
          // Leave first so the invalidation does not refetch the order that no longer exists.
          navigate('/orders', { replace: true })
          void refresh()
        }}
      />
      {status.isError && !dialog && <Banner title="Could not update the order">{errorMessage(status.error)}</Banner>}
      <PageLayout
        main={
          <>
            <ItemsCard order={order} />
            <MessagesCard order={order} />
            <TimelineCard order={order} />
          </>
        }
        aside={
          <>
            <CustomerCard order={order} />
            <PaymentCard order={order} />
            <InvoiceCard order={order} />
            <PackingCard order={order} />
            <NoteCard key={order.internalNote ?? ''} order={order} />
          </>
        }
      />
      <Dialog open={dialog === 'ship'} title="Mark as shipped" onClose={() => setDialog(null)} dismissible={false}>
        <ShipForm pending={status.isPending} error={status.isError ? errorMessage(status.error) : null} onCancel={() => setDialog(null)} onSubmit={(c) => status.mutate(c)} />
      </Dialog>
      <Dialog open={dialog === 'cancel'} title="Cancel order" onClose={() => setDialog(null)} dismissible={false}>
        <CancelForm pending={status.isPending} error={status.isError ? errorMessage(status.error) : null} onCancel={() => setDialog(null)} onSubmit={(c) => status.mutate(c)} />
      </Dialog>
    </Page>
  )
}

type FormProps = { pending: boolean; error: string | null; onCancel: () => void; onSubmit: (change: StatusChange) => void }

function ShipForm({ pending, error, onCancel, onSubmit }: FormProps) {
  const ids = { courier: useId(), no: useId(), url: useId() }
  const [courier, setCourier] = useState('')
  const [trackingNo, setTrackingNo] = useState('')
  const [trackingUrl, setTrackingUrl] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!courier.trim()) return
    onSubmit({ status: 'SHIPPED', courier: courier.trim(), trackingNo: trackingNo.trim() || undefined, trackingUrl: trackingUrl.trim() || undefined })
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      {error && <Banner>{error}</Banner>}
      <div>
        <label htmlFor={ids.courier} className="block text-sm font-medium">Courier</label>
        <input id={ids.courier} required maxLength={80} value={courier} onChange={(e) => setCourier(e.target.value)} placeholder="e.g. DTDC, India Post" className={`${fieldClass} mt-1 w-full`} />
      </div>
      <div>
        <label htmlFor={ids.no} className="block text-sm font-medium">Tracking number <span className="font-normal text-ink/60">(optional)</span></label>
        <input id={ids.no} maxLength={80} value={trackingNo} onChange={(e) => setTrackingNo(e.target.value)} className={`${fieldClass} mt-1 w-full`} />
      </div>
      <div>
        <label htmlFor={ids.url} className="block text-sm font-medium">Tracking link <span className="font-normal text-ink/60">(optional)</span></label>
        <input id={ids.url} type="url" maxLength={500} value={trackingUrl} onChange={(e) => setTrackingUrl(e.target.value)} placeholder="https://" className={`${fieldClass} mt-1 w-full`} />
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <Button onClick={onCancel}>Close</Button>
        <Button type="submit" variant="primary" loading={pending} disabled={!courier.trim()}>Mark as shipped</Button>
      </div>
    </form>
  )
}

function CancelForm({ pending, error, onCancel, onSubmit }: FormProps) {
  const reasonId = useId()
  const [reason, setReason] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (reason.trim()) onSubmit({ status: 'CANCELLED', reason: reason.trim() })
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      {error && <Banner>{error}</Banner>}
      <p className="text-sm text-ink/70">Every item goes back into website stock. This cannot be undone.</p>
      <div>
        <label htmlFor={reasonId} className="block text-sm font-medium">Reason</label>
        <textarea id={reasonId} required maxLength={500} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className={`${fieldClass} mt-1 w-full`} />
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <Button onClick={onCancel}>Keep order</Button>
        <Button type="submit" variant="critical" loading={pending} disabled={!reason.trim()}>Cancel order</Button>
      </div>
    </form>
  )
}

/** Product line text; `meta` drops the name (the phone card already shows it as its title). */
function ItemText({ item: i, meta }: { item: Order['items'][number]; meta?: boolean }) {
  return (
    <>
      {!meta && <div className="font-medium">{i.productName}</div>}
      <div className="text-xs text-ink/60">{i.variantLabel} · <span className="font-mono">{i.sku}</span></div>
      {i.pickFrom && i.pickFrom.length > 0 && (
        <div className="text-xs text-ink/70">
          Pick from:{' '}
          {i.pickFrom
            .map((p) => {
              const pick = i.picks?.find((k) => k.locationId === p.locationId)
              return `${p.name} × ${p.qty}${pick ? ` (${pickStatusText(pick)})` : ''}`
            })
            .join(', ')}
        </div>
      )}
    </>
  )
}

function ItemsCard({ order }: { order: Order }) {
  return (
    <Card title="Items" flush>
      <ResponsiveTable
        label="Items in this order"
        rows={order.items}
        rowKey={(i) => i.id}
        columns={[
          { id: 'product', header: 'Product', cell: (i) => <ItemText item={i} /> },
          { id: 'price', header: 'Price', numeric: true, cell: (i) => formatPaise(i.price) },
          { id: 'qty', header: 'Qty', numeric: true, cell: (i) => i.qty },
          { id: 'total', header: 'Total', numeric: true, cell: (i) => formatPaise(i.price * i.qty) },
        ]}
        card={{
          primary: (i) => i.productName,
          secondary: (i) => <ItemText item={i} meta />,
          trailing: (i) => (
            <>
              <span className="font-medium">{formatPaise(i.price * i.qty)}</span>
              <span className="text-[13px] text-muted">{i.qty} × {formatPaise(i.price)}</span>
            </>
          ),
        }}
      />
      <dl className="ml-auto max-w-xs space-y-1 px-4 py-3 text-sm">
        <div className="flex justify-between"><dt className="text-ink/70">Subtotal</dt><dd className="tabular-nums">{formatPaise(order.subtotal)}</dd></div>
        {order.discount > 0 && (
          <div className="flex justify-between">
            <dt className="text-ink/70">Discount{order.couponCode && ` (${order.couponCode})`}</dt>
            <dd className="tabular-nums">−{formatPaise(order.discount)}</dd>
          </div>
        )}
        <div className="flex justify-between"><dt className="text-ink/70">Delivery</dt><dd className="tabular-nums">{order.deliveryFee > 0 ? formatPaise(order.deliveryFee) : 'Free'}</dd></div>
        <div className="flex justify-between border-t border-line pt-1 font-semibold"><dt>Total</dt><dd className="tabular-nums">{formatPaise(order.total)}</dd></div>
      </dl>
    </Card>
  )
}

function MessagesCard({ order }: { order: Order }) {
  const refresh = useOrderUpdate(order.orderNo)
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState<MessageTemplateKey | null>(null)
  const suggested = templateForStatus[order.status]
  const keys: MessageTemplateKey[] =
    order.channel === 'POS' ? ['POS_RECEIPT', 'CANCELLED'] : ['ORDER_CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED', 'CANCELLED']

  const send = async (key: MessageTemplateKey) => {
    setError(null)
    setSending(key)
    // Opened synchronously inside the click so the popup blocker allows it; pointed at wa.me once the text is ready.
    const tab = window.open('', '_blank')
    try {
      const { waUrl } = await fetchOrderMessage(order.orderNo, key)
      if (tab) {
        tab.opener = null
        tab.location.href = waUrl
      } else {
        window.location.assign(waUrl)
      }
      await logOrderMessage(order.orderNo, key)
      await refresh()
    } catch (err) {
      tab?.close()
      setError(errorMessage(err, 'Could not prepare the WhatsApp message. Try again.'))
    } finally {
      setSending(null)
    }
  }

  return (
    <Card title="WhatsApp messages">
      {error && <div className="mb-3"><Banner>{error}</Banner></div>}
      <div className="flex flex-wrap gap-2">
        {keys.map((key) => (
          <Button key={key} variant={key === suggested ? 'primary' : 'secondary'} loading={sending === key} loadingLabel="Opening…" disabled={sending !== null} onClick={() => send(key)}>
            Send “{templateLabels[key]}”
          </Button>
        ))}
      </div>
      <p className="mt-2 text-xs text-ink/60">Opens WhatsApp with the message filled in for {order.shipPhone}. Edit the wording in Settings.</p>
      <h3 className="mt-4 text-xs font-semibold uppercase text-ink/60">Sent</h3>
      {order.messageLogs.length === 0 ? (
        <p className="mt-1 text-sm text-ink/60">No messages sent yet.</p>
      ) : (
        <ul className="mt-1 divide-y divide-ink/5 text-sm">
          {order.messageLogs.map((log) => (
            <li key={log.id} className="flex justify-between gap-3 py-1.5">
              <span>{templateLabels[log.templateKey]}{log.userName && <span className="text-ink/60"> · {log.userName}</span>}</span>
              <time dateTime={log.sentAt} className="whitespace-nowrap text-ink/60">{formatDateTime(log.sentAt)}</time>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function TimelineCard({ order }: { order: Order }) {
  return (
    <Card title="Timeline">
      <ol className="space-y-3 border-l border-line-strong pl-4 text-sm">
        {[...order.events].reverse().map((e) => (
          <li key={e.id} className="relative">
            <span className="absolute top-1.5 -left-[21px] size-2.5 rounded-full bg-ink/40" aria-hidden="true" />
            <div className="font-medium">{statusLabels[e.status]}</div>
            <time dateTime={e.createdAt} className="text-xs text-ink/60">{formatDateTime(e.createdAt)}</time>
            {e.status === 'CANCELLED' && order.cancelledReason && <p className="mt-0.5 text-ink/70">Reason: {order.cancelledReason}</p>}
            {e.status === 'SHIPPED' && order.shipment && (
              <p className="mt-0.5 text-ink/70">
                {order.shipment.courier}
                {order.shipment.trackingNo && ` · ${order.shipment.trackingNo}`}
                {order.shipment.trackingUrl && (
                  <>
                    {' · '}
                    <a href={order.shipment.trackingUrl} target="_blank" rel="noopener noreferrer" className="text-indigo underline">Track</a>
                  </>
                )}
              </p>
            )}
          </li>
        ))}
      </ol>
    </Card>
  )
}

function CustomerCard({ order }: { order: Order }) {
  const c = order.customer
  return (
    <Card title="Customer">
      <p className="text-sm font-medium">{c.name}</p>
      <p className="text-sm"><a href={`tel:${c.phone}`} className="text-indigo hover:underline">{c.phone}</a></p>
      {c.email && <p className="text-sm text-ink/70">{c.email}</p>}
      <h3 className="mt-4 text-xs font-semibold uppercase text-ink/60">Ship to</h3>
      <address className="mt-1 text-sm not-italic leading-relaxed">
        {order.shipName}<br />
        {order.shipLine1}<br />
        {order.shipLine2 && <>{order.shipLine2}<br /></>}
        {order.shipLandmark && <>Near {order.shipLandmark}<br /></>}
        {order.shipCity}, {order.shipState} {order.shipPincode}<br />
        {order.shipPhone}
      </address>
    </Card>
  )
}

function PaymentCard({ order }: { order: Order }) {
  return (
    <Card title="Payment">
      {order.paidAt && <p className="text-sm">Paid {formatDateTime(order.paidAt)}</p>}
      {order.payments.length === 0 ? (
        <p className="text-sm text-ink/60">No payment attempts.</p>
      ) : (
        <ul className="mt-1 space-y-2 text-sm">
          {order.payments.map((p) => (
            <li key={p.id}>
              <div className="flex justify-between gap-2">
                <span>{p.provider === 'CASHFREE' ? 'Cashfree' : p.provider}</span>
                <span className="tabular-nums">{formatPaise(p.amount)}</span>
              </div>
              <div className="text-xs text-ink/60">
                {p.status === 'SUCCESS' ? 'Succeeded' : p.status === 'FAILED' ? 'Failed' : 'Pending'}
                {p.providerPaymentId && <> · Ref <span className="font-mono">{p.providerPaymentId}</span></>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function InvoiceCard({ order }: { order: Order }) {
  const refresh = useOrderUpdate(order.orderNo)
  const create = useMutation({
    mutationFn: () => createInvoice(order.orderNo),
    onSuccess: () => refresh(),
  })
  return (
    <Card title="Invoice">
      {order.invoice ? (
        <>
          <p className="text-sm">{order.invoice.number}</p>
          <p className="text-xs text-ink/60">Issued {formatDateTime(order.invoice.issuedAt)}</p>
          <a href={invoicePdfUrl(order.orderNo)} download className={buttonClass('secondary', 'mt-3')}>Download PDF</a>
        </>
      ) : INVOICEABLE.includes(order.status) ? (
        <>
          {create.isError && <div className="mb-2"><Banner>{errorMessage(create.error)}</Banner></div>}
          <Button loading={create.isPending} loadingLabel="Creating…" onClick={() => create.mutate()}>Create invoice</Button>
        </>
      ) : (
        <p className="text-sm text-ink/60">Available once the order is paid.</p>
      )}
    </Card>
  )
}

const PACKABLE: OrderStatus[] = ['PAID', 'PACKED', 'SHIPPED', 'DELIVERED']

/** Gift wrap, the packing slip and any manual refunds owed on this order. */
function PackingCard({ order }: { order: Order }) {
  if (order.channel !== 'ONLINE') return null
  const refunds = order.refundTasks ?? []
  return (
    <Card title="Packing and refunds">
      {order.giftWrap ? (
        <p className="text-sm">
          <span className="font-medium">Gift wrap</span> ({order.giftWrapFee === 0 ? 'free' : formatPaise(order.giftWrapFee)})
          {order.giftNote && <span className="block text-ink/70">Note: {order.giftNote}</span>}
        </p>
      ) : (
        <p className="text-sm text-ink/60">No gift wrap.</p>
      )}
      {PACKABLE.includes(order.status) && (
        <a href={packingSlipUrl(order.orderNo)} target="_blank" rel="noopener noreferrer" className={buttonClass('secondary', 'mt-3')}>
          Print packing slip
        </a>
      )}
      {refunds.length > 0 && (
        <ul className="mt-4 space-y-2 text-sm" aria-label="Refunds">
          {refunds.map((r) => (
            <li key={r.id}>
              <span className="font-medium">{formatPaise(r.amount)}</span> · {r.status === 'DONE' ? `refunded${r.method ? ` by ${r.method}` : ''}` : 'to refund'}
              <span className="block text-xs text-ink/60">{r.reason}</span>
            </li>
          ))}
          <li>
            <Link to="/refunds" className="text-indigo underline">Open refunds</Link>
          </li>
        </ul>
      )}
    </Card>
  )
}

function NoteCard({ order }: { order: Order }) {
  const noteId = useId()
  const queryClient = useQueryClient()
  const [note, setNote] = useState(order.internalNote ?? '')
  const save = useMutation({
    mutationFn: () => saveOrderNote(order.orderNo, note.trim()),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: orderQueryKey(order.orderNo) }),
  })
  const dirty = note.trim() !== (order.internalNote ?? '')
  return (
    <Card title="Internal note">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save.mutate()
        }}
      >
        <label htmlFor={noteId} className="sr-only">Internal note (staff only)</label>
        <textarea id={noteId} rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} className={`${fieldClass} w-full`} placeholder="Only staff can see this" />
        {save.isError && <Banner>{errorMessage(save.error)}</Banner>}
        <div className="mt-2 flex justify-end">
          <Button type="submit" loading={save.isPending} disabled={!dirty}>Save note</Button>
        </div>
      </form>
    </Card>
  )
}
