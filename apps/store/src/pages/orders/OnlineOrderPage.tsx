import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { Badge, Banner, Button, CameraScanButton, Card, CardSection, ErrorState, Field, Icon, Input, LoadingState, Page, Sheet, badgesKey, buttonClass } from '@boon/ui'
import {
  allPicked,
  applyScan,
  fetchPickOrder,
  markPacked,
  markShipped,
  onlineOrdersKey,
  packingSlipUrl,
  type PickOrder,
} from '../../lib/onlineOrders.ts'
import { errorMessage, fieldClass } from '../inventory/shared.tsx'

const STATUS_LABEL: Record<string, string> = { PAID: 'To pack', PACKED: 'Packed, to ship', SHIPPED: 'Shipped', DELIVERED: 'Delivered', CANCELLED: 'Cancelled' }

function ShipSheet({ order, onClose }: { order: PickOrder; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [courier, setCourier] = useState('')
  const [trackingNo, setTrackingNo] = useState('')
  const [trackingUrl, setTrackingUrl] = useState('')
  const ship = useMutation({
    mutationFn: () => markShipped(order.orderNo, { courier: courier.trim(), trackingNo: trackingNo.trim(), trackingUrl: trackingUrl.trim() || undefined }),
    onSuccess: (next) => {
      queryClient.setQueryData(['online-order', order.orderNo], next)
      void queryClient.invalidateQueries({ queryKey: onlineOrdersKey })
      void queryClient.invalidateQueries({ queryKey: badgesKey })
      onClose()
    },
  })
  const ready = courier.trim().length > 0 && trackingNo.trim().length > 0
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (ready) ship.mutate()
  }
  return (
    <Sheet open title={`Ship ${order.orderNo}`} onClose={onClose} dismissible={false}>
      <form onSubmit={submit} className="grid gap-3">
        <Field label="Courier"><Input value={courier} onChange={(e) => setCourier(e.target.value)} maxLength={80} required autoFocus /></Field>
        <Field label="Tracking number"><Input value={trackingNo} onChange={(e) => setTrackingNo(e.target.value)} maxLength={80} required /></Field>
        <Field label="Tracking link (optional)" help="The courier's page for this parcel. The customer sees it on their order.">
          <Input type="url" value={trackingUrl} onChange={(e) => setTrackingUrl(e.target.value)} maxLength={500} placeholder="https://" />
        </Field>
        {ship.isError && <Banner tone="critical">{errorMessage(ship.error)}</Banner>}
        <div className="flex gap-2">
          <Button type="submit" variant="primary" disabled={!ready} loading={ship.isPending} loadingLabel="Saving…">Mark shipped</Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Sheet>
  )
}

