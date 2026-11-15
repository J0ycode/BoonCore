import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Badge, Banner, Button, Dialog, ErrorState, LoadingState } from '@boon/ui'
import { ApiError, needsApproval, type StaffUser } from '../../lib/api.ts'
import { CASH_CATEGORIES, CASH_TYPE_LABELS, canVoid, NOTE_MAX, validateCashForm } from '../../lib/cash.ts'
import { formatPaise } from '../../lib/format.ts'
import { errorMessage, fieldClass } from '../../lib/forms.ts'
import { addCashEntry, fetchDay, formatIstTime, voidCashEntry, type Approval, type CashEntry, type CashType, type Shop } from '../../lib/pos.ts'
import { floatSourceText } from '../day/OpeningFloat.tsx'
import { ApprovalDialog } from './dialogs.tsx'

const ACTIONS: { type: CashType; label: string }[] = [
  { type: 'EXPENSE', label: 'Add expense' },
  { type: 'PAY_IN', label: 'Add cash in' },
  { type: 'WITHDRAWAL', label: 'Withdraw cash' },
]
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', '.'] as const

function EntryForm({ type, shopId, staff, onDone, onCancel }: { type: CashType; shopId: number; staff: boolean; onDone: () => void; onCancel: () => void }) {
  const [category, setCategory] = useState<string>(CASH_CATEGORIES[type][0].value)
  const [amountText, setAmountText] = useState('')
  const [note, setNote] = useState('')
  const [tried, setTried] = useState(false)
  const [approving, setApproving] = useState(false)
  const check = validateCashForm({ type, category, amountText, note })
  const errors = tried && !check.ok ? check.errors : {}
  const save = useMutation({
    mutationFn: (approval?: Approval) => {
      if (!check.ok) throw new Error('Check the form')
      return addCashEntry({ locationId: shopId, type, category, amount: check.amount, note: check.note, approval })
    },
    onSuccess: () => {
      setApproving(false)
      onDone()
    },
    onError: (err) => {
      if (needsApproval(err)) setApproving(true)
    },
  })
  const approvalError = save.error instanceof ApiError && save.error.details.approvalFailed === true ? save.error : null
  const formError = save.error && !needsApproval(save.error) && !approvalError ? save.error : null

  const press = (k: (typeof KEYS)[number] | 'back') =>
    setAmountText((t) => (k === 'back' ? t.slice(0, -1) : k === '.' && t.includes('.') ? t : `${t}${k}`.slice(0, 10)))

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          setTried(true)
          if (!check.ok) return
          if (type === 'WITHDRAWAL' && staff) setApproving(true)
          else save.mutate(undefined)
        }}
        className="space-y-3 rounded-lg border border-line p-3 text-sm"
      >
        <fieldset>
          <legend className="mb-1 font-medium">{CASH_TYPE_LABELS[type]} category</legend>
          <div className="flex flex-wrap gap-1.5">
            {CASH_CATEGORIES[type].map((c) => (
              <label key={c.value} className="cursor-pointer">
                <input type="radio" name="cash-category" value={c.value} checked={category === c.value} onChange={() => setCategory(c.value)} className="peer sr-only" />
                <span className="inline-flex min-h-11 items-center rounded-full border border-line-strong px-3 peer-checked:border-night peer-checked:bg-night peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-night">
                  {c.label}
                </span>
              </label>
            ))}
          </div>
          {errors.category && <p className="mt-1 text-critical">{errors.category}</p>}
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
          <div className="space-y-2">
            <label className="block">
              <span className="mb-1 block font-medium">Amount (₹)</span>
              <input
                value={amountText}
                onChange={(e) => setAmountText(e.target.value)}
                inputMode="decimal"
                autoFocus
                aria-invalid={!!errors.amount}
                aria-describedby={errors.amount ? 'cash-amount-error' : undefined}
                className={`${fieldClass} h-12 w-full text-lg tabular-nums`}
              />
            </label>
            {errors.amount && (
              <p id="cash-amount-error" className="text-critical">
                {errors.amount}
              </p>
            )}
            <label className="block">
              <span className="mb-1 block font-medium">Note {category === 'OTHER' ? '(required)' : '(optional)'}</span>
              <textarea
                value={note}
                maxLength={NOTE_MAX}
                rows={2}
                onChange={(e) => setNote(e.target.value)}
                aria-invalid={!!errors.note}
                aria-describedby={errors.note ? 'cash-note-error' : undefined}
                className={`${fieldClass} w-full`}
              />
            </label>
            {errors.note && (
              <p id="cash-note-error" className="text-critical">
                {errors.note}
              </p>
            )}
          </div>
          <div role="group" aria-label="Amount keypad" className="grid grid-cols-3 gap-1 self-start">
            {KEYS.map((k) => (
              <button key={k} type="button" onClick={() => press(k)} className="size-12 rounded-lg border border-line bg-mist font-mono text-base hover:bg-line/60">
                {k}
              </button>
            ))}
            <button type="button" onClick={() => press('back')} aria-label="Delete last digit" className="col-span-3 h-11 rounded-lg border border-line bg-mist hover:bg-line/60">
              ⌫
            </button>
          </div>
        </div>
        {type === 'WITHDRAWAL' && staff && <p className="text-ink/70">An owner must approve a withdrawal with their login ID and password.</p>}
        {formError && <Banner>{errorMessage(formError)}</Banner>}
        <div className="flex justify-end gap-2">
          <Button onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant="primary" loading={save.isPending && !approving} loadingLabel="Saving…">
            Save {CASH_TYPE_LABELS[type].toLowerCase()}
          </Button>
        </div>
      </form>
      {/* Outside the form: the approval dialog has its own form, and forms cannot nest. */}
      <ApprovalDialog
          open={approving}
          error={approvalError}
          pending={save.isPending}
          message="Taking cash out of the drawer needs an owner. They enter their own login ID and password; it is recorded on the entry."
          submitLabel="Approve withdrawal"
          onApprove={(approval) => save.mutate(approval)}
          onClose={() => {
            setApproving(false)
            save.reset()
          }}
        />
    </>
  )
}

