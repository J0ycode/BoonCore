import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { CASH_TYPE_LABELS } from '../../lib/cash.ts'
import { useShop } from '../../components/Layout.tsx'
import { Banner, Button, Card, Dialog, ErrorState, LoadingState, Page, StickyActionBar } from '@boon/ui'
import { formatPaise, parseRupees } from '../../lib/format.ts'
import { floatSourceText, OpeningFloat } from './OpeningFloat.tsx'
import { errorMessage, fieldClass } from '../../lib/forms.ts'
import {
  closeDay,
  countDenominations,
  fetchDay,
  formatIst,
  formatIstTime,
  NOTE_VALUES,
  todayIst,
  type DayReport,
  type Denominations,
} from '../../lib/pos.ts'

type Totals = DayReport['report']

/** Float, cash sales, refunds, cash in, expenses and withdrawals: the lines that add up to expected cash. */
const expectedLines = (t: Totals): [string, string][] => [
  ['Opening float', formatPaise(t.openingFloat)],
  ['+ Cash sales', formatPaise(t.cashSales)],
  ['− Cash refunds', `−${formatPaise(t.cashRefunds)}`],
  ['+ Cash in', formatPaise(t.payInsTotal)],
  ['− Expenses', `−${formatPaise(t.expensesTotal)}`],
  ['− Withdrawals', `−${formatPaise(t.withdrawalsTotal)}`],
]

const signed = (paise: number) => (paise === 0 ? formatPaise(0) : `${paise > 0 ? '+' : '−'}${formatPaise(Math.abs(paise))}`)

