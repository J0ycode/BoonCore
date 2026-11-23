import type { ReactNode } from 'react'
import { itemSaving, receiptIst, receiptMethodLabel, receiptPaise, receiptTotalRows, returnHeading, returnRows, formatWhatsapp, type ReceiptData } from './receipt.ts'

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
 * 80 mm till receipt, shared by the POS and ops. No GST lines: the shop is not GST-registered. Only one printable
 * copy may be on the page: on-screen previews pass printable={false}. `whatsapp` is the shop's number for the footer
 * (public settings); the app loads it. The app serves /brand/logo-print.png and the .print-area print styles.
 */
export function BillReceipt({ data, printable = true, whatsapp }: { data: ReceiptData; printable?: boolean; whatsapp?: string | null }) {
  const { shop } = data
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
        <Row label="Date" value={receiptIst(data.createdAt)} />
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
                      MRP {receiptPaise(item.mrp)} · Price {receiptPaise(item.price)}
                      <br />
                      You save {receiptPaise(saving.unit)}
                      {item.qty > 1 && <> × {item.qty} = {receiptPaise(saving.total)}</>}
                    </>
                  ) : (
                    <>Price {receiptPaise(item.price)}</>
                  )}
                </td>
                <td className="py-0.5 text-right tabular-nums">{item.qty}</td>
                <td className="py-0.5 text-right tabular-nums">{receiptPaise(item.price * item.qty)}</td>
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
          <Row key={i} label={`Paid ${receiptMethodLabel(p.method)}${p.reference ? ` (${p.reference})` : ''}`} value={receiptPaise(p.amount)} />
        ))}
        {data.changeGiven > 0 && (
          <>
            <Row label="Cash given" value={receiptPaise(data.cashTendered)} />
            <Row label="Change" value={receiptPaise(data.changeGiven)} />
          </>
        )}
      </dl>
      {data.creditBalance != null && (
        <dl className="mt-2 space-y-0.5 border-t border-dashed border-ink/60 pt-2">
          {!!data.creditsRedeemed && <Row label="Boon Credits used" value={String(data.creditsRedeemed)} />}
          <Row label="Boon Credits earned" value={String(data.creditsEarned ?? 0)} />
          <Row label="Boon Credits balance" value={`${data.creditBalance} (${receiptPaise(data.creditBalance * 500)})`} strong />
        </dl>
      )}
      {data.returns.length > 0 && (
        <dl className="mt-2 space-y-0.5 border-t border-dashed border-ink/60 pt-2">
          {data.returns.flatMap((r) =>
            returnRows(r, returnHeading(r)).map((row) => <Row key={`${r.number}-${row.label}`} label={row.label} value={row.value} strong={row.strong} />),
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
