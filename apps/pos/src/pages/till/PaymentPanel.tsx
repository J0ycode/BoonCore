import { useState } from 'react'
import { Button } from '@boon/ui'
import type { PayMode, PayState, Settlement } from '../../lib/bill.ts'
import { formatPaise, parseRupees } from '../../lib/format.ts'
import { fieldClass } from '../../lib/forms.ts'
import { paymentMethods, type PaymentMethod } from '../../lib/pos.ts'

/** What the cashier has typed; amounts stay text so "12." can be typed. */
export type PayText = {
  mode: PayMode
  tendered: string
  split: Record<PaymentMethod, string>
  refs: { UPI: string; CARD: string }
}
export const emptyPayText = (): PayText => ({ mode: 'CASH', tendered: '', split: { CASH: '', UPI: '', CARD: '' }, refs: { UPI: '', CARD: '' } })

export function toPayState(t: PayText): PayState {
  const amount = (s: string) => (s.trim() === '' ? 0 : (parseRupees(s) ?? 0))
  return {
    mode: t.mode,
    tendered: t.tendered.trim() === '' ? null : (parseRupees(t.tendered) ?? 0),
    split: { CASH: amount(t.split.CASH), UPI: amount(t.split.UPI), CARD: amount(t.split.CARD) },
    refs: t.refs,
  }
}

type PadTarget = 'tendered' | PaymentMethod
const MODES: { value: PayMode; label: string }[] = [...paymentMethods, { value: 'SPLIT', label: 'Split' }]
const KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '00', '0', '.'] as const
const QUICK_CASH = [10_000, 20_000, 50_000, 200_000]
const rupees = (paise: number) => String(paise / 100)

/**
 * Inline payment: Cash / UPI / Card / Split, an on-screen keypad for the focused amount, quick-cash buttons and the
 * change due. In a return with nothing to pay it asks how the refund is paid instead.
 */
