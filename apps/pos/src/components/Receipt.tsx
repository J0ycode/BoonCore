import type { ReactNode } from 'react'
import { formatPaise } from '../lib/format.ts'
import { formatIst, methodLabel, type Receipt as ReceiptData } from '../lib/pos.ts'

function Row({ label, value, strong }: { label: ReactNode; value: ReactNode; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-2 ${strong ? 'text-base font-bold' : ''}`}>
      <dt>{label}</dt>
      <dd className="text-right tabular-nums">{value}</dd>
    </div>
  )
}

/**
 * 80 mm till receipt. No GST lines: the shop is not GST-registered. Only one printable copy may be on the page:
 * on-screen previews pass printable={false} and the till prints a separate copy (see PrintCopy in the till).
 */
export function Receipt({ data, printable = true }: { data: ReceiptData; printable?: boolean }) {
  const { shop } = data
  return (
    <article aria-label={`Receipt ${data.orderNo}`} className={`${printable ? 'print-area ' : ''}mx-auto w-[80mm] bg-white p-4 font-mono text-xs text-ink shadow-sm`}>
      <header className="text-center">
        <p className="text-sm font-bold">{data.brand}</p>
        <p className="font-semibold">{shop.name}</p>
        {shop.address && <p>{shop.address}</p>}
        {shop.phone && <p>Ph: {shop.phone}</p>}
      </header>
      <dl className="mt-2 border-t border-dashed border-ink/60 pt-2">
        <Row label="Bill" value={data.orderNo} />
        <Row label="Date" value={formatIst(data.createdAt)} />
        <Row label="Cashier" value={data.cashierName} />
        {data.approverName && <Row label="Approved by" value={data.approverName} />}
        {data.customer && <Row label="Customer" value={`${data.customer.name} ${data.customer.phone.slice(-10)}`} />}
      </dl>
      <table className="mt-2 w-full border-t border-dashed border-ink/60">
        <thead>
          <tr className="text-left">
            <th scope="col" className="pt-1 font-semibold">Item</th>
            <th scope="col" className="pt-1 text-right font-semibold">Qty</th>
            <th scope="col" className="pt-1 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((item) => (
            <tr key={item.id} className="align-top">
              <td className="py-0.5 pr-1">
                {item.productName} ({item.variantLabel})
                <br />
                {item.qty} × {formatPaise(item.price)}
                {item.mrp > item.price && <> (MRP {formatPaise(item.mrp)})</>}
              </td>
              <td className="py-0.5 text-right tabular-nums">{item.qty}</td>
              <td className="py-0.5 text-right tabular-nums">{formatPaise(item.price * item.qty)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="mt-2 space-y-0.5 border-t border-dashed border-ink/60 pt-2">
        <Row label="Subtotal" value={formatPaise(data.subtotal)} />
        {data.discount > 0 && <Row label="Discount" value={`−${formatPaise(data.discount)}`} />}
        {data.roundOff !== 0 && (
          <Row label="Round off" value={`${data.roundOff > 0 ? '+' : '−'}${formatPaise(Math.abs(data.roundOff))}`} />
        )}
        <Row label="Total" value={formatPaise(data.total)} strong />
        {data.exchangeCredit > 0 && (
          <Row label={`Exchange credit${data.exchangedFrom ? ` (${data.exchangedFrom})` : ''}`} value={`−${formatPaise(data.exchangeCredit)}`} />
        )}
        {data.payments.map((p, i) => (
          <Row key={i} label={`Paid ${methodLabel(p.method)}${p.reference ? ` (${p.reference})` : ''}`} value={formatPaise(p.amount)} />
        ))}
        {data.changeGiven > 0 && (
          <>
            <Row label="Cash given" value={formatPaise(data.cashTendered)} />
            <Row label="Change" value={formatPaise(data.changeGiven)} />
          </>
        )}
      </dl>
      {data.returns.length > 0 && (
        <dl className="mt-2 space-y-0.5 border-t border-dashed border-ink/60 pt-2">
          {data.returns.map((r) => (
            <Row
              key={r.number}
              label={`Return ${r.number} · ${r.exchangeAmount > 0 ? 'Exchange' : methodLabel(r.refundMethod)}${r.items.some((i) => i.condition === 'DAMAGED') ? ' · damaged' : ''}`}
              value={`−${formatPaise(r.refundAmount)}`}
            />
          ))}
        </dl>
      )}
      <p className="mt-3 border-t border-dashed border-ink/60 pt-2 text-center font-semibold">Thank you</p>
    </article>
  )
}
