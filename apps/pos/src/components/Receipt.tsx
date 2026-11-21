import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { DAMAGED_REFUND_LABEL, itemSaving, receiptTotalRows, returnRows } from '../lib/bill.ts'
import { formatPaise } from '../lib/format.ts'
import {
  formatIst,
  formatWhatsapp,
  methodLabel,
  publicSettingsQuery,
  type Receipt as ReceiptData,
} from '../lib/pos.ts'

/** The public shop website, printed in the footer. Returns terms live on the CMS page, never on the receipt. */
const SITE = 'boonbaby.in'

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
  const settings = useQuery(publicSettingsQuery)
  const whatsapp = settings.data?.whatsappNumber
  return (
    <article aria-label={`Receipt ${data.orderNo}`} className={`${printable ? 'print-area ' : ''}mx-auto w-[80mm] bg-surface p-4 font-mono text-xs text-ink shadow-sm`}>
      <header className="text-center">
        {/* Monochrome wordmark: prints crisply in black on thermal paper. The brand name stays as the alt text. */}
        <img src="/brand/logo-print.png" alt={data.brand} width={476} height={107} className="mx-auto h-auto w-[44mm]" />
        <p className="mt-1 font-semibold">{shop.name}</p>
        {shop.address && <p>{shop.address}</p>}
        {shop.phone && <p>Phone: {shop.phone}</p>}
      </header>
      <dl className="mt-2 border-t border-dashed border-ink/60 pt-2">
        <Row label="Bill" value={data.orderNo} />
        <Row label="Date" value={formatIst(data.createdAt)} />
        <Row label="Billed by" value={data.cashierName} />
        <Row label="Assisted by" value={data.assistedByName ?? '—'} />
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
          {data.items.map((item) => {
            const saving = itemSaving(item)
            return (
              <tr key={item.id} className="align-top">
                <td className="py-0.5 pr-1">
                  {item.productName} ({item.variantLabel})
                  <br />
                  {saving.unit > 0 ? (
                    <>
                      MRP {formatPaise(item.mrp)} · Price {formatPaise(item.price)}
                      <br />
                      You save {formatPaise(saving.unit)}
                      {item.qty > 1 && <> × {item.qty} = {formatPaise(saving.total)}</>}
                    </>
                  ) : (
                    <>Price {formatPaise(item.price)}</>
                  )}
                </td>
                <td className="py-0.5 text-right tabular-nums">{item.qty}</td>
                <td className="py-0.5 text-right tabular-nums">{formatPaise(item.price * item.qty)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <dl className="mt-2 space-y-0.5 border-t border-dashed border-ink/60 pt-2">
        {receiptTotalRows(data).map((r) => (
          <Row key={r.label} label={r.label} value={r.value} strong={r.strong} />
        ))}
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
      {data.creditBalance != null && (
        <dl className="mt-2 space-y-0.5 border-t border-dashed border-ink/60 pt-2">
          {!!data.creditsRedeemed && <Row label="Boon Credits used" value={String(data.creditsRedeemed)} />}
          <Row label="Boon Credits earned" value={String(data.creditsEarned ?? 0)} />
          <Row label="Boon Credits balance" value={`${data.creditBalance} (${formatPaise(data.creditBalance * 500)})`} strong />
        </dl>
      )}
      {data.returns.length > 0 && (
        <dl className="mt-2 space-y-0.5 border-t border-dashed border-ink/60 pt-2">
          {data.returns.flatMap((r) =>
            returnRows(
              r,
              `Return ${r.number} · ${r.exchangeAmount > 0 ? 'Exchange' : r.damaged ? DAMAGED_REFUND_LABEL : methodLabel(r.refundMethod)}${r.items.some((i) => i.condition === 'DAMAGED') ? ' · damaged' : ''}`,
            ).map((row) => <Row key={`${r.number}-${row.label}`} label={row.label} value={row.value} strong={row.strong} />),
          )}
        </dl>
      )}
      <footer className="mt-3 space-y-0.5 border-t border-dashed border-ink/60 pt-2 text-center">
        <p className="font-semibold">Thank you for shopping with us!</p>
        <p>Shop online at {SITE}</p>
        {whatsapp && <p>WhatsApp {formatWhatsapp(whatsapp)}</p>}
        <p>See our returns policy at {SITE}/pages/returns-refunds</p>
      </footer>
    </article>
  )
}