function EntryRow({ entry, user, onVoided }: { entry: CashEntry; user: StaffUser; onVoided: () => void }) {
  const [voiding, setVoiding] = useState(false)
  const [reason, setReason] = useState('')
  const doVoid = useMutation({ mutationFn: () => voidCashEntry(entry.id, reason.trim()), onSuccess: onVoided })
  const out = entry.type !== 'PAY_IN'
  return (
    <li className={`space-y-1 border-b border-line py-2 last:border-0 ${entry.voidedAt ? 'opacity-60' : ''}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="w-16 text-ink/70 tabular-nums">{formatIstTime(entry.createdAt)}</span>
        <Badge tone={entry.type === 'PAY_IN' ? 'success' : entry.type === 'WITHDRAWAL' ? 'attention' : 'neutral'}>{CASH_TYPE_LABELS[entry.type]}</Badge>
        <span className="font-medium">{entry.categoryLabel}</span>
        <span className={`ml-auto font-semibold tabular-nums ${entry.voidedAt ? 'line-through' : ''}`}>
          {out ? '−' : '+'}
          {formatPaise(entry.amount)}
        </span>
        {!voiding && canVoid(entry, user) && (
          <Button size="sm" onClick={() => setVoiding(true)}>
            Void
          </Button>
        )}
      </div>
      <p className="text-xs text-ink/70">
        By {entry.createdByName}
        {entry.approverName && `, approved by ${entry.approverName}`}
        {entry.note && ` · ${entry.note}`}
      </p>
      {entry.voidedAt && (
        <p className="text-xs font-medium text-critical">
          Voided by {entry.voidedByName} at {formatIstTime(entry.voidedAt)}: {entry.voidReason}
        </p>
      )}
      {voiding && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (reason.trim().length >= 3) doVoid.mutate()
          }}
          className="flex flex-wrap items-end gap-2"
        >
          <label className="min-w-48 flex-1 text-sm">
            <span className="mb-1 block font-medium">Reason for voiding</span>
            <input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} required autoFocus className={`${fieldClass} h-11 w-full`} />
          </label>
          <Button type="submit" variant="critical" disabled={reason.trim().length < 3} loading={doVoid.isPending} className="min-h-11">
            Void entry
          </Button>
          <Button onClick={() => setVoiding(false)} className="min-h-11">
            Keep
          </Button>
          {doVoid.isError && <Banner>{errorMessage(doVoid.error)}</Banner>}
        </form>
      )}
    </li>
  )
}

/** Cash drawer panel (Shift+F3): float, running expected cash, today's entries and the expense / cash in / withdraw forms. */
export function CashDrawerDialog({ open, onClose, shop, user, day }: { open: boolean; onClose: () => void; shop: Shop; user: StaffUser; day: string }) {
  const queryClient = useQueryClient()
  const key = ['pos', 'day', shop.id, day]
  const report = useQuery({ queryKey: key, queryFn: () => fetchDay(shop.id, day), enabled: open, staleTime: 0 })
  const [form, setForm] = useState<CashType | null>(null)
  const refresh = () => queryClient.invalidateQueries({ queryKey: key })
  const close = () => {
    setForm(null)
    onClose()
  }

  const data = report.data
  const t = data?.report
  return (
    <Dialog open={open} title="Cash drawer" size="lg" onClose={close}>
      {report.isPending && <LoadingState />}
      {report.isError && <ErrorState onRetry={() => report.refetch()} />}
      {data && t && (
        <div className="space-y-4 text-sm">
          <dl aria-live="polite" className="grid grid-cols-2 gap-x-4 gap-y-0.5 rounded-lg bg-mist p-3 sm:grid-cols-3">
            {(
              [
                [`Float${data.opened ? ` (${floatSourceText(data.opened)})` : ' (not entered)'}`, formatPaise(t.openingFloat)],
                ['Cash sales', formatPaise(t.cashSales)],
                ['Cash refunds', `−${formatPaise(t.cashRefunds)}`],
                ['Cash in', formatPaise(t.payInsTotal)],
                ['Expenses', `−${formatPaise(t.expensesTotal)}`],
                ['Withdrawals', `−${formatPaise(t.withdrawalsTotal)}`],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt className="text-ink/70">{label}</dt>
                <dd className="font-medium tabular-nums">{value}</dd>
              </div>
            ))}
            <div className="col-span-full mt-1 flex justify-between border-t border-line pt-1 text-base font-bold">
              <dt>Expected cash in drawer</dt>
              <dd className="tabular-nums">{formatPaise(t.expectedCash)}</dd>
            </div>
          </dl>
          {data.closed ? (
            <Banner tone="info">Today is closed for this shop. No more cash entries can be added or voided.</Banner>
          ) : form ? (
            <EntryForm
              key={form}
              type={form}
              shopId={shop.id}
              staff={user.role === 'STAFF'}
              onCancel={() => setForm(null)}
              onDone={() => {
                setForm(null)
                refresh()
              }}
            />
          ) : (
            <div className="flex flex-wrap gap-2">
              {ACTIONS.map((a) => (
                <Button key={a.type} variant={a.type === 'EXPENSE' ? 'primary' : 'secondary'} onClick={() => setForm(a.type)} className="min-h-11 flex-1">
                  {a.label}
                </Button>
              ))}
            </div>
          )}
          <section aria-label="Today's entries">
            <h3 className="mb-1 font-semibold">Today's entries</h3>
            {data.cashEntries.length === 0 ? (
              <p className="text-ink/70">No expenses, cash in or withdrawals yet today.</p>
            ) : (
              <ul className="max-h-72 overflow-y-auto">
                {[...data.cashEntries].reverse().map((e) => (
                  <EntryRow key={e.id} entry={e} user={user} onVoided={refresh} />
                ))}
              </ul>
            )}
          </section>
          <div className="flex justify-end">
            <Button onClick={close}>Done</Button>
          </div>
        </div>
      )}
    </Dialog>
  )
}
