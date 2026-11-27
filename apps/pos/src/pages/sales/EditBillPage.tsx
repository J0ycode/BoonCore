import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useParams } from 'react-router'
import { Banner, Button, ButtonLink, ErrorState, LoadingState, Page, useNow } from '@boon/ui'
import { useHoldUpdates } from '@boon/ui/pwa'
import { useShop } from '../../components/Layout.tsx'
import { Receipt } from '../../components/Receipt.tsx'
import { canEditBills } from '../../lib/access.ts'
import { ApiError, fetchMe, meQueryKey, needsApproval } from '../../lib/api.ts'
import { addHit, billTotals, CREDIT_VALUE, lineFromHit, MAX_QTY, maxCredits, maxPrice, needsOwnerApproval, parseDiscount, settle, type BillLine } from '../../lib/bill.ts'
import { formatPaise } from '../../lib/format.ts'
import { errorMessage, fieldClass } from '../../lib/forms.ts'
import {
  editMinutesLeft,
  editSale,
  fetchReceipt,
  fetchSaleForEdit,
  fetchSettings,
  settingsQueryKey,
  type Approval,
  type EditSaleInput,
  type ProductHit,
  type Receipt as ReceiptData,
  type SaleForEdit,
} from '../../lib/pos.ts'
import { AssistedBy, staffOptionsQuery } from '../till/AssistedBy.tsx'
import { BillGrid } from '../till/BillGrid.tsx'
import { cleanPhone, CustomerBox, phoneValid, useCustomer } from '../till/CustomerBox.tsx'
import { ApprovalDialog, LineEditDialog, PrintCopy, type LineField } from '../till/dialogs.tsx'
import { emptyPayText, PaymentPanel, toPayState, type PayText } from '../till/PaymentPanel.tsx'
import { ScanBar } from '../till/ScanBar.tsx'
import { SummaryPanel } from '../till/SummaryPanel.tsx'

/** The bill's payments as the payment panel shows them: one method as itself, several as a split. */
function payTextFor(bill: SaleForEdit): PayText {
  const pay = emptyPayText()
  const rupees = (paise: number) => String(paise / 100)
  for (const p of bill.payments) {
    if (p.reference && (p.method === 'UPI' || p.method === 'CARD')) pay.refs[p.method] = p.reference
  }
  if (bill.payments.length === 1) {
    const only = bill.payments[0]
    return { ...pay, mode: only.method, tendered: only.method === 'CASH' && bill.cashTendered > only.amount ? rupees(bill.cashTendered) : '' }
  }
  if (bill.payments.length > 1) {
    for (const p of bill.payments) pay.split[p.method] = rupees(p.amount)
    return { ...pay, mode: 'SPLIT' }
  }
  return pay
}

/** A bill line rebuilt from the saved bill: today's prices and stock, the charged price and qty of the bill. */
const lineFor = (l: ProductHit & { qty: number; unitPrice: number }): BillLine => ({ ...lineFromHit(l), price: l.unitPrice, qty: l.qty })

/** The bill's edit loaded: wait for it, then edit it in the till's cart. */
export function EditBillPage() {
  const { orderNo = '' } = useParams()
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  const allowed = me.data ? canEditBills(me.data) : false
  const bill = useQuery({ queryKey: ['pos', 'sale-edit', orderNo], queryFn: () => fetchSaleForEdit(orderNo), enabled: allowed, retry: false, staleTime: Infinity, gcTime: 0 })
  // An edit is a bill being taken: never reload for a new version until the cashier leaves this page.
  useHoldUpdates(true)
  const back = `/receipt/${encodeURIComponent(orderNo)}`

  return (
    <Page title={`Edit bill ${orderNo}`} backTo={back} backLabel="Back to bill">
      {me.data && !allowed ? (
        <Banner title="Only owners and admins can edit bills">
          <ButtonLink to={back}>Back to bill</ButtonLink>
        </Banner>
      ) : (
        (me.isPending || (allowed && bill.isPending)) && <LoadingState />
      )}
      {me.isError && <ErrorState message={errorMessage(me.error)} onRetry={() => me.refetch()} />}
      {bill.isError && <ErrorState message={errorMessage(bill.error)} onRetry={() => bill.refetch()} />}
      {bill.data &&
        (bill.data.editMsLeft > 0 ? (
          <EditBill key={bill.data.orderNo} bill={bill.data} loadedAt={bill.dataUpdatedAt} />
        ) : (
          <Banner title="This bill can no longer be edited">
            {bill.data.blockedReason ?? 'Bills can be edited only within 60 minutes of billing.'}{' '}
            <ButtonLink to={back}>Back to bill</ButtonLink>
          </Banner>
        ))}
    </Page>
  )
}