function PickList({ order }: { order: PickOrder }) {
  const queryClient = useQueryClient()
  const [picked, setPicked] = useState<Record<number, number>>({})
  const [code, setCode] = useState('')
  const [scanNote, setScanNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [shipping, setShipping] = useState(false)
  const canPick = order.status === 'PAID'
  const done = allPicked(order.items, picked)

  const pack = useMutation({
    mutationFn: () => markPacked(order.orderNo),
    onSuccess: (next) => {
      queryClient.setQueryData(['online-order', order.orderNo], next)
      void queryClient.invalidateQueries({ queryKey: onlineOrdersKey })
      void queryClient.invalidateQueries({ queryKey: badgesKey })
    },
  })

  const scan = (value: string) => {
    const result = applyScan(order.items, picked, value)
    if (!result) return
    setPicked(result.picked)
    setScanNote(
      result.item
        ? { ok: true, text: `Ticked ${result.item.productName} (${result.item.variantLabel}): ${result.picked[result.item.id]} of ${result.item.qty}` }
        : { ok: false, text: result.matched ? 'That item is already fully picked.' : `${value.trim()} is not on this order.` },
    )
  }
  const submitScan = (e: FormEvent) => {
    e.preventDefault()
    scan(code)
    setCode('')
  }
  const toggle = (id: number, qty: number) => setPicked((p) => ({ ...p, [id]: (p[id] ?? 0) >= qty ? 0 : qty }))

  return (
    <>
      {canPick && (
        <Card>
          <form onSubmit={submitScan} className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1">
              <label htmlFor="pick-scan" className="text-sm font-medium">Scan barcode or type SKU</label>
              <input
                id="pick-scan"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className={`${fieldClass} mt-1 w-full`}
                autoComplete="off"
                autoFocus
                aria-describedby="pick-scan-note"
              />
            </div>
            <Button type="submit">Tick</Button>
            <CameraScanButton onScan={scan} />
          </form>
          <p id="pick-scan-note" role="status" className={`mt-2 min-h-5 text-sm ${scanNote?.ok === false ? 'text-critical' : 'text-ink/70'}`}>
            {scanNote?.text}
          </p>
        </Card>
      )}

      <Card flush>
        <ul aria-label="Pick list" className="divide-y divide-line">
          {order.items.map((i) => {
            const count = Math.min(picked[i.id] ?? 0, i.qty)
            const full = count >= i.qty
            return (
              <li key={i.id} className="flex items-start gap-3 p-4">
                {canPick ? (
                  <input
                    type="checkbox"
                    checked={full}
                    onChange={() => toggle(i.id, i.qty)}
                    aria-label={`Picked ${i.productName} ${i.variantLabel}`}
                    className="mt-1 size-5"
                  />
                ) : (
                  <span aria-hidden className="mt-1 size-5" />
                )}
                {i.image ? <img src={i.image} alt="" className="size-14 shrink-0 rounded-lg object-cover" loading="lazy" /> : null}
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-medium">{i.productName} <span className="text-ink/60">({i.variantLabel})</span></p>
                  <p className="text-ink/70">SKU {i.sku}{i.barcode && ` · Barcode ${i.barcode}`}</p>
                  <p className="text-ink/70">
                    From: {i.locations.length > 0 ? i.locations.map((l) => `${l.name} (${l.qty})`).join(', ') : 'Main store room'}
                  </p>
                </div>
                <p className="shrink-0 text-right text-sm tabular-nums">
                  {canPick ? `${count} / ${i.qty}` : `× ${i.qty}`}
                </p>
              </li>
            )
          })}
        </ul>
      </Card>

      {order.giftWrap && (
        <Banner tone="info" title="Gift wrap this order">
          {order.giftNote ? `Gift note: ${order.giftNote}` : 'No gift note.'}
        </Banner>
      )}

      <Card>
        <CardSection title="Ship to">
          <address className="text-sm not-italic">
            <span className="block font-medium">{order.shipName}</span>
            {[order.shipLine1, order.shipLine2, order.shipLandmark, `${order.shipCity}, ${order.shipState} ${order.shipPincode}`].filter(Boolean).join(', ')}
            <span className="block">{order.shipPhone}</span>
          </address>
        </CardSection>
        {order.shipment && (
          <CardSection title="Shipment">
            <p className="text-sm">
              {order.shipment.courier}
              {order.shipment.trackingNo && ` · ${order.shipment.trackingNo}`}
            </p>
          </CardSection>
        )}
      </Card>

      {pack.isError && <Banner tone="critical">{errorMessage(pack.error)}</Banner>}
      <div className="flex flex-wrap gap-2">
        {order.status === 'PAID' && (
          <Button variant="primary" disabled={!done} loading={pack.isPending} loadingLabel="Saving…" onClick={() => pack.mutate()}>
            {done ? 'Mark packed' : 'Tick every item to pack'}
          </Button>
        )}
        {order.status === 'PACKED' && (
          <Button variant="primary" onClick={() => setShipping(true)}>Add courier and ship</Button>
        )}
        <a href={packingSlipUrl(order.orderNo)} target="_blank" rel="noopener noreferrer" className={buttonClass('secondary')}>
          <Icon name="receipt" className="size-4" />
          Print packing slip<span className="sr-only"> (opens a PDF)</span>
        </a>
      </div>
      {shipping && <ShipSheet order={order} onClose={() => setShipping(false)} />}
    </>
  )
}

export function OnlineOrderPage() {
  const { orderNo = '' } = useParams()
  const order = useQuery({ queryKey: ['online-order', orderNo], queryFn: () => fetchPickOrder(orderNo) })
  return (
    <Page
      title={`Order ${orderNo}`}
      backTo="/online-orders"
      backLabel="Online orders"
      narrow
      titleMeta={order.data && <Badge tone={order.data.status === 'PAID' ? 'attention' : order.data.status === 'PACKED' ? 'info' : 'success'}>{STATUS_LABEL[order.data.status] ?? order.data.status}</Badge>}
    >
      {order.isPending ? (
        <LoadingState label="Loading order…" />
      ) : order.isError ? (
        <ErrorState onRetry={() => order.refetch()} />
      ) : (
        // key: a fresh pick list (no ticks carried over) whenever the order's status changes.
        <PickList key={`${order.data.orderNo}-${order.data.status}`} order={order.data} />
      )}
    </Page>
  )
}
