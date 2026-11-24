import { useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Banner, Button, Dialog, Field, Input, LoadingState } from '@boon/ui'
import { Receipt } from '../../components/Receipt.tsx'
import { MAX_QTY, maxPrice, priceAdjustable, priceInRange, type BillLine } from '../../lib/bill.ts'
import { formatPaise, parseRupees } from '../../lib/format.ts'
import { errorMessage } from '../../lib/forms.ts'
import type { HeldBill } from '../../lib/heldBills.ts'
import { formatIst, type Approval, type Receipt as ReceiptData } from '../../lib/pos.ts'
import { SHORTCUT_HELP } from '../../lib/shortcuts.ts'

/** The one printable receipt copy, outside the workspace so the 80 mm print styles position it at the page top. */
export function PrintCopy({ data }: { data: ReceiptData | null }) {
  if (!data) return null
  return createPortal(
    <div className="print-only">
      <Receipt data={data} />
    </div>,
    document.body,
  )
}

export function HelpDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} title="Keyboard shortcuts" onClose={onClose} size="lg">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
        {SHORTCUT_HELP.map((s) => (
          <div key={s.key} className="flex justify-between gap-2 border-b border-line py-1">
            <dt>
              <kbd className="rounded border border-line-strong bg-mist px-1.5 font-mono">{s.key}</kbd>
            </dt>
            <dd>{s.label}</dd>
          </div>
        ))}
        {[
          ['↑ ↓', 'Select a bill line'],
          ['+ −', 'Change quantity'],
          ['Del', 'Remove the line'],
          ['Esc', 'Clear search / close'],
        ].map(([k, label]) => (
          <div key={k} className="flex justify-between gap-2 border-b border-line py-1">
            <dt>
              <kbd className="rounded border border-line-strong bg-mist px-1.5 font-mono">{k}</kbd>
            </dt>
            <dd>{label}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-sm text-ink/70">
        Line keys work when the scan box is empty or nothing is focused, so they never interrupt typing or a barcode scan.
        Function keys work everywhere. Every shortcut also has a button in the bar at the bottom.
      </p>
      <div className="mt-4 flex justify-end">
        <Button onClick={onClose}>Close</Button>
      </div>
    </Dialog>
  )
}

export function HeldBillsDialog({
  open,
  held,
  onRecall,
  onDiscard,
  onClose,
}: {
  open: boolean
  held: HeldBill[]
  onRecall: (id: string) => void
  onDiscard: (id: string) => void
  onClose: () => void
}) {
  return (
    <Dialog open={open} title={`Held bills (${held.length})`} onClose={onClose} size="lg">
      {held.length === 0 ? (
        <p className="text-sm text-ink/70">No bills on hold. Press F8 to hold the current bill.</p>
      ) : (
        <ul className="divide-y divide-line">
          {held.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="min-w-0 flex-1 text-sm">
                <span className="block font-semibold">{h.customerLabel}</span>
                <span className="text-ink/60">
                  {formatIst(h.heldAt)} · {h.draft.lines.length} lines · {formatPaise(h.total)}
                </span>
              </span>
              <Button variant="primary" onClick={() => onRecall(h.id)} className="min-h-11">
                Recall
              </Button>
              <Button variant="critical" onClick={() => onDiscard(h.id)} className="min-h-11">
                Discard
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs text-ink/60">Recalling while a bill is open puts that bill on hold first.</p>
      <div className="mt-4 flex justify-end">
        <Button onClick={onClose}>Close</Button>
      </div>
    </Dialog>
  )
}

export type LineField = 'qty' | 'price' | 'discount'

const rupeesText = (paise: number) => (paise / 100).toFixed(2).replace(/\.00$/, '')

/**
 * F4 qty, F5 or F6 discount off MRP (₹ or % per unit), and an optional line note. The price per unit is read only: the
 * discount sets it, so it stays between the selling price and MRP, as the API enforces.
 */
export function LineEditDialog({
  line,
  field,
  priceLocked = false,
  onSave,
  onClose,
}: {
  line: BillLine | null
  field: LineField
  /** Boon Credits are on the bill, so the price stays at MRP (credits and discounts do not mix). */
  priceLocked?: boolean
  onSave: (line: BillLine) => void
  onClose: () => void
}) {
  return (
    <Dialog open={!!line} title={line ? `${line.productName} · ${line.label}` : 'Edit line'} onClose={onClose} dismissible={false}>
      {line && <LineEditForm key={`${line.variantId}-${field}`} line={line} field={field} priceLocked={priceLocked} onSave={onSave} onClose={onClose} />}
    </Dialog>
  )
}

function LineEditForm({
  line,
  field,
  priceLocked,
  onSave,
  onClose,
}: {
  line: BillLine
  field: LineField
  priceLocked: boolean
  onSave: (line: BillLine) => void
  onClose: () => void
}) {
  const [qty, setQty] = useState(String(line.qty))
  const [price, setPrice] = useState(rupeesText(line.price))
  const [discType, setDiscType] = useState<'FLAT' | 'PERCENT'>('FLAT')
  const [disc, setDisc] = useState('')
  const [note, setNote] = useState(line.note)

  const mrp = maxPrice(line)
  const adjustable = priceAdjustable(line) && !priceLocked
  const qtyN = Number(qty)
  const qtyOk = Number.isInteger(qtyN) && qtyN >= 1 && qtyN <= MAX_QTY
  const priceN = parseRupees(price)
  const priceOk = priceN !== null && priceInRange(line, priceN)
  const ok = qtyOk && priceOk
  const range = adjustable
    ? `MRP ${formatPaise(mrp)} · Min ${formatPaise(line.listPrice)}`
    : priceLocked && priceAdjustable(line)
      ? `Fixed at MRP ${formatPaise(mrp)}: no discounts while Boon Credits are used`
      : `Fixed at ${formatPaise(mrp)}`

  /** A discount off MRP sets the price; anything beyond the selling price shows as an out-of-range price. */
  const applyDiscount = (text: string, type: 'FLAT' | 'PERCENT') => {
    setDisc(text)
    if (text.trim() === '') return setPrice(rupeesText(mrp))
    const off =
      type === 'FLAT'
        ? parseRupees(text)
        : Number.isFinite(Number(text)) && Number(text) >= 0 && Number(text) <= 100
          ? Math.round((mrp * Number(text)) / 100)
          : null
    setPrice(off === null ? '' : rupeesText(mrp - off))
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!ok) return
    onSave({ ...line, qty: qtyN, price: priceN!, note: note.trim() })
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Quantity (F4)" error={qtyOk ? undefined : `1 to ${MAX_QTY}`}>
          <Input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="numeric" autoFocus={field === 'qty'} className="h-12 w-full text-lg" />
        </Field>
        <Field
          label="Price per unit, ₹"
          help={range}
          error={priceOk ? undefined : adjustable ? `${formatPaise(line.listPrice)} to ${formatPaise(mrp)}` : `Fixed at ${formatPaise(mrp)}`}
        >
          {/* Not typed in: the discount off MRP below sets it, so it always stays within MRP and the selling price. */}
          <Input value={price} readOnly aria-readonly="true" tabIndex={-1} className="h-12 w-full bg-mist text-lg" />
        </Field>
      </div>
      {adjustable && (
        <div className="flex items-start gap-2">
          <Field label="Discount off MRP per unit (F6)" help={`Up to ${formatPaise(mrp - line.listPrice)}`} className="flex-1">
            <Input value={disc} onChange={(e) => applyDiscount(e.target.value, discType)} inputMode="decimal" placeholder="0" autoFocus={field === 'discount' || field === 'price'} className="h-12 w-full text-lg" />
          </Field>
          <div role="group" aria-label="Discount type" className="mt-6 flex overflow-hidden rounded-lg border border-line-strong">
            {(['FLAT', 'PERCENT'] as const).map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={discType === t}
                onClick={() => {
                  setDiscType(t)
                  applyDiscount(disc, t)
                }}
                className={`h-12 w-12 font-semibold ${discType === t ? 'bg-night text-on-night' : 'bg-surface'}`}
              >
                {t === 'FLAT' ? '₹' : '%'}
              </button>
            ))}
          </div>
        </div>
      )}
      <Field label="Line note (optional)">
        <Input value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} className="h-11 w-full" />
      </Field>
      {ok && (
        <p className="text-sm text-ink/70" aria-live="polite">
          {qtyN} × {formatPaise(priceN!)} = <strong>{formatPaise(priceN! * qtyN)}</strong>
          {mrp > priceN! && <> · You save {formatPaise((mrp - priceN!) * qtyN)}</>}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={!ok}>
          Apply
        </Button>
      </div>
    </form>
  )
}

/** An owner or developer types their own login to approve a discount beyond the staff limit. The API verifies it. */
export function ApprovalDialog({
  open,
  error,
  pending,
  onApprove,
  onClose,
  message = 'This bill has a discount or price beyond the staff limit. An owner must enter their own login ID and password. It is recorded on the bill.',
  submitLabel = 'Approve and complete',
}: {
  open: boolean
  error: unknown
  pending: boolean
  onApprove: (approval: Approval) => void
  onClose: () => void
  message?: string
  submitLabel?: string
}) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!username.trim() || !password) return
    onApprove({ username: username.trim().toLowerCase(), password })
    setPassword('')
  }
  return (
    <Dialog open={open} title="Owner approval needed" onClose={onClose} dismissible={false}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-ink/70">{message}</p>
        {!!error && <Banner title="Not approved">{errorMessage(error)}</Banner>}
        <Field label="Owner login ID">
          <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" autoCapitalize="none" autoFocus className="h-11 w-full" />
        </Field>
        <Field label="Password">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" className="h-11 w-full" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={pending} loadingLabel="Checking…">
            {submitLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

export function CounterDialog({ open, current, onSave, onClose }: { open: boolean; current: string; onSave: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState(current)
  return (
    <Dialog open={open} title="Counter name" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSave(name)
        }}
        className="space-y-3"
      >
        <Field label="Name for this device" help="Shown in the status bar, e.g. Counter 1. Saved on this device only.">
          <Input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} autoFocus className="h-11 w-full" />
        </Field>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

export function ReprintDialog({
  open,
  receipt,
  loading,
  error,
  onPrint,
  onClose,
}: {
  open: boolean
  receipt: ReceiptData | undefined
  loading: boolean
  error: unknown
  onPrint: () => void
  onClose: () => void
}) {
  return (
    <Dialog open={open} title="Reprint last bill" onClose={onClose} size="lg">
      {loading && <LoadingState />}
      {!!error && <Banner>{errorMessage(error, 'Could not load the last bill.')}</Banner>}
      {!loading && !error && !receipt && <p className="text-sm text-ink/70">No bill has been completed on this device yet.</p>}
      {receipt && (
        <div className="max-h-[60vh] overflow-y-auto bg-mist py-3">
          <Receipt data={receipt} printable={false} />
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Close</Button>
        <Button variant="primary" onClick={onPrint} disabled={!receipt}>
          Print
        </Button>
      </div>
    </Dialog>
  )
}
