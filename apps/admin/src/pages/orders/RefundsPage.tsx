import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Badge, Banner, Button, EmptyState, Field, Input, Page, Pagination, ResponsiveTable, Select, Sheet, Tabs, Textarea, badgesKey, type Column } from '@boon/ui'
import { formatDateTime, formatPaise, parseRupees } from '../../lib/format.ts'
import {
  addRefund,
  fetchRefunds,
  markRefundDone,
  refundMethodLabels,
  refundSourceLabels,
  refundsQueryKey,
  type RefundMethod,
  type RefundStatus,
  type RefundTask,
} from '../../lib/refunds.ts'
import { errorMessage } from '../inventory/shared.tsx'

const TABS: { id: RefundStatus; label: string }[] = [
  { id: 'TODO', label: 'To do' },
  { id: 'DONE', label: 'Done' },
]
const METHODS = Object.keys(refundMethodLabels) as RefundMethod[]

function useRefreshRefunds() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: refundsQueryKey })
    void queryClient.invalidateQueries({ queryKey: badgesKey })
  }
}

function DoneSheet({ task, onClose }: { task: RefundTask; onClose: () => void }) {
  const refresh = useRefreshRefunds()
  const [method, setMethod] = useState<RefundMethod>('CASHFREE')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const save = useMutation({
    mutationFn: () => markRefundDone(task.id, { method, reference: reference.trim() || undefined, note: note.trim() || undefined }),
    onSuccess: () => {
      refresh()
      onClose()
    },
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    save.mutate()
  }
  return (
    <Sheet open title={`Refund ${formatPaise(task.amount)} for ${task.orderNo}`} onClose={onClose} dismissible={false}>
      <form onSubmit={submit} className="grid gap-3">
        <Banner tone="info">
          Pay the refund first (Cashfree dashboard, UPI, bank or cash), then record it here. This does not send money.
          {task.cashfreePaymentIds.length > 0 && ` Cashfree payment: ${task.cashfreePaymentIds.join(', ')}.`}
        </Banner>
        <Field label="Refunded by">
          <Select value={method} onChange={(e) => setMethod(e.target.value as RefundMethod)}>
            {METHODS.map((m) => (
              <option key={m} value={m}>{refundMethodLabels[m]}</option>
            ))}
          </Select>
        </Field>
        <Field label="Reference (optional)" help="Cashfree refund ID, UPI or bank reference.">
          <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />
        </Field>
        <Field label="Note (optional)">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} />
        </Field>
        {save.isError && <Banner tone="critical">{errorMessage(save.error)}</Banner>}
        <div className="flex gap-2">
          <Button type="submit" variant="primary" loading={save.isPending} loadingLabel="Saving…">Mark refunded</Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Sheet>
  )
}

function AddSheet({ onClose }: { onClose: () => void }) {
  const refresh = useRefreshRefunds()
  const [orderNo, setOrderNo] = useState('')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const paise = parseRupees(amount)
  const ready = orderNo.trim() && paise && paise > 0 && reason.trim()
  const save = useMutation({
    mutationFn: () => addRefund({ orderNo: orderNo.trim().toUpperCase(), amount: paise!, reason: reason.trim() }),
    onSuccess: () => {
      refresh()
      onClose()
    },
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (ready) save.mutate()
  }
  return (
    <Sheet open title="Add a refund to do" onClose={onClose} dismissible={false}>
      <form onSubmit={submit} className="grid gap-3">
        <p className="text-sm text-ink/70">For a return or refund you accepted on a website order. Cancelling a paid order adds one automatically.</p>
        <Field label="Order number"><Input value={orderNo} onChange={(e) => setOrderNo(e.target.value)} placeholder="BB-2026-000123" maxLength={40} required /></Field>
        <Field label="Amount (₹)"><Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" required /></Field>
        <Field label="Reason"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} required /></Field>
        {save.isError && <Banner tone="critical">{errorMessage(save.error)}</Banner>}
        <div className="flex gap-2">
          <Button type="submit" variant="primary" disabled={!ready} loading={save.isPending} loadingLabel="Saving…">Add refund</Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Sheet>
  )
}

/** Owner/developer: refunds paid by hand. To do, oldest first; done, newest first. */
export function RefundsPage() {
  const [params, setParams] = useSearchParams()
  const tab: RefundStatus = params.get('tab') === 'DONE' ? 'DONE' : 'TODO'
  const page = Math.max(1, Number(params.get('page')) || 1)
  const [doing, setDoing] = useState<RefundTask | null>(null)
  const [adding, setAdding] = useState(false)
  const refunds = useQuery({ queryKey: [...refundsQueryKey, tab, page], queryFn: () => fetchRefunds(tab, page), placeholderData: keepPreviousData })

  const columns: Column<RefundTask>[] = [
    { id: 'order', header: 'Order', cell: (t) => <Link to={`/orders/${encodeURIComponent(t.orderNo)}`} className="font-medium underline">{t.orderNo}</Link> },
    { id: 'customer', header: 'Customer', cell: (t) => `${t.customerName} · ${t.customerPhone}` },
    { id: 'amount', header: 'Amount', numeric: true, cell: (t) => formatPaise(t.amount) },
    { id: 'why', header: 'Reason', cell: (t) => <><Badge tone="neutral">{refundSourceLabels[t.source]}</Badge> <span className="text-ink/70">{t.reason}</span></> },
    tab === 'TODO'
      ? { id: 'when', header: 'Added', cell: (t) => formatDateTime(t.createdAt) }
      : { id: 'when', header: 'Refunded', cell: (t) => `${t.doneAt ? formatDateTime(t.doneAt) : ''} · ${t.method ? refundMethodLabels[t.method] : ''}${t.reference ? ` · ${t.reference}` : ''}${t.doneByName ? ` · ${t.doneByName}` : ''}` },
  ]

  return (
    <Page
      title="Refunds"
      subtitle="Refunds are paid by hand in the Cashfree dashboard (or UPI, bank, cash). Record each one here when it is paid."
      primaryAction={<Button variant="primary" icon="plus" onClick={() => setAdding(true)}>Add refund</Button>}
      tabs={<Tabs label="Refund status" items={TABS} value={tab} onChange={(id) => setParams(id === 'TODO' ? {} : { tab: id })} />}
    >
      <ResponsiveTable
        label={tab === 'TODO' ? 'Refunds to do' : 'Refunds done'}
        rows={refunds.data?.items}
        rowKey={(t) => t.id}
        columns={columns}
        card={{
          primary: (t) => `${t.orderNo} · ${formatPaise(t.amount)}`,
          secondary: (t) => `${t.customerName} · ${refundSourceLabels[t.source]}`,
        }}
        rowActions={tab === 'TODO' ? (t) => <Button size="sm" onClick={() => setDoing(t)}>Mark refunded</Button> : undefined}
        loading={refunds.isPending}
        error={refunds.isError}
        onRetry={() => refunds.refetch()}
        stale={refunds.isPlaceholderData}
        empty={<EmptyState heading={tab === 'TODO' ? 'No refunds to do' : 'No refunds recorded yet'} icon="receipt" />}
      />
      {refunds.data && refunds.data.total > refunds.data.pageSize && (
        <Pagination page={page} total={refunds.data.total} pageSize={refunds.data.pageSize} noun="refunds" onPage={(p) => setParams({ ...(tab === 'DONE' ? { tab } : {}), page: String(p) })} />
      )}
      {doing && <DoneSheet task={doing} onClose={() => setDoing(null)} />}
      {adding && <AddSheet onClose={() => setAdding(false)} />}
    </Page>
  )
}