export function PaymentPanel({
  due,
  refund,
  pay,
  onPay,
  settlement,
  refundMethod,
  onRefundMethod,
  refundRef,
  onRefundRef,
  blocker,
  completing,
  completeLabel,
  onComplete,
}: {
  due: number
  refund: number
  pay: PayText
  onPay: (pay: PayText) => void
  settlement: Settlement
  refundMethod: PaymentMethod
  onRefundMethod: (m: PaymentMethod) => void
  refundRef: string
  onRefundRef: (ref: string) => void
  /** Why Complete is unavailable, shown next to it; null when ready. */
  blocker: string | null
  completing: boolean
  completeLabel: string
  onComplete: () => void
}) {
  const [target, setTarget] = useState<PadTarget>('tendered')
  const padTarget: PadTarget = pay.mode === 'SPLIT' ? (target === 'tendered' ? 'CASH' : target) : 'tendered'
  const usesPad = pay.mode === 'CASH' || pay.mode === 'SPLIT'

  const readTarget = (t: PadTarget) => (t === 'tendered' ? pay.tendered : pay.split[t])
  const writeTarget = (t: PadTarget, value: string) =>
    onPay(t === 'tendered' ? { ...pay, tendered: value } : { ...pay, split: { ...pay.split, [t]: value } })
  const press = (key: string) => {
    const cur = readTarget(padTarget)
    if (key === 'back') writeTarget(padTarget, cur.slice(0, -1))
    else if (key === 'clear') writeTarget(padTarget, '')
    else if (!(key === '.' && cur.includes('.')) && cur.length < 10) writeTarget(padTarget, cur + key)
  }

  const amountField = (t: PadTarget, label: string) => (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">{label}</span>
      <input
        value={readTarget(t)}
        onChange={(e) => writeTarget(t, e.target.value)}
        onFocus={() => setTarget(t)}
        inputMode="decimal"
        placeholder={t === 'tendered' ? `${formatPaise(due)} (exact)` : '0'}
        className={`${fieldClass} h-12 w-full text-lg tabular-nums ${padTarget === t ? 'ring-2 ring-indigo' : ''}`}
      />
    </label>
  )
  const refField = (m: 'UPI' | 'CARD') => (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">{m === 'UPI' ? 'UPI reference (optional)' : 'Card slip / last 4 (optional)'}</span>
      <input
        value={pay.refs[m]}
        maxLength={80}
        onChange={(e) => onPay({ ...pay, refs: { ...pay.refs, [m]: e.target.value } })}
        className={`${fieldClass} h-11 w-full`}
      />
    </label>
  )

  return (
    <section aria-labelledby="pay-heading" className="flex flex-col gap-2 rounded-xl border border-line bg-white p-3">
      <h2 id="pay-heading" className="text-sm font-semibold">
        {due > 0 ? `Payment · ${formatPaise(due)} due` : refund > 0 ? `Refund · ${formatPaise(refund)}` : 'Payment'}
      </h2>

      {due > 0 && (
        <>
          <div role="radiogroup" aria-label="Payment method" className="grid grid-cols-4 gap-1 rounded-lg bg-mist p-1">
            {MODES.map((m) => (
              <button
                key={m.value}
                type="button"
                role="radio"
                aria-checked={pay.mode === m.value}
                onClick={() => onPay({ ...pay, mode: m.value })}
                className={`min-h-11 rounded-md text-sm font-semibold ${pay.mode === m.value ? 'bg-white shadow-card' : 'text-ink/70 hover:bg-white/60'}`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {pay.mode === 'CASH' && amountField('tendered', 'Cash given')}
          {pay.mode === 'UPI' && refField('UPI')}
          {pay.mode === 'CARD' && refField('CARD')}
          {pay.mode === 'SPLIT' && (
            <div className="grid grid-cols-3 gap-2">
              {amountField('CASH', 'Cash')}
              {amountField('UPI', 'UPI')}
              {amountField('CARD', 'Card')}
            </div>
          )}
          {pay.mode === 'SPLIT' && pay.split.CASH.trim() !== '' && amountField('tendered', 'Cash given (for change)')}
          {pay.mode === 'SPLIT' && (parseRupees(pay.split.UPI) ?? 0) > 0 && refField('UPI')}
          {pay.mode === 'SPLIT' && (parseRupees(pay.split.CARD) ?? 0) > 0 && refField('CARD')}

          {usesPad && (
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <div className="grid grid-cols-3 gap-1" role="group" aria-label="Keypad">
                {KEYS.map((k) => (
                  <button key={k} type="button" onClick={() => press(k)} className="min-h-11 rounded-lg border border-line bg-mist text-lg font-semibold hover:bg-line">
                    {k}
                  </button>
                ))}
                <button type="button" onClick={() => press('back')} aria-label="Delete last digit" className="min-h-11 rounded-lg border border-line bg-mist font-semibold hover:bg-line">
                  ⌫
                </button>
                <button type="button" onClick={() => press('clear')} className="col-span-2 min-h-11 rounded-lg border border-line bg-mist text-sm font-semibold hover:bg-line">
                  Clear
                </button>
              </div>
              {pay.mode === 'CASH' && (
                <div className="flex flex-col gap-1" role="group" aria-label="Quick cash">
                  <button type="button" onClick={() => onPay({ ...pay, tendered: '' })} className="min-h-11 rounded-lg border border-line-strong px-3 text-sm font-semibold hover:border-night">
                    Exact
                  </button>
                  {QUICK_CASH.map((n) => (
                    <button key={n} type="button" onClick={() => onPay({ ...pay, tendered: rupees(n) })} className="min-h-11 rounded-lg border border-line-strong px-3 text-sm font-semibold tabular-nums hover:border-night">
                      {formatPaise(n)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div aria-live="polite" aria-atomic="true" className="rounded-lg bg-mist px-3 py-2">
            {pay.mode === 'SPLIT' && settlement.remaining !== 0 ? (
              <p className="flex items-baseline justify-between text-sm font-medium">
                <span>{settlement.remaining > 0 ? 'Still to collect' : 'Over by'}</span>
                <span className="text-2xl font-bold tabular-nums">{formatPaise(Math.abs(settlement.remaining))}</span>
              </p>
            ) : (
              <p className="flex items-baseline justify-between text-sm font-medium">
                <span>Change due</span>
                <span className="font-display text-4xl font-bold tabular-nums text-success">{formatPaise(settlement.change)}</span>
              </p>
            )}
          </div>
        </>
      )}

      {due === 0 && refund > 0 && (
        <>
          <div role="radiogroup" aria-label="Refund method" className="grid grid-cols-3 gap-1 rounded-lg bg-mist p-1">
            {paymentMethods.map((m) => (
              <button
                key={m.value}
                type="button"
                role="radio"
                aria-checked={refundMethod === m.value}
                onClick={() => onRefundMethod(m.value)}
                className={`min-h-11 rounded-md text-sm font-semibold ${refundMethod === m.value ? 'bg-white shadow-card' : 'text-ink/70 hover:bg-white/60'}`}
              >
                {m.label}
              </button>
            ))}
          </div>
          {refundMethod !== 'CASH' && (
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Refund reference (optional)</span>
              <input value={refundRef} maxLength={80} onChange={(e) => onRefundRef(e.target.value)} className={`${fieldClass} h-11 w-full`} />
            </label>
          )}
          <p aria-live="polite" className="flex items-baseline justify-between rounded-lg bg-mist px-3 py-2 text-sm font-medium">
            <span>Pay back</span>
            <span className="font-display text-4xl font-bold tabular-nums text-critical">{formatPaise(refund)}</span>
          </p>
        </>
      )}

      {blocker && (
        <p role="status" className="text-sm text-critical">
          {blocker}
        </p>
      )}
      <Button
        variant="primary"
        onClick={onComplete}
        disabled={!!blocker}
        loading={completing}
        loadingLabel="Saving…"
        className="min-h-14 w-full text-lg"
      >
        {completeLabel} (F10)
      </Button>
    </section>
  )
}
