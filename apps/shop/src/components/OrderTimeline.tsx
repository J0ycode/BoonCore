import { formatDate, statusLabels, type OrderStatus, type RefundState, type Shipment, type TimelineEntry } from '../lib/orders.ts'

/** Timeline wording: what happened, not the current state ("Awaiting payment" reads as "Order placed" here). */
const stepLabels: Partial<Record<OrderStatus, string>> = { PENDING_PAYMENT: 'Order placed', PAID: 'Payment received' }

export function OrderTimeline({ timeline, shipment, refund }: { timeline: TimelineEntry[]; shipment?: Shipment | null; refund?: RefundState | null }) {
  if (timeline.length === 0) return <p className="text-sm text-muted">No status updates yet.</p>
  const steps = timeline.length + (refund ? 1 : 0)
  return (
    <ol className="relative ml-2 border-l-2 border-leaf/40">
      {timeline.map((t, i) => (
        <li key={`${t.status}-${t.at}`} className="relative pb-5 pl-5 last:pb-0">
          <span aria-hidden className={`absolute -left-[7px] top-1 size-3 rounded-full ${i === steps - 1 ? 'bg-leaf' : 'bg-leaf/40'}`} />
          <p className="text-sm font-semibold">{stepLabels[t.status] ?? statusLabels[t.status] ?? t.status}</p>
          <p className="text-xs text-muted">
            <time dateTime={t.at}>{formatDate(t.at)}</time>
          </p>
          {t.status === 'SHIPPED' && shipment && (
            <p className="mt-1 text-sm">
              {shipment.courier}
              {shipment.trackingNo && <> · Tracking no. <span className="font-medium">{shipment.trackingNo}</span></>}
              {shipment.trackingUrl && (
                <>
                  {' · '}
                  <a href={shipment.trackingUrl} target="_blank" rel="noopener noreferrer" className="link">
                    Track parcel<span className="sr-only"> (opens the courier site)</span>
                  </a>
                </>
              )}
            </p>
          )}
        </li>
      ))}
      {refund && (
        <li className="relative pl-5">
          <span aria-hidden className="absolute -left-[7px] top-1 size-3 rounded-full bg-leaf" />
          <p className="text-sm font-semibold">{refund.status === 'REFUNDED' ? 'Refunded' : 'Refund being processed'}</p>
          {refund.status === 'REFUNDED' && refund.refundedAt ? (
            <p className="text-xs text-muted">
              <time dateTime={refund.refundedAt}>{formatDate(refund.refundedAt)}</time>
            </p>
          ) : (
            <p className="text-xs text-muted">We will refund it to you soon. Banks can take a few working days to show it.</p>
          )}
        </li>
      )}
    </ol>
  )
}
