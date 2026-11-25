import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Banner, Button, Dialog, LoadingState } from '@boon/ui'
import { useHoldUpdates } from '@boon/ui/pwa'
import { useShop } from '../../components/Layout.tsx'
import { Receipt } from '../../components/Receipt.tsx'
import { ApiError, fetchMe, meQueryKey, needsApproval } from '../../lib/api.ts'
import {
  addHit,
  billTotals,
  CREDIT_VALUE,
  DAMAGED_REFUND_LABEL,
  exchangeShortfall,
  exchangeSplit,
  MAX_QTY,
  maxCredits,
  maxPrice,
  needsOwnerApproval,
  NO_RETURN,
  discountLeft,
  returnBreakdown,
  settle,
  shortfallMessage,
  type BillDiscount,
  type BillLine,
  type ReturnPick,
} from '../../lib/bill.ts'
import { setCounterName, useCounterName } from '../../lib/device.ts'
import { formatPaise, parseRupees } from '../../lib/format.ts'
import { errorMessage } from '../../lib/forms.ts'
import { createBillStore, deviceStorage, type BillDraft, type HeldBill } from '../../lib/heldBills.ts'
import {
  createExchange,
  createReturn,
  createSale,
  fetchDay,
  fetchReceipt,
  fetchSettings,
  methodLabel,
  settingsQueryKey,
  todayIst,
  type Approval,
  type PaymentMethod,
  type ProductHit,
  type Receipt as ReceiptData,
  type ReturnInput,
  type SaleInput,
} from '../../lib/pos.ts'
import { SHORTCUT_HELP, shortcutFor, type FocusContext, type TillAction } from '../../lib/shortcuts.ts'
import { OpeningFloat } from '../day/OpeningFloat.tsx'
import { AssistedBy, readAssistedBy, saveAssistedBy, staffOptionsQuery } from './AssistedBy.tsx'
import { BillGrid } from './BillGrid.tsx'
import { CashDrawerDialog } from './CashDrawer.tsx'
import { cleanPhone, CustomerBox, phoneValid, useCustomer } from './CustomerBox.tsx'
import {
  ApprovalDialog,
  CounterDialog,
  HeldBillsDialog,
  HelpDialog,
  LineEditDialog,
  PrintCopy,
  ReprintDialog,
  type LineField,
} from './dialogs.tsx'
import { emptyPayText, PaymentPanel, toPayState } from './PaymentPanel.tsx'
import { QuickItems } from './QuickItems.tsx'
import { ReturnPanel, returnBlocked } from './ReturnPanel.tsx'
import { ScanBar } from './ScanBar.tsx'
import { TillToolbar, useOnline } from './TillToolbar.tsx'
import { SummaryPanel } from './SummaryPanel.tsx'

type DialogKind = null | 'help' | 'held' | 'line' | 'approval' | 'counter' | 'reprint' | 'confirmNew' | 'cash'
type Done = { orderNo: string; receipt: ReceiptData | null; change: number; refund: number; refundMethod: PaymentMethod | null }

const discountToText = (d: BillDiscount | undefined) => (!d ? '' : d.type === 'FLAT' ? String(d.value / 100) : String(d.value))

function parseDiscount(type: 'FLAT' | 'PERCENT', text: string): { value: BillDiscount; error: string | null } {
  const t = text.trim()
  if (t === '') return { value: null, error: null }
  if (type === 'FLAT') {
    const paise = parseRupees(t)
    return paise === null ? { value: null, error: 'Enter the discount in rupees, e.g. 50' } : { value: paise ? { type, value: paise } : null, error: null }
  }
  const n = Number(t)
  if (!Number.isInteger(n) || n < 0 || n > 100) return { value: null, error: 'Enter a whole percent from 0 to 100' }
  return { value: n ? { type, value: n } : null, error: null }
}

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

/**
 * The till: the billing workspace inside the shared POS shell (same menu as every POS page, compact density).
 * Scan/search, quick items and the bill on the left; customer, summary and inline payment on the right; function-key
 * hints at the bottom. On phones it stacks (scan, bill, then payment) with a sticky Pay button. The open bill and held bills live on this device
 * (localStorage), so a reload never loses them. Return mode turns the same screen into returns and exchanges.
 */
