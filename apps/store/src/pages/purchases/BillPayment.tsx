import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Badge, Banner, Button, Card, Field, FieldGroup, Input, badgesKey, type BadgeTone } from '@boon/ui'
import { formatDate, formatPaise, parseRupees } from '../../lib/format.ts'
import {
  billQueryKey,
  daysUntil,
  dueLabel,
  PAYMENT_ALERT_DAYS,
  PAYMENT_LABEL,
  purchasesQueryKey,
  saveBillPayment,
  type Bill,
  type BillListItem,
  type PaymentStatus,
} from '../../lib/purchases.ts'
import { errorMessage } from '../inventory/shared.tsx'

const CHOICES: { value: PaymentStatus; label: string }[] = [
  { value: 'PAID', label: 'Paid' },
  { value: 'PARTIAL', label: 'Partly paid' },
  { value: 'UNPAID', label: 'Not paid' },
]

type PaymentFields = Pick<BillListItem, 'paymentStatus' | 'amountPaid' | 'dueDate' | 'status'>

/** True when the bill is not fully paid and due within PAYMENT_ALERT_DAYS, or overdue. */
export const isDueSoon = (b: PaymentFields) =>
  b.status !== 'DISCARDED' && (b.paymentStatus === 'UNPAID' || b.paymentStatus === 'PARTIAL') && b.dueDate !== null && daysUntil(b.dueDate) <= PAYMENT_ALERT_DAYS

/** Paid / Partly paid / Not paid, turning amber or red as the due date comes near. */
export function PaymentBadge({ bill }: { bill: PaymentFields }) {
  if (!bill.paymentStatus) return null
  const soon = isDueSoon(bill)
  const tone: BadgeTone = bill.paymentStatus === 'PAID' ? 'success' : soon ? (daysUntil(bill.dueDate!) < 0 ? 'critical' : 'warning') : 'neutral'
  return <Badge tone={tone}>{soon ? dueLabel(bill.dueDate!) : PAYMENT_LABEL[bill.paymentStatus]}</Badge>
}

const rupees = (paise: number | null) => (paise === null ? '' : (paise / 100).toFixed(2).replace(/\.00$/, ''))

/** Whether the dealer is paid: in full, partly (amount so far and due date for the rest) or not yet (due date). Any bill status. */
export function BillPayment({ bill }: { bill: Bill }) {
  const queryClient = useQueryClient()
  const [status, setStatus] = useState<PaymentStatus | null>(bill.paymentStatus)
  // Goods sent back on purchase returns are not owed.
  const owed = bill.total === null ? null : bill.total - bill.returnedTotal
  const [paid, setPaid] = useState(rupees(bill.amountPaid))
  const [dueDate, setDueDate] = useState(bill.dueDate?.slice(0, 10) ?? '')
  const save = useMutation({
    mutationFn: () => saveBillPayment(bill.id, { status: status!, amountPaid: status === 'PARTIAL' ? parseRupees(paid) : null, dueDate: status === 'PAID' ? null : dueDate || null }),
    onSuccess: (next) => {
      queryClient.setQueryData(billQueryKey(bill.id), next)
      void queryClient.invalidateQueries({ queryKey: purchasesQueryKey })
      void queryClient.invalidateQueries({ queryKey: badgesKey })
    },
  })
  const paidPaise = parseRupees(paid)
  const problem =
    status === 'PARTIAL' && !(paidPaise && paidPaise > 0)
      ? 'Enter the amount paid.'
      : status === 'PARTIAL' && owed !== null && paidPaise !== null && paidPaise >= owed
        ? 'That covers the whole bill. Choose Paid instead.'
        : status && status !== 'PAID' && !dueDate
          ? 'Pick the due date.'
          : null
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (status && !problem) save.mutate()
  }
  const balance = status === 'PARTIAL' && owed !== null && paidPaise ? owed - paidPaise : null

  return (
    <Card title="Payment" subtitle={`You get an alert ${PAYMENT_ALERT_DAYS} days before the due date.`}>
      <form onSubmit={onSubmit} className="grid gap-4">
        {isDueSoon(bill) && <Banner tone={daysUntil(bill.dueDate!) < 0 ? 'critical' : 'warning'}>{dueLabel(bill.dueDate!)} ({formatDate(bill.dueDate!)}).</Banner>}
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Is this bill paid?</legend>
          <div className="flex flex-wrap gap-2">
            {CHOICES.map((c) => (
              <label
                key={c.value}
                className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-4 text-sm font-medium has-[:focus-visible]:ring-2 ${status === c.value ? 'border-night bg-night text-on-night' : 'border-line-strong bg-surface hover:bg-mist'}`}
              >
                <input type="radio" name="payment" value={c.value} checked={status === c.value} onChange={() => setStatus(c.value)} className="sr-only" />
                {c.label}
              </label>
            ))}
          </div>
        </fieldset>
        {status && status !== 'PAID' && (
          <FieldGroup>
            {status === 'PARTIAL' && (
              <Field label="Amount paid (₹)" help={balance !== null && balance > 0 ? `Balance ${formatPaise(balance)}` : bill.total !== null ? `Bill total ${formatPaise(bill.total)}` : undefined}>
                <Input inputMode="decimal" value={paid} onChange={(e) => setPaid(e.target.value)} />
              </Field>
            )}
            <Field label={status === 'PARTIAL' ? 'Balance due on' : 'Due date'}>
              <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </Field>
          </FieldGroup>
        )}
        {status && problem && <p className="text-sm text-ink/70">{problem}</p>}
        {save.isError && <Banner tone="critical">{errorMessage(save.error, 'The payment could not be saved. Try again.')}</Banner>}
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={!status || Boolean(problem)} loading={save.isPending} loadingLabel="Saving…">Save payment</Button>
          {save.isSuccess && !save.isPending && <span role="status" className="text-sm text-ink/70">Saved</span>}
        </div>
      </form>
    </Card>
  )
}
