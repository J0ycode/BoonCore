import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { Banner, Button, Card, Dialog, Field, Input } from '@boon/ui'
import { formatDate, formatPaise } from '../../lib/format.ts'
import { billQueryKey, createReturn, purchasesQueryKey, RETURN_REASONS, returnsQueryKey, type Bill, type ReturnReason } from '../../lib/purchases.ts'
import { errorMessage } from '../inventory/shared.tsx'
import { ExtraProducts, extraItems, ReturnMeta, todayIst, type ExtraRow } from './ReturnExtras.tsx'

/** Units of a bill line that can still go back to the dealer. Only lines that went into stock can be returned. */
const returnable = (i: Bill['items'][number]) => (i.received && i.variantId !== null ? Math.max(0, i.qty - i.returnedQty) : 0)

/** The bill's purchase returns (debit notes) and the "Return items" form. */
export function BillReturns({ bill }: { bill: Bill }) {
  const [open, setOpen] = useState(false)
  // Products not on the bill can be added too, so any bill that is not discarded can take a return.
  const canReturn = bill.status !== 'DISCARDED'
  return (
    <Card
      title="Returns to supplier"
      subtitle={bill.returnedTotal > 0 ? `${formatPaise(bill.returnedTotal)} returned · comes off what is owed` : undefined}
      actions={canReturn ? <Button variant="secondary" onClick={() => setOpen(true)}>Return items</Button> : undefined}
    >
      {bill.returns.length === 0 ? (
        <p className="text-sm text-ink/70">{canReturn ? 'Nothing returned on this bill.' : 'Nothing returned. This bill was discarded.'}</p>
      ) : (
        <ul className="grid gap-2">
          {bill.returns.map((r) => (
            <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <Link to={`/purchase-bills/returns/${r.id}`} className="font-medium underline">{r.number}</Link>
              <span className="text-ink/80">
                {formatDate(r.returnDate)} · {RETURN_REASONS[r.reason]} · {r.createdBy.name}
              </span>
              <span className="font-medium">{formatPaise(r.total)}</span>
            </li>
          ))}
        </ul>
      )}
      {open && <ReturnDialog bill={bill} onClose={() => setOpen(false)} />}
    </Card>
  )
}

function ReturnDialog({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const lines = bill.items.filter((i) => returnable(i) > 0)
  const [qty, setQty] = useState<Record<number, string>>({})
  const [extras, setExtras] = useState<ExtraRow[]>([])
  const [reason, setReason] = useState<ReturnReason>('DAMAGED')
  const [note, setNote] = useState('')
  const [returnDate, setReturnDate] = useState(todayIst)

  const picked = lines.flatMap((i) => {
    const n = Number(qty[i.id] ?? '')
    return Number.isInteger(n) && n > 0 ? [{ billItemId: i.id, qty: n, over: n > returnable(i) }] : []
  })
  const extraList = extraItems(extras)
  const problem =
    picked.length === 0 && extras.length === 0
      ? 'Enter a quantity for at least one line, or add a product.'
      : picked.some((p) => p.over)
        ? 'A quantity is more than can be returned.'
        : !extraList
          ? 'Each added product needs a quantity, a unit cost, a tax % between 0 and 100, and a location.'
          : !returnDate
            ? 'Pick the return date.'
            : null

  const save = useMutation({
    mutationFn: () => createReturn({ billId: bill.id, returnDate, reason, note: note.trim() || null, items: [...picked.map(({ billItemId, qty: q }) => ({ billItemId, qty: q })), ...(extraList ?? [])] }),
    onSuccess: (ret) => {
      void queryClient.invalidateQueries({ queryKey: billQueryKey(bill.id) })
      void queryClient.invalidateQueries({ queryKey: purchasesQueryKey })
      void queryClient.invalidateQueries({ queryKey: returnsQueryKey })
      navigate(`/purchase-bills/returns/${ret.id}`)
    },
  })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!problem) save.mutate()
  }

  return (
    <Dialog open title="Return items to supplier" onClose={onClose} size="lg" dismissible={!save.isPending}>
      <form onSubmit={submit} className="grid gap-4">
        <p className="text-sm text-ink/80">Stock comes off the location each line went into. The value uses the bill's rate and tax.</p>
        {lines.length === 0 && <p className="text-sm text-ink/70">No bill lines are left to return. You can still add other products below.</p>}
        <div className="grid gap-2">
          {lines.map((i) => (
            <Field key={i.id} label={`${i.line}. ${i.variant ? `${i.variant.product.name} · ${i.variant.label}` : i.description}`} help={`Bought ${i.qty}${i.returnedQty ? `, returned ${i.returnedQty}` : ''} · up to ${returnable(i)}`}>
              <Input type="number" inputMode="numeric" min={0} max={returnable(i)} step={1} value={qty[i.id] ?? ''} onChange={(e) => setQty({ ...qty, [i.id]: e.target.value })} />
            </Field>
          ))}
        </div>
        <ExtraProducts rows={extras} onChange={setExtras} defaultLocationId={bill.locationId} />
        <ReturnMeta reason={reason} setReason={setReason} returnDate={returnDate} setReturnDate={setReturnDate} note={note} setNote={setNote} />
        {(picked.length > 0 || extras.length > 0) && problem && <Banner tone="warning">{problem}</Banner>}
        {save.isError && <Banner tone="critical">{errorMessage(save.error)}</Banner>}
        <div className="flex gap-2">
          <Button type="submit" disabled={!!problem || save.isPending}>{save.isPending ? 'Saving…' : 'Return items'}</Button>
          <Button type="button" variant="secondary" onClick={onClose} disabled={save.isPending}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  )
}