export function TillPage() {
  const shop = useShop()
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  const queryClient = useQueryClient()
  const online = useOnline()
  const counter = useCounterName()
  const [params, setParams] = useSearchParams()
  const scanRef = useRef<HTMLInputElement>(null)
  const billRef = useRef<HTMLDivElement>(null)
  const phoneRef = useRef<HTMLInputElement>(null)
  const discountRef = useRef<HTMLInputElement>(null)

  const [store] = useState(() => createBillStore(deviceStorage(), shop.id))
  const [initial] = useState(() => store.loadActive())
  const [lines, setLines] = useState<BillLine[]>(initial?.lines ?? [])
  const [selectedId, setSelectedId] = useState<number | null>(initial?.lines.at(-1)?.variantId ?? null)
  const [discountType, setDiscountType] = useState<'FLAT' | 'PERCENT'>(initial?.discount?.type ?? 'FLAT')
  const [discountText, setDiscountText] = useState(discountToText(initial?.discount ?? null))
  const [phone, setPhone] = useState(initial?.phone ?? '')
  const [customerName, setCustomerName] = useState(initial?.customerName ?? '')
  const [creditsWanted, setCreditsWanted] = useState(0)
  const [term, setTerm] = useState('')
  const [pay, setPay] = useState(emptyPayText)
  const [held, setHeld] = useState(() => store.loadHeld())
  const [lastOrderNo, setLastOrderNo] = useState(() => store.loadLastOrderNo())
  const [done, setDone] = useState<Done | null>(null)
  const [printData, setPrintData] = useState<ReceiptData | null>(null)
  const [dialog, setDialog] = useState<DialogKind>(null)
  const [lineField, setLineField] = useState<LineField>('qty')
  const [notice, setNotice] = useState<string | null>(null)

  const [returnMode, setReturnMode] = useState(() => !!params.get('return'))
  const [returnOrderNo, setReturnOrderNo] = useState<string | null>(() => params.get('return'))
  const [picks, setPicks] = useState<ReturnPick[]>([])
  const [reason, setReason] = useState('')
  const [unusedConfirmed, setUnusedConfirmed] = useState(false)
  // The one refund the till gives: items damaged when bought, paid back in cash.
  const [damaged, setDamaged] = useState(false)
  // Rupees of the bill's discount the cashier takes back on this return; '' means none.
  const [takeBackText, setTakeBackText] = useState('')

  const [assistedBy, setAssistedByState] = useState(readAssistedBy)
  const setAssistedBy = (id: number | null) => {
    setAssistedByState(id)
    saveAssistedBy(id)
  }
  // A remembered pick whose account has since gone inactive is dropped rather than sent (the API would refuse it).
  const staffOptions = useQuery(staffOptionsQuery)
  const assistedById = staffOptions.data?.some((s) => s.id === assistedBy) ? (assistedBy ?? undefined) : undefined
  const settingsQuery = useQuery({ queryKey: [...settingsQueryKey, shop.id], queryFn: () => fetchSettings(shop.id), staleTime: 60_000 })
  const settings = settingsQuery.data?.settings
  const today = todayIst()
  const day = useQuery({ queryKey: ['pos', 'day', shop.id, today], queryFn: () => fetchDay(shop.id, today), staleTime: 300_000 })
  const returnReceipt = useQuery({
    queryKey: ['pos', 'receipt', returnOrderNo],
    queryFn: () => fetchReceipt(returnOrderNo!),
    enabled: returnMode && !!returnOrderNo,
    retry: false,
  })
  const reprint = useQuery({
    queryKey: ['pos', 'receipt', lastOrderNo],
    queryFn: () => fetchReceipt(lastOrderNo!),
    enabled: dialog === 'reprint' && !!lastOrderNo,
  })

  // A "start return" link from the sales list arrives as ?return=POSB1-…; drop it from the URL once read.
  useEffect(() => {
    if (params.has('return')) setParams({}, { replace: true })
  }, [params, setParams])

  // Keep the open bill on the device so a reload or crash never loses it.
  useEffect(() => {
    store.saveActive({ lines, discount: parseDiscount(discountType, discountText).value, phone, customerName })
  }, [store, lines, discountType, discountText, phone, customerName])

  const user = me.data
  const discount = parseDiscount(discountType, discountText)
  const takeBack = takeBackText.trim() ? parseRupees(takeBackText) : 0
  const returned = returnMode ? (returnReceipt.data ? returnBreakdown(returnReceipt.data, picks, takeBack ?? 0) : NO_RETURN) : null
  // Boon Credits: what the cashier asked for, held within what this customer and bill allow right now. Credits and
  // discounts do not mix: using credits puts every line back at MRP and clears the bill discount, so the Rs 2000
  // minimum is checked on the bill at MRP.
  const lookedUp = useCustomer(phone).found
  const beforeCredits = billTotals(lines, discount.value, settings?.roundOff ?? true)
  const discounted = beforeCredits.itemSavings > 0 || beforeCredits.billDiscount > 0
  const creditBill = returnMode ? 0 : beforeCredits.mrpTotal
  const credits = discounted ? 0 : Math.min(creditsWanted, maxCredits(lookedUp?.credits?.balance ?? 0, creditBill))
  const useCredits = (wanted: number) => {
    if (wanted > 0) {
      setLines((ls) => ls.map((l) => ({ ...l, price: maxPrice(l) })))
      setDiscountText('')
    }
    setCreditsWanted(wanted)
  }
  const totals = billTotals(lines, discount.value, settings?.roundOff ?? true, credits * CREDIT_VALUE)
  const split = exchangeSplit(totals.total, returned?.net ?? null)
  const due = split.due
  // Returns are exchange only: money goes back only for a damaged-when-bought return.
  const refund = damaged ? split.refund : 0
  const shortfall = exchangeShortfall(totals.total, returned?.net ?? null, damaged)
  const settlement = settle(toPayState(pay), due)
  const capped = user?.role === 'STAFF' || user?.role === 'STORE_STAFF'
  const approvalNeeded = !!settings && needsOwnerApproval(totals, settings, capped)
  const selectedIndex = Math.max(0, lines.findIndex((l) => l.variantId === selectedId))
  const activePicks = picks.filter((p) => p.qty > 0)

  const focusScan = () => setTimeout(() => scanRef.current?.focus(), 0)

  const clearBill = () => {
    setLines([])
    setSelectedId(null)
    setDiscountText('')
    setDiscountType('FLAT')
    setPhone('')
    setCustomerName('')
    setCreditsWanted(0)
    setPay(emptyPayText())
    setPicks([])
    setReason('')
    setUnusedConfirmed(false)
    setDamaged(false)
    setTakeBackText('')
    setReturnOrderNo(null)
    setNotice(null)
  }

  const newBill = () => {
    clearBill()
    setDone(null)
    setReturnMode(false)
    setDialog(null)
    focusScan()
  }

  const restore = (draft: BillDraft) => {
    setLines(draft.lines)
    setSelectedId(draft.lines.at(-1)?.variantId ?? null)
    setDiscountType(draft.discount?.type ?? 'FLAT')
    setDiscountText(discountToText(draft.discount))
    setPhone(draft.phone)
    setCustomerName(draft.customerName)
    setPay(emptyPayText())
  }

  const addItem = (hit: ProductHit) => {
    if (done) setDone(null)
    setLines((ls) => addHit(ls, hit).lines)
    setSelectedId(hit.variantId)
    // In return mode the return panel sits above the bill; bring the new items into view.
    if (returnMode) requestAnimationFrame(() => billRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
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

  const currentDraft = (): BillDraft => ({ lines, discount: discount.value, phone, customerName })
  const holdEntry = (): HeldBill => ({
    id: newId(),
    heldAt: new Date().toISOString(),
    customerLabel: customerName.trim() || (phone.trim() ? cleanPhone(phone).slice(-10) : 'Walk-in'),
    total: totals.total,
    draft: currentDraft(),
  })
  const saveHeld = (list: HeldBill[]) => {
    setHeld(list)
    if (!store.saveHeld(list)) setNotice('This device could not save held bills; they last only until the page reloads.')
  }

  const hold = () => {
    if (returnMode) return setNotice('Finish or leave return mode before holding a bill.')
    if (lines.length === 0) return setNotice('Nothing to hold: the bill is empty.')
    saveHeld([...held, holdEntry()])
    clearBill()
    setDone(null)
    setDialog(null)
    focusScan()
  }

  const recall = (id: string) => {
    const bill = held.find((h) => h.id === id)
    if (!bill) return
    const rest = held.filter((h) => h.id !== id)
    saveHeld(lines.length > 0 ? [...rest, holdEntry()] : rest)
    setDone(null)
    restore(bill.draft)
    setDialog(null)
    focusScan()
  }

  const openLineEdit = (field: LineField, index = selectedIndex) => {
    const line = lines[index]
    if (!line) return setNotice('Add an item first, then select its line.')
    setSelectedId(line.variantId)
    setLineField(field)
    setDialog('line')
  }

  const saleInput = (approval?: Approval): SaleInput => ({
    locationId: shop.id,
    lines: lines.map((l) => ({ variantId: l.variantId, qty: l.qty, unitPrice: l.price })),
    discount: discount.value ?? undefined,
    customer: phoneValid(phone) ? { phone: cleanPhone(phone), name: customerName.trim() || undefined } : undefined,
    credits: phoneValid(phone) && credits > 0 ? credits : undefined,
    payments: settlement.payments,
    cashTendered: settlement.cashTendered,
    approval,
    assistedById,
  })

  const complete = useMutation({
    mutationFn: async (approval?: Approval): Promise<Done> => {
      if (returnMode && returnReceipt.data) {
        const original = returnReceipt.data.orderNo
        const ret: ReturnInput = damaged
          ? { lines: activePicks, damaged: true, reason: reason.trim(), discountTakeBack: takeBack ?? 0 }
          : { lines: activePicks, unusedConfirmed: true, reason: reason.trim() || undefined, discountTakeBack: takeBack ?? 0 }
        if (lines.length === 0) {
          const r = await createReturn(original, ret)
          return { orderNo: original, receipt: r.receipt, change: 0, refund: r.receipt.returns.at(-1)?.refundAmount ?? 0, refundMethod: 'CASH' }
        }
        const x = await createExchange(original, { ...ret, sale: saleInput(approval) })
        return { orderNo: x.orderNo, receipt: x.receipt, change: x.changeGiven, refund: x.netRefund, refundMethod: 'CASH' }
      }
      const sale = await createSale(saleInput(approval))
      // The sale is saved; a failed receipt load must not look like a failed sale (a retry would bill twice).
      const receipt = await fetchReceipt(sale.orderNo).catch(() => null)
      return { orderNo: sale.orderNo, receipt, change: sale.changeGiven, refund: 0, refundMethod: null }
    },
    onSuccess: (result) => {
      setDone(result)
      setPrintData(result.receipt)
      setLastOrderNo(result.orderNo)
      store.saveLastOrderNo(result.orderNo)
      clearBill()
      setAssistedBy(null)
      setReturnMode(false)
      setDialog(null)
      queryClient.invalidateQueries({ queryKey: ['pos'] })
      focusScan()
    },
    onError: (err) => {
      if (needsApproval(err)) setDialog('approval')
    },
  })
  // Never reload for a new version mid-sale: lines on the bill, a dialog (payment, approval…) open, the sale saving,
  // its receipt on screen or a return being taken. The update applies once the till is empty again.
  useHoldUpdates(lines.length > 0 || dialog !== null || complete.isPending || done !== null || printData !== null || returnMode)

  const blocker = (() => {
    if (done) return 'Start a new bill (F12) or scan the next item.'
    if (!online) return 'Offline: reconnect to complete the sale. The bill is kept on this device.'
    if (returnMode) {
      if (!returnReceipt.data) return 'Find the bill being returned.'
      if (activePicks.length === 0) return 'Choose the items coming back.'
      if (returnBlocked(returnReceipt.data, capped)) return 'This bill is past the 3-day return window.'
      if (takeBack === null) return 'Enter the discount to take back in rupees.'
      const left = discountLeft(returnReceipt.data)
      if (takeBack > left) return `Only ${formatPaise(left)} of the bill's discount is left to take back.`
      if (returned && takeBack > returned.value) return 'The discount taken back is more than the returned items are worth.'
      if (damaged && reason.trim().length < 5) return 'Write a short note on the damage (at least 5 characters).'
      if (!damaged && !unusedConfirmed) return 'Tick that the items are unused and undamaged.'
      if (shortfall > 0) return shortfallMessage(shortfall)
    } else if (lines.length === 0) return 'Add items to the bill.'
    if (discount.error) return discount.error
    if (totals.discountTooBig) return 'The bill discount is more than the bill.'
    if (phone.trim() && !phoneValid(phone)) return 'Fix the mobile number or clear it for a walk-in.'
    if (due > 0 && settlement.problem) return settlement.problem
    return null
  })()

  const onComplete = () => {
    if (complete.isPending) return
    if (blocker) return setNotice(blocker)
    if (approvalNeeded && lines.length > 0) {
      complete.reset()
      setDialog('approval')
      return
    }
    complete.mutate(undefined)
  }

  const printNow = () => setTimeout(() => window.print(), 100)

  const toggleReturn = () => {
    if (returnMode) {
      setReturnMode(false)
      setPicks([])
      setTakeBackText('')
      setReturnOrderNo(null)
    } else {
      setDone(null)
      setReturnMode(true)
    }
  }

  const run = (action: TillAction) => {
    switch (action) {
      case 'help':
        return setDialog('help')
      case 'search':
        scanRef.current?.focus()
        return scanRef.current?.select()
      case 'qty':
      case 'price':
      case 'discount':
        return openLineEdit(action)
      case 'customer':
        return phoneRef.current?.focus()
      case 'hold':
        return hold()
      case 'recall':
        return setDialog('held')
      case 'pay':
        return onComplete()
      case 'reprint':
        return setDialog('reprint')
      case 'newBill':
        return lines.length > 0 && !done ? setDialog('confirmNew') : newBill()
      case 'escape':
        setTerm('')
        setNotice(null)
        return focusScan()
      case 'lineUp':
      case 'lineDown': {
        if (lines.length === 0) return
        const next = Math.min(lines.length - 1, Math.max(0, selectedIndex + (action === 'lineUp' ? -1 : 1)))
        return setSelectedId(lines[next].variantId)
      }
      case 'qtyUp':
        return setQty(selectedIndex, (lines[selectedIndex]?.qty ?? 0) + 1)
      case 'qtyDown':
        return setQty(selectedIndex, (lines[selectedIndex]?.qty ?? 0) - 1)
      case 'removeLine':
        return removeLine(selectedIndex)
      case 'cash':
        return setDialog('cash')
    }
  }

  const onShortcut = useEffectEvent((e: KeyboardEvent) => {
    // An open dialog owns the keyboard; the native <dialog> already handles Escape.
    if (document.querySelector('dialog[open]')) return
    const el = document.activeElement
    const isField =
      el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable)
    const focus: FocusContext = el === scanRef.current && term === '' ? 'scanEmpty' : isField ? 'typing' : 'none'
    const action = shortcutFor(e, focus)
    if (!action) {
      // Barcode scanners type into whatever has focus: send stray characters to the scan box.
      if (focus === 'none' && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) scanRef.current?.focus()
      return
    }
    e.preventDefault()
    run(action)
  })

  useEffect(() => {
    const listener = (e: KeyboardEvent) => onShortcut(e)
    document.addEventListener('keydown', listener)
    return () => document.removeEventListener('keydown', listener)
  }, [])

  if (!user) return <LoadingState />

  const completeError = complete.error && !needsApproval(complete.error) ? complete.error : null
  const approvalError = completeError instanceof ApiError && completeError.details.approvalFailed === true ? completeError : null
  const showDayBanner = day.data && !day.data.opened && !day.data.closed

  return (
    // Fills the space under the shell's app bar on tablets and desktops; on phones the page scrolls instead.
    <div className="flex flex-col gap-2 text-ink md:h-[calc(100dvh-4.25rem)]">
      <TillToolbar
        counter={counter}
        billNo={settingsQuery.data?.nextBillNo ?? null}
        returnMode={returnMode}
        onEditCounter={() => setDialog('counter')}
        onToggleReturn={toggleReturn}
        onReprint={() => setDialog('reprint')}
        onCash={() => setDialog('cash')}
      />

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(300px,360px)] lg:grid-cols-[minmax(0,1fr)_minmax(360px,400px)] xl:grid-cols-[minmax(0,1fr)_460px]">
        <div className="flex min-h-0 flex-col gap-3 md:overflow-y-auto md:pr-1">
          {showDayBanner && (
            <section aria-label="Opening float" className="rounded-lg border border-warning/30 bg-warning-bg px-3 py-2.5">
              <OpeningFloat
                shopId={shop.id}
                day={today}
                opened={null}
                compact
                onSaved={(d) => queryClient.setQueryData(['pos', 'day', shop.id, today], d)}
              />
            </section>
          )}
          {returnMode && (
            <ReturnPanel
              billPrefix={shop.billPrefix}
              orderNo={returnOrderNo}
              onOrderNo={(no) => {
                setReturnOrderNo(no)
                setPicks([])
                setUnusedConfirmed(false)
                setDamaged(false)
                setTakeBackText('')
              }}
              limited={capped}
              unusedConfirmed={unusedConfirmed}
              onUnusedConfirmed={setUnusedConfirmed}
              damaged={damaged}
              onDamaged={setDamaged}
              receipt={returnReceipt.data}
              loading={returnReceipt.isFetching}
              error={returnReceipt.error}
              picks={picks}
              onPicks={setPicks}
              reason={reason}
              onReason={setReason}
              takeBackText={takeBackText}
              onTakeBackText={setTakeBackText}
            />
          )}
          <ScanBar shopId={shop.id} term={term} onTermChange={setTerm} onAdd={addItem} inputRef={scanRef} />
          {notice && (
            <p role="status" className="rounded-lg bg-warning-bg px-3 py-2 text-sm font-medium text-warning">
              {notice}
            </p>
          )}
          {!returnMode && lines.length < 4 && <QuickItems shopId={shop.id} onAdd={addItem} />}
          {returnMode && <p className="text-sm font-semibold">New items (exchange)</p>}
          <div ref={billRef} className={`flex flex-1 scroll-mt-2 flex-col ${returnMode ? 'min-h-72' : 'min-h-0'}`}>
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
          {!returnMode && lines.length >= 4 && (
            <details className="rounded-xl border border-line bg-surface p-2">
              <summary className="min-h-11 cursor-pointer px-2 py-2 text-sm font-semibold">Quick items</summary>
              <QuickItems shopId={shop.id} onAdd={addItem} />
            </details>
          )}
        </div>

        <aside id="payment" aria-label="Customer and payment" className="flex min-h-0 scroll-mt-16 flex-col gap-3 md:overflow-y-auto">
          {done ? (
            <section aria-labelledby="done-heading" className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-3">
              <h2 id="done-heading" className="text-lg font-semibold text-success">
                Done · {done.orderNo}
              </h2>
              <div aria-live="assertive" className="space-y-1">
                {done.change > 0 && (
                  <p className="flex items-baseline justify-between rounded-lg bg-success-bg px-3 py-2">
                    <span className="font-medium">Give change</span>
                    <span className="font-display text-5xl font-bold tabular-nums text-success">{formatPaise(done.change)}</span>
                  </p>
                )}
                {done.refund > 0 && (
                  <p className="flex items-baseline justify-between rounded-lg bg-critical-bg px-3 py-2">
                    <span className="font-medium">{DAMAGED_REFUND_LABEL} — pay back by {methodLabel(done.refundMethod)}</span>
                    <span className="font-display text-5xl font-bold tabular-nums text-critical">{formatPaise(done.refund)}</span>
                  </p>
                )}
              </div>
              {done.receipt ? (
                <div className="max-h-[55vh] overflow-y-auto rounded-lg bg-mist py-3">
                  <Receipt data={done.receipt} printable={false} />
                </div>
              ) : (
                <Banner tone="warning">The bill is saved but its receipt did not load. Reprint it from Sales.</Banner>
              )}
              <div className="grid grid-cols-2 gap-2">
                <Button onClick={() => window.print()} disabled={!done.receipt} className="min-h-14 text-base">
                  Print receipt
                </Button>
                <Button variant="primary" onClick={newBill} className="min-h-14 text-base">
                  New bill (F12)
                </Button>
              </div>
            </section>
          ) : (
            <>
              <CustomerBox
                phone={phone}
                name={customerName}
                onPhone={(p) => {
                  setPhone(p)
                  setCreditsWanted(0)
                }}
                onName={setCustomerName}
                phoneRef={phoneRef}
                bill={creditBill}
                credits={credits}
                discounted={discounted}
                onCredits={useCredits}
              />
              <AssistedBy value={assistedById ?? null} onChange={setAssistedBy} />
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
                returned={returned}
                damaged={damaged}
              />
              {approvalNeeded && <Banner tone="info">This bill needs owner approval at payment.</Banner>}
              {completeError && !approvalError && <Banner title="Not completed">{errorMessage(completeError)}</Banner>}
              <PaymentPanel
                due={due}
                refund={refund}
                pay={pay}
                onPay={setPay}
                settlement={settlement}
                blocker={blocker}
                completing={complete.isPending}
                completeLabel={returnMode ? (lines.length > 0 ? 'Complete exchange' : 'Complete return') : 'Complete sale'}
                onComplete={onComplete}
              />
            </>
          )}
        </aside>
      </div>

      {!done && (
        // Phones: the bill is long and payment sits below it, so a Pay button stays in reach above the tab bar.
        <div className="sticky bottom-[var(--shell-bottom,0px)] z-20 -mx-2 border-t border-line bg-surface/95 px-2 py-2 backdrop-blur md:hidden print:hidden">
          <Button
            variant="primary"
            size="lg"
            className="w-full justify-between"
            disabled={lines.length === 0 && !returnMode}
            onClick={() => document.getElementById('payment')?.scrollIntoView({ block: 'start' })}
          >
            <span>
              {refund > 0 ? 'Refund' : 'Pay'}
              {totals.totalQty > 0 && <span className="ml-2 text-sm font-medium opacity-80">{totals.totalQty} {totals.totalQty === 1 ? 'item' : 'items'}</span>}
            </span>
            <span className="text-xl tabular-nums">{formatPaise(refund > 0 ? refund : due)}</span>
          </Button>
        </div>
      )}

      <nav aria-label="Shortcuts" className="hidden gap-1 overflow-x-auto rounded-card border border-line bg-surface px-2 py-1 md:flex print:hidden">
        {SHORTCUT_HELP.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => run(s.action)}
            className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-sm hover:bg-mist"
          >
            <kbd className="rounded border border-line-strong bg-mist px-1.5 font-mono text-xs">{s.key}</kbd>
            {s.label}
            {s.action === 'recall' && held.length > 0 && <span className="rounded-full bg-tangerine px-1.5 text-xs font-bold text-midnight">{held.length}</span>}
          </button>
        ))}
      </nav>

      <HelpDialog open={dialog === 'help'} onClose={() => { setDialog(null); focusScan() }} />
      <HeldBillsDialog
        open={dialog === 'held'}
        held={held}
        onRecall={recall}
        onDiscard={(id) => saveHeld(held.filter((h) => h.id !== id))}
        onClose={() => { setDialog(null); focusScan() }}
      />
      <LineEditDialog
        line={dialog === 'line' ? (lines[selectedIndex] ?? null) : null}
        field={lineField}
        priceLocked={credits > 0}
        onSave={(line) => {
          setLines((ls) => ls.map((l) => (l.variantId === line.variantId ? line : l)))
          setDialog(null)
          focusScan()
        }}
        onClose={() => { setDialog(null); focusScan() }}
      />
      <ApprovalDialog
        open={dialog === 'approval'}
        error={approvalError}
        pending={complete.isPending}
        onApprove={(approval) => complete.mutate(approval)}
        onClose={() => { setDialog(null); complete.reset() }}
      />
      <CounterDialog
        key={dialog === 'counter' ? 'open' : 'closed'}
        open={dialog === 'counter'}
        current={counter}
        onSave={(name) => { setCounterName(name); setDialog(null) }}
        onClose={() => setDialog(null)}
      />
      <ReprintDialog
        open={dialog === 'reprint'}
        receipt={lastOrderNo ? reprint.data : undefined}
        loading={!!lastOrderNo && reprint.isPending}
        error={reprint.error}
        onPrint={() => {
          if (!reprint.data) return
          setPrintData(reprint.data)
          setDialog(null)
          printNow()
        }}
        onClose={() => setDialog(null)}
      />
      <Dialog open={dialog === 'confirmNew'} title="Start a new bill?" onClose={() => setDialog(null)}>
        <p className="text-sm">The open bill has {lines.length} lines. Hold it to finish later, or discard it.</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button onClick={() => setDialog(null)}>Cancel</Button>
          <Button onClick={hold} disabled={returnMode}>
            Hold bill (F8)
          </Button>
          <Button variant="critical" onClick={newBill}>
            Discard bill
          </Button>
        </div>
      </Dialog>
      <CashDrawerDialog open={dialog === 'cash'} onClose={() => { setDialog(null); focusScan() }} shop={shop} user={user} day={today} />
      <PrintCopy data={printData} />
    </div>
  )
}