function EditBill({ bill, loadedAt }: { bill: SaleForEdit; loadedAt: number }) {
  const shop = useShop()
  const queryClient = useQueryClient()
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  const staffOptions = useQuery(staffOptionsQuery)
  const settingsQuery = useQuery({ queryKey: [...settingsQueryKey, shop.id], queryFn: () => fetchSettings(shop.id), staleTime: 60_000 })
  const settings = settingsQuery.data?.settings
  const scanRef = useRef<HTMLInputElement>(null)
  const phoneRef = useRef<HTMLInputElement>(null)
  const discountRef = useRef<HTMLInputElement>(null)
  const now = useNow(15_000)

  // The saved bill is only the starting point of the edit; from here the cashier's changes are the state.
  const [lines, setLines] = useState<BillLine[]>(() => bill.lines.map(lineFor))
  const [selectedId, setSelectedId] = useState<number | null>(bill.lines.at(-1)?.variantId ?? null)
  const [discountType, setDiscountType] = useState<'FLAT' | 'PERCENT'>('FLAT')
  const [discountText, setDiscountText] = useState(bill.discount > 0 ? String(bill.discount / 100) : '')
  const [phone, setPhone] = useState(bill.customer?.phone.slice(-10) ?? '')
  const [customerName, setCustomerName] = useState(bill.customer?.name ?? '')
  const [creditsWanted, setCreditsWanted] = useState(bill.creditsRedeemed)
  const [term, setTerm] = useState('')
  const [pay, setPay] = useState(() => payTextFor(bill))
  const [assistedBy, setAssistedBy] = useState<number | null>(bill.assistedById)
  const [cashierId, setCashierId] = useState(bill.cashierId)
  const [dialog, setDialog] = useState<null | 'line' | 'approval'>(null)
  const [lineField, setLineField] = useState<LineField>('qty')
  const [notice, setNotice] = useState<string | null>(null)
  const [saved, setSaved] = useState<{ receipt: ReceiptData | null; change: number } | null>(null)

  const minutesLeft = editMinutesLeft(bill.editMsLeft, loadedAt, now)
  const discount = parseDiscount(discountType, discountText)
  // The credits this bill used come back on saving and what it earned goes, so the same customer may use them again.
  const sameCustomer = !!bill.customer && phoneValid(phone) && cleanPhone(phone).slice(-10) === bill.customer.phone.slice(-10)
  const extraBalance = sameCustomer ? bill.creditsRedeemed - bill.creditsEarned : 0
  const beforeCredits = billTotals(lines, discount.value, settings?.roundOff ?? true)
  const discounted = beforeCredits.itemSavings > 0 || beforeCredits.billDiscount > 0
  const lookedUp = useCustomer(phone).found
  const balance = Math.max(0, (lookedUp?.credits?.balance ?? 0) + extraBalance)
  const credits = discounted ? 0 : Math.min(creditsWanted, maxCredits(balance, beforeCredits.mrpTotal))
  const totals = billTotals(lines, discount.value, settings?.roundOff ?? true, credits * CREDIT_VALUE)
  const settlement = settle(toPayState(pay), totals.total)
  const user = me.data
  const capped = user?.role === 'STAFF' || user?.role === 'STORE_STAFF'
  const approvalNeeded = !!settings && needsOwnerApproval(totals, settings, capped)
  const selectedIndex = Math.max(0, lines.findIndex((l) => l.variantId === selectedId))
  const cashierOptions = staffOptions.data?.some((s) => s.id === bill.cashierId)
    ? staffOptions.data
    : [{ id: bill.cashierId, name: bill.cashierName, role: '', staffCode: null }, ...(staffOptions.data ?? [])]

  const focusScan = () => setTimeout(() => scanRef.current?.focus(), 0)
  const useCredits = (wanted: number) => {
    if (wanted > 0) {
      setLines((ls) => ls.map((l) => ({ ...l, price: maxPrice(l) })))
      setDiscountText('')
    }
    setCreditsWanted(wanted)
  }
  const addItem = (hit: ProductHit) => {
    setLines((ls) => addHit(ls, hit).lines)
    setSelectedId(hit.variantId)
    setTerm('')
    setNotice(null)
    focusScan()
  }
  const setQty = (index: number, qty: number) => {
    const line = lines[index]
    if (!line) return
    if (qty <= 0) setLines((ls) => ls.filter((l) => l.variantId !== line.variantId))
    else setLines((ls) => ls.map((l) => (l.variantId === line.variantId ? { ...l, qty: Math.min(MAX_QTY, qty) } : l)))
  }
  const removeLine = (index: number) => {
    const line = lines[index]
    if (!line) return
    const next = lines[index + 1] ?? lines[index - 1]
    setLines((ls) => ls.filter((l) => l.variantId !== line.variantId))
    setSelectedId(next?.variantId ?? null)
    focusScan()
  }
  const openLineEdit = (field: LineField, index: number) => {
    const line = lines[index]
    if (!line) return
    setSelectedId(line.variantId)
    setLineField(field)
    setDialog('line')
  }

  const input = (approval?: Approval): EditSaleInput => ({
    lines: lines.map((l) => ({ variantId: l.variantId, qty: l.qty, unitPrice: l.price })),
    discount: discount.value ?? undefined,
    customer: phoneValid(phone) ? { phone: cleanPhone(phone), name: customerName.trim() || undefined } : undefined,
    credits: phoneValid(phone) && credits > 0 ? credits : undefined,
    payments: settlement.payments,
    cashTendered: settlement.cashTendered,
    approval,
    assistedById: assistedBy ?? undefined,
    cashierId,
  })

  const save = useMutation({
    mutationFn: async (approval?: Approval) => {
      const result = await editSale(bill.orderNo, input(approval))
      // The edit is saved; a failed receipt load must not look like a failed edit.
      const receipt = await fetchReceipt(bill.orderNo).catch(() => null)
      return { receipt, change: result.changeGiven }
    },
    onSuccess: (result) => {
      setSaved(result)
      setDialog(null)
      void queryClient.invalidateQueries({ queryKey: ['pos'] })
    },
    onError: (err) => {
      if (needsApproval(err)) setDialog('approval')
    },
  })

  const blocker = (() => {
    if (minutesLeft === 0) return 'The 60-minute edit window has ended.'
    if (lines.length === 0) return 'A bill needs at least one item. To cancel the whole bill, ask an owner to delete it.'
    if (discount.error) return discount.error
    if (totals.discountTooBig) return 'The bill discount is more than the bill.'
    if (phone.trim() && !phoneValid(phone)) return 'Fix the mobile number or clear it for a walk-in.'
    if (totals.total > 0 && settlement.problem) return settlement.problem
    return null
  })()

  const onSave = () => {
    if (save.isPending) return
    if (blocker) return setNotice(blocker)
    if (approvalNeeded) {
      save.reset()
      setDialog('approval')
      return
    }
    save.mutate(undefined)
  }

  if (saved) {
    return (
      <section aria-labelledby="saved-heading" className="mx-auto flex max-w-md flex-col gap-3">
        <h2 id="saved-heading" className="text-lg font-semibold text-success">
          Bill {bill.orderNo} updated
        </h2>
        {saved.change > 0 && (
          <p className="flex items-baseline justify-between rounded-lg bg-success-bg px-3 py-2">
            <span className="font-medium">Change on the updated bill</span>
            <span className="font-display text-3xl font-bold tabular-nums text-success">{formatPaise(saved.change)}</span>
          </p>
        )}
        {saved.receipt ? (
          <div className="max-h-[60vh] overflow-y-auto rounded-lg bg-mist py-3">
            <Receipt data={saved.receipt} printable={false} />
          </div>
        ) : (
          <Banner tone="warning">The bill is saved but its receipt did not load. Reprint it from Sales.</Banner>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="primary" onClick={() => window.print()} disabled={!saved.receipt} autoFocus className="min-h-14 text-base">
            Print updated bill
          </Button>
          <ButtonLink to={`/receipt/${encodeURIComponent(bill.orderNo)}`} className="min-h-14 text-base">
            Done
          </ButtonLink>
        </div>
        <PrintCopy data={saved.receipt} />
      </section>
    )
  }

  const saveError = save.error && !needsApproval(save.error) ? save.error : null
  const approvalError = saveError instanceof ApiError && saveError.details.approvalFailed === true ? saveError : null

  return (
    <div className="flex flex-col gap-3 text-ink">
      <Banner tone={minutesLeft <= 5 ? 'warning' : 'info'}>
        {minutesLeft > 0 ? `${minutesLeft} min left to edit this bill. Stock, credits and the day's totals follow the saved changes.` : 'The 60-minute edit window has ended.'}
      </Banner>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(300px,360px)] lg:grid-cols-[minmax(0,1fr)_minmax(360px,400px)]">
        <div className="flex min-w-0 flex-col gap-3">
          <ScanBar shopId={shop.id} term={term} onTermChange={setTerm} onAdd={addItem} inputRef={scanRef} />
          {notice && (
            <p role="status" className="rounded-lg bg-warning-bg px-3 py-2 text-sm font-medium text-warning">
              {notice}
            </p>
          )}
          <div className="flex min-h-72 flex-col">
            <BillGrid
              lines={lines}
              selected={selectedIndex}
              onSelect={(i) => setSelectedId(lines[i]?.variantId ?? null)}
              onQty={setQty}
              onRemove={removeLine}
              onEdit={(i, field) => openLineEdit(field ?? 'qty', i)}
              pricesLocked={credits > 0}
            />
          </div>
        </div>
        <aside aria-label="Customer and payment" className="flex flex-col gap-3">
          <CustomerBox
            phone={phone}
            name={customerName}
            onPhone={(p) => {
              setPhone(p)
              setCreditsWanted(0)
            }}
            onName={setCustomerName}
            phoneRef={phoneRef}
            bill={beforeCredits.mrpTotal}
            credits={credits}
            discounted={discounted}
            onCredits={useCredits}
            extraBalance={extraBalance}
          />
          <label className="block rounded-xl border border-line bg-surface p-3 text-sm">
            <span className="font-semibold">Billed by</span>
            <select value={cashierId} onChange={(e) => setCashierId(Number(e.target.value))} className={`${fieldClass} mt-1 h-11 w-full text-base`}>
              {cashierOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.staffCode && `${s.staffCode} · `}
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <AssistedBy value={assistedBy} onChange={setAssistedBy} />
          <SummaryPanel
            totals={totals}
            settings={settings}
            discountType={discountType}
            discountText={discountText}
            discountError={discount.error ?? (totals.discountTooBig ? 'The discount is more than the bill.' : null)}
            onDiscountType={setDiscountType}
            onDiscountText={setDiscountText}
            discountRef={discountRef}
            discountLocked={credits > 0}
            returned={null}
            damaged={false}
          />
          {approvalNeeded && <Banner tone="info">This bill needs owner approval to save.</Banner>}
          {saveError && !approvalError && <Banner title="Not saved">{errorMessage(saveError)}</Banner>}
          <PaymentPanel
            due={totals.total}
            refund={0}
            pay={pay}
            onPay={setPay}
            settlement={settlement}
            blocker={blocker}
            completing={save.isPending}
            completeLabel="Save changes"
            onComplete={onSave}
          />
        </aside>
      </div>
      <LineEditDialog
        line={dialog === 'line' ? (lines[selectedIndex] ?? null) : null}
        field={lineField}
        priceLocked={credits > 0}
        onSave={(line) => {
          setLines((ls) => ls.map((l) => (l.variantId === line.variantId ? line : l)))
          setDialog(null)
          focusScan()
        }}
        onClose={() => {
          setDialog(null)
          focusScan()
        }}
      />
      <ApprovalDialog
        open={dialog === 'approval'}
        error={approvalError}
        pending={save.isPending}
        submitLabel="Approve and save"
        onApprove={(approval) => save.mutate(approval)}
        onClose={() => {
          setDialog(null)
          save.reset()
        }}
      />
    </div>
  )
}