function ZReport({ data, totals }: { data: DayReport; totals: Totals }) {
  const closed = data.closed
  const rows: [string, string][] = [
    ['Bills', String(totals.saleCount)],
    ['Gross sales', formatPaise(totals.grossSales)],
    ['Discounts', `−${formatPaise(totals.discounts)}`],
    ['Round off', signed(totals.roundOff)],
    ['Net sales', formatPaise(totals.netSales)],
    ['  Exchange credit', formatPaise(totals.exchangeCredit)],
    ['Cash', formatPaise(totals.cashSales)],
    ['Card', formatPaise(totals.cardSales)],
    ['UPI', formatPaise(totals.upiSales)],
    ['Returns', String(totals.returnCount)],
    ['Refunds (value)', `−${formatPaise(totals.refunds)}`],
    ['  Cash refunds', `−${formatPaise(totals.cashRefunds)}`],
    ['  Card refunds', `−${formatPaise(totals.cardRefunds)}`],
    ['  UPI refunds', `−${formatPaise(totals.upiRefunds)}`],
    ['Net after refunds', formatPaise(totals.netSales - totals.refunds)],
    ...expectedLines(totals),
    ['Expected cash', formatPaise(totals.expectedCash)],
  ]
  if (closed?.countedCash != null) {
    rows.push(['Counted cash', formatPaise(closed.countedCash)], ['Variance', signed(closed.variance ?? 0)])
  }
  return (
    <article aria-label="Z report" className="print-area mx-auto w-[80mm] bg-surface p-4 font-mono text-xs shadow-sm">
      <header className="text-center">
        <p className="text-sm font-bold">{data.brand}</p>
        <p className="font-semibold">{data.shop.name}</p>
        <p className="mt-1 font-bold">{closed ? 'Z REPORT (DAY CLOSED)' : 'X REPORT (NOT CLOSED)'}</p>
        <p>Day {totals.day}</p>
        {closed && (
          <p>
            Closed {formatIst(closed.closedAt)} by {closed.closedByName}
          </p>
        )}
      </header>
      <dl className="mt-2 space-y-0.5 border-t border-dashed border-ink/60 pt-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-2">
            <dt className="whitespace-pre">{label}</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {data.opened && <p className="mt-1">Float {floatSourceText(data.opened)}</p>}
      {data.cashEntries.length > 0 && (
        <section aria-label="Cash drawer entries" className="mt-2 border-t border-dashed border-ink/60 pt-2">
          <p className="font-bold">CASH IN / OUT</p>
          <ul className="space-y-0.5">
            {data.cashEntries.map((e) => (
              <li key={e.id} className={e.voidedAt ? 'line-through opacity-60' : undefined}>
                <div className="flex justify-between gap-2">
                  <span>
                    {formatIstTime(e.createdAt)} {CASH_TYPE_LABELS[e.type]} · {e.categoryLabel}
                  </span>
                  <span className="tabular-nums">{e.type === 'PAY_IN' ? '+' : '−'}{formatPaise(e.amount)}</span>
                </div>
                <div className="text-[10px]">
                  {e.createdByName}
                  {e.approverName && `, approved by ${e.approverName}`}
                  {e.note && ` · ${e.note}`}
                  {e.voidedAt && ` · VOID: ${e.voidReason ?? ''}`}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {closed?.denominations && (
        <dl className="mt-2 space-y-0.5 border-t border-dashed border-ink/60 pt-2">
          {NOTE_VALUES.filter((n) => closed.denominations![n] > 0).map((n) => (
            <div key={n} className="flex justify-between gap-2">
              <dt>
                ₹{n} × {closed.denominations![n]}
              </dt>
              <dd className="tabular-nums">{formatPaise(Number(n) * 100 * closed.denominations![n])}</dd>
            </div>
          ))}
          {closed.denominations.coins > 0 && (
            <div className="flex justify-between gap-2">
              <dt>Coins</dt>
              <dd className="tabular-nums">{formatPaise(closed.denominations.coins)}</dd>
            </div>
          )}
        </dl>
      )}
      {closed?.note && <p className="mt-2 border-t border-dashed border-ink/60 pt-2">Note: {closed.note}</p>}
    </article>
  )
}

type CountText = Record<(typeof NOTE_VALUES)[number] | 'coins', string>
const emptyCount = (): CountText => ({ '500': '', '200': '', '100': '', '50': '', '20': '', '10': '', coins: '' })

/** Note counts as whole numbers and coins in rupees; null while anything typed is not valid. */
function toDenominations(c: CountText): Denominations | null {
  const notes = NOTE_VALUES.map((n) => (c[n].trim() === '' ? 0 : Number(c[n])))
  if (notes.some((n) => !Number.isInteger(n) || n < 0 || n > 100_000)) return null
  const coins = c.coins.trim() === '' ? 0 : parseRupees(c.coins)
  if (coins === null) return null
  return { ...(Object.fromEntries(NOTE_VALUES.map((n, i) => [n, notes[i]])) as Record<(typeof NOTE_VALUES)[number], number>), coins }
}

export function DayClosePage() {
  const shop = useShop()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const day = params.get('day') || todayIst()
  const [note, setNote] = useState('')
  const [count, setCount] = useState(emptyCount)
  const [confirming, setConfirming] = useState(false)
  const key = ['pos', 'day', shop.id, day]
  const report = useQuery({ queryKey: key, queryFn: () => fetchDay(shop.id, day) })
  const denominations = toDenominations(count)
  const close = useMutation({
    mutationFn: () => closeDay(shop.id, day, note.trim() || undefined, denominations ?? undefined),
    onSuccess: (data) => {
      queryClient.setQueryData(key, data)
      setConfirming(false)
    },
  })

  const data = report.data
  const counted = denominations ? countDenominations(denominations) : null
  const variance = data && counted !== null ? counted - data.report.expectedCash : null
  return (
    <Page
      title="Day close"
      subtitle={`${shop.name} · ${day === todayIst() ? 'Today' : day}`}
      actions={data ? [{ label: 'Print report', icon: 'download', onSelect: () => window.print() }] : []}
      secondaryActions={
        <label className="text-sm">
          <span className="sr-only">Day</span>
          <input
            type="date"
            value={day}
            max={todayIst()}
            onChange={(e) => {
              close.reset()
              setParams(e.target.value ? { day: e.target.value } : {}, { replace: true })
            }}
            className={`${fieldClass} min-h-11 py-2 text-base`}
          />
        </label>
      }
    >
      {report.isPending && <LoadingState />}
      {report.isError && <ErrorState onRetry={() => report.refetch()} />}
      {data && (
        <div className="grid gap-4 lg:grid-cols-[auto_minmax(0,1fr)]">
          <ZReport data={data} totals={data.closed ? { ...data.report, ...data.closed } : data.report} />
          <div className="space-y-4">
            {!data.closed && (
              <Card title="Opening float">
                <OpeningFloat
                  key={`${day}-${data.opened?.openedAt ?? 'none'}`}
                  shopId={shop.id}
                  day={day}
                  opened={data.opened}
                  onSaved={(d) => queryClient.setQueryData(key, d)}
                />
              </Card>
            )}
            <Card title={data.closed ? 'Day closed' : 'Count the drawer and close'}>
              {data.closed ? (
                <div className="space-y-2 text-sm">
                  <p>
                    Closed by {data.closed.closedByName} at {formatIst(data.closed.closedAt)}. A day can be closed only once.
                  </p>
                  {data.closed.variance != null && (
                    <p className={data.closed.variance === 0 ? 'text-success' : 'font-semibold text-critical'}>
                      Variance {signed(data.closed.variance)} (counted {formatPaise(data.closed.countedCash ?? 0)} against expected{' '}
                      {formatPaise(data.closed.expectedCash)})
                    </p>
                  )}
                  {data.closed.netSales !== data.report.netSales && (
                    <Banner tone="warning">
                      Sales after the close: net sales are now {formatPaise(data.report.netSales)} against {formatPaise(data.closed.netSales)} at
                      close.
                    </Banner>
                  )}
                </div>
              ) : (
                <div className="space-y-3 text-sm">
                  <fieldset>
                    <legend className="mb-1 font-medium">Notes and coins in the drawer</legend>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {NOTE_VALUES.map((n) => (
                        <label key={n}>
                          <span className="mb-1 block">₹{n} notes</span>
                          <input
                            value={count[n]}
                            onChange={(e) => setCount({ ...count, [n]: e.target.value })}
                            inputMode="numeric"
                            placeholder="0"
                            className={`${fieldClass} h-11 w-full text-base tabular-nums`}
                          />
                        </label>
                      ))}
                      <label>
                        <span className="mb-1 block">Coins total (₹)</span>
                        <input
                          value={count.coins}
                          onChange={(e) => setCount({ ...count, coins: e.target.value })}
                          inputMode="decimal"
                          placeholder="0"
                          className={`${fieldClass} h-11 w-full text-base tabular-nums`}
                        />
                      </label>
                    </div>
                  </fieldset>
                  {!denominations && <p className="text-critical">Use whole numbers for notes and a rupee amount for coins.</p>}
                  <dl aria-live="polite" className="space-y-0.5 rounded-lg bg-mist p-3">
                    {expectedLines(data.report).map(([label, value]) => (
                      <div key={label} className="flex justify-between text-ink/80">
                        <dt>{label}</dt>
                        <dd className="tabular-nums">{value}</dd>
                      </div>
                    ))}
                    <div className="flex justify-between font-semibold">
                      <dt>Expected cash</dt>
                      <dd className="tabular-nums">{formatPaise(data.report.expectedCash)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt>Counted</dt>
                      <dd className="tabular-nums">{counted === null ? '—' : formatPaise(counted)}</dd>
                    </div>
                    <div className={`flex justify-between text-base font-bold ${variance ? 'text-critical' : 'text-success'}`}>
                      <dt>Variance</dt>
                      <dd className="tabular-nums">{variance === null ? '—' : signed(variance)}</dd>
                    </div>
                  </dl>
                  <label className="block">
                    <span className="mb-1 block font-medium">Note {variance ? '(explain the variance)' : '(optional)'}</span>
                    <textarea value={note} maxLength={500} rows={3} onChange={(e) => setNote(e.target.value)} className={`${fieldClass} w-full`} />
                  </label>
                  <p>Also check the card and UPI terminal totals against this report.</p>
                  <StickyActionBar>
                    <Button variant="primary" size="lg" onClick={() => setConfirming(true)} disabled={!denominations} className="sm:w-full">
                      Close day
                    </Button>
                  </StickyActionBar>
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
      <Dialog open={confirming} title={`Close ${day}?`} onClose={() => setConfirming(false)} dismissible={false}>
        <p className="text-sm">
          Close {day} for {shop.name}
          {variance !== null && ` with a variance of ${signed(variance)}`}? This cannot be undone.
        </p>
        {close.isError && (
          <div className="mt-3">
            <Banner title="Day not closed">{errorMessage(close.error)}</Banner>
          </div>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={() => setConfirming(false)}>Cancel</Button>
          <Button variant="primary" onClick={() => close.mutate()} loading={close.isPending} loadingLabel="Closing…">
            Close day
          </Button>
        </div>
      </Dialog>
    </Page>
  )
}
