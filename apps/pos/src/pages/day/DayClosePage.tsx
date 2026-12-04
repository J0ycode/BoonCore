import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { CASH_TYPE_LABELS } from '../../lib/cash.ts'
import { canEditBills } from '../../lib/access.ts'
import { fetchMe, meQueryKey } from '../../lib/api.ts'
import { useShop } from '../../components/Layout.tsx'
import { Banner, Button, Card, ErrorState, LoadingState, Page, StatCard, StickyActionBar } from '@boon/ui'
import { formatPaise, parseRupees } from '../../lib/format.ts'
import { floatSourceText, OpeningFloat } from './OpeningFloat.tsx'
import { errorMessage, fieldClass } from '../../lib/forms.ts'
import {
  countDenominations,
  fetchDay,
  formatIst,
  formatIstTime,
  NOTE_VALUES,
  saveTally,
  todayIst,
  type DayClose,
  type DayReport,
  type PreviousClose,
  type Denominations,
  type TallySave,
} from '../../lib/pos.ts'

type Totals = DayReport['report']

/** Totals printed bold and a little larger on the day close slip. */
const KEY_ROWS = new Set(['Net sales', 'Net after refunds', 'Expected cash', 'Counted cash', 'Variance'])

/** Net sales after returns and the number of sale bills; stacks on narrow screens. */
function DaySummary({ totals }: { totals: Totals }) {
  return (
    <section aria-label="Day summary" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <StatCard label="Net sales" value={formatPaise(totals.netAfterReturns)} hint="After returns and refunds" />
      <StatCard label="Bills" value={totals.billCount.toLocaleString('en-IN')} hint="Sale bills, not return slips" />
    </section>
  )
}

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

/** "Saved 2 times · last at 3:42 PM by Asha". */
const savedText = (t: DayClose) =>
  `Saved ${t.saveCount} ${t.saveCount === 1 ? 'time' : 'times'}${t.lastSavedAt ? ` · last at ${formatIstTime(t.lastSavedAt)} by ${t.lastSavedByName ?? ''}` : ''}`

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
    rows.push(['Counted cash', formatPaise(closed.countedCash)], ['Variance', signed(closed.countedCash - totals.expectedCash)])
  }
  return (
    <article aria-label="Z report" className="print-area print-large mx-auto w-[80mm] bg-surface p-4 font-mono text-[15.5px] leading-relaxed shadow-sm">
      <header className="text-center">
        <p className="text-[1.35em] font-bold">{data.brand}</p>
        <p className="font-semibold">{data.shop.name}</p>
        <p className="mt-1 text-[1.15em] font-bold">
          {closed?.finalizedAt ? 'Z REPORT (DAY CLOSED)' : closed?.saveCount ? 'X REPORT (TALLY SAVED)' : 'X REPORT (NOT CLOSED)'}
        </p>
        <p>Day {totals.day}</p>
        {closed?.finalizedAt && <p>Closed {formatIst(closed.finalizedAt)}</p>}
        {closed && (closed.saveCount > 0 ? <p>{savedText(closed)}</p> : <p>No tally saved</p>)}
      </header>
      <dl className="mt-2 space-y-1 border-t border-dashed border-ink/60 pt-2">
        {rows.map(([label, value]) => (
          <div key={label} className={`flex justify-between gap-2${KEY_ROWS.has(label) ? ' text-[1.1em] font-bold' : ''}`}>
            <dt className="whitespace-pre">{label}</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {data.opened && <p className="mt-1">Float {floatSourceText(data.opened)}</p>}
      {data.cashEntries.length > 0 && (
        <section aria-label="Cash drawer entries" className="mt-2 border-t border-dashed border-ink/60 pt-2">
          <p className="text-[1.1em] font-bold">CASH IN / OUT</p>
          <ul className="space-y-1">
            {data.cashEntries.map((e) => (
              <li key={e.id} className={e.voidedAt ? 'line-through opacity-60' : undefined}>
                <div className="flex justify-between gap-2">
                  <span>
                    {formatIstTime(e.createdAt)} {CASH_TYPE_LABELS[e.type]} · {e.categoryLabel}
                  </span>
                  <span className="tabular-nums">{e.type === 'PAY_IN' ? '+' : '−'}{formatPaise(e.amount)}</span>
                </div>
                <div className="text-[0.85em]">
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
        <dl className="mt-2 space-y-1 border-t border-dashed border-ink/60 pt-2">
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

/** The last saved count as form text: blanks for zero, coins in rupees. */
function countFrom(d: Denominations | null | undefined): CountText {
  if (!d) return emptyCount()
  const notes = Object.fromEntries(NOTE_VALUES.map((n) => [n, d[n] ? String(d[n]) : ''])) as Record<(typeof NOTE_VALUES)[number], string>
  return { ...notes, coins: d.coins ? String(d.coins / 100) : '' }
}

/** Note counts as whole numbers and coins in rupees; null while anything typed is not valid. */
function toDenominations(c: CountText): Denominations | null {
  const notes = NOTE_VALUES.map((n) => (c[n].trim() === '' ? 0 : Number(c[n])))
  if (notes.some((n) => !Number.isInteger(n) || n < 0 || n > 100_000)) return null
  const coins = c.coins.trim() === '' ? 0 : parseRupees(c.coins)
  if (coins === null) return null
  return { ...(Object.fromEntries(NOTE_VALUES.map((n, i) => [n, notes[i]])) as Record<(typeof NOTE_VALUES)[number], number>), coins }
}

/** Today's count: prefilled from the last save and can be saved again any number of times. */
function TallyForm({ shopId, day, data, onSaved }: { shopId: number; day: string; data: DayReport; onSaved: (d: DayReport) => void }) {
  const [note, setNote] = useState(data.closed?.note ?? '')
  const [count, setCount] = useState(() => countFrom(data.closed?.denominations))
  const denominations = toDenominations(count)
  const save = useMutation({
    mutationFn: () => saveTally(shopId, day, note.trim() || undefined, denominations ?? undefined),
    onSuccess: onSaved,
  })
  const counted = denominations ? countDenominations(denominations) : null
  const variance = counted !== null ? counted - data.report.expectedCash : null
  return (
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
      {save.isError && <Banner title="Tally not saved">{errorMessage(save.error)}</Banner>}
      <StickyActionBar>
        <Button
          variant="primary"
          size="lg"
          onClick={() => save.mutate()}
          disabled={!denominations}
          loading={save.isPending}
          loadingLabel="Saving…"
          className="sm:w-full"
        >
          Save tally
        </Button>
      </StickyActionBar>
    </div>
  )
}

/** What changed against the save before it: counted cash and note. */
function changeText(save: TallySave, previous: TallySave | undefined) {
  if (!previous) return 'First save of the day'
  const changes: string[] = []
  if (save.countedCash !== previous.countedCash) {
    changes.push(
      save.countedCash === null || previous.countedCash === null
        ? 'Count changed'
        : `Counted ${signed(save.countedCash - previous.countedCash)}`,
    )
  }
  if (save.note !== previous.note) changes.push('Note changed')
  return changes.length ? `${changes.join(' · ')} vs previous` : 'Same as previous'
}

/** Every tally save of the day, newest first; the top one is the current tally. */
function TallyHistory({ saves }: { saves: TallySave[] }) {
  return (
    <ol className="divide-y divide-ink/10 text-sm">
      {saves.map((s, i) => (
        <li key={s.id} className="py-2 first:pt-0 last:pb-0">
          <p className="flex flex-wrap justify-between gap-x-3">
            <span className="font-medium">
              {formatIst(s.savedAt)} · {s.savedByName}
              {i === 0 && <span className="ml-2 rounded bg-mist px-1.5 py-0.5 text-xs">Current</span>}
            </span>
            <span className="tabular-nums">
              Counted {s.countedCash === null ? '—' : formatPaise(s.countedCash)} · Expected {formatPaise(s.expectedCash)}
            </span>
          </p>
          <p className="text-ink/70">
            {s.variance !== null && <span className={s.variance === 0 ? 'text-success' : 'text-critical'}>Variance {signed(s.variance)} · </span>}
            {changeText(s, saves[i + 1])}
          </p>
          {s.note && <p className="break-words text-ink/70">Note: {s.note}</p>}
        </li>
      ))}
    </ol>
  )
}

/** The previous day's counted close, read-only, so today's staff can compare with the drawer they start from. */
function LastDayCount({ close }: { close: PreviousClose }) {
  const d = close.denominations
  return (
    <div className="space-y-2 text-sm">
      <p>
        <span className="text-ink/70">Counted cash on {close.day}: </span>
        <span className="text-lg font-semibold tabular-nums">{formatPaise(close.countedCash)}</span>
      </p>
      <p className="text-ink/70">
        Expected {formatPaise(close.expectedCash)}
        {close.variance != null && `, variance ${signed(close.variance)}`}. Carried as the next float: {formatPaise(close.countedCash)}.
      </p>
      {d && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-0.5 sm:grid-cols-3">
          {NOTE_VALUES.filter((n) => d[n] > 0).map((n) => (
            <div key={n} className="flex justify-between gap-2">
              <dt>
                ₹{n} × {d[n]}
              </dt>
              <dd className="tabular-nums">{formatPaise(Number(n) * 100 * d[n])}</dd>
            </div>
          ))}
          {d.coins > 0 && (
            <div className="flex justify-between gap-2">
              <dt>Coins</dt>
              <dd className="tabular-nums">{formatPaise(d.coins)}</dd>
            </div>
          )}
        </dl>
      )}
      <p className="text-ink/70">
        {close.lastSavedByName && close.lastSavedAt
          ? `Counted by ${close.lastSavedByName} at ${formatIst(close.lastSavedAt)}`
          : 'Count saved'}
        {close.finalizedAt && `; day closed ${formatIst(close.finalizedAt)}`}.
      </p>
      {close.note && <p>Note: {close.note}</p>}
    </div>
  )
}

/** A past day: closed automatically after midnight and read-only. */
function ClosedDay({ data }: { data: DayReport }) {
  const closed = data.closed
  if (!closed?.finalizedAt) {
    return (
      <p className="text-sm">
        {closed ? 'This day closes automatically shortly after midnight.' : 'No sales or cash were recorded at this shop on this day.'}
      </p>
    )
  }
  return (
    <div className="space-y-2 text-sm">
      <p>
        Closed automatically at {formatIst(closed.finalizedAt)}. {closed.noTally ? 'No tally was saved that day.' : `${savedText(closed)}.`}
      </p>
      {closed.variance != null && (
        <p className={closed.variance === 0 ? 'text-success' : 'font-semibold text-critical'}>
          Variance {signed(closed.variance)} (counted {formatPaise(closed.countedCash ?? 0)} against expected{' '}
          {formatPaise(closed.expectedCash)})
        </p>
      )}
      {closed.netSales !== data.report.netSales && (
        <Banner tone="warning">
          Bills changed after the close: net sales are now {formatPaise(data.report.netSales)} against {formatPaise(closed.netSales)} at
          close.
        </Banner>
      )}
    </div>
  )
}

export function DayClosePage() {
  const shop = useShop()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  // Past days are for owners and developers; everyone else sees today only.
  const canPickDay = !!me.data && canEditBills(me.data)
  const day = (canPickDay && params.get('day')) || todayIst()
  const isToday = day === todayIst()
  const key = ['pos', 'day', shop.id, day]
  const report = useQuery({ queryKey: key, queryFn: () => fetchDay(shop.id, day) })
  const onSaved = (d: DayReport) => queryClient.setQueryData(key, d)

  const data = report.data
  const final = data?.closed?.finalizedAt ? data.closed : null
  return (
    <Page
      title="Day close"
      subtitle={`${shop.name} · ${isToday ? 'Today' : day}`}
      actions={data ? [{ label: 'Print report', icon: 'download', onSelect: () => window.print() }] : []}
      secondaryActions={
        canPickDay && <label className="text-sm">
          <span className="sr-only">Day</span>
          <input
            type="date"
            value={day}
            max={todayIst()}
            onChange={(e) => setParams(e.target.value ? { day: e.target.value } : {}, { replace: true })}
            className={`${fieldClass} min-h-11 py-2 text-base`}
          />
        </label>
      }
    >
      {report.isPending && <LoadingState />}
      {report.isError && <ErrorState onRetry={() => report.refetch()} />}
      {data && (
        <div className="grid gap-4 lg:grid-cols-[auto_minmax(0,1fr)]">
          <ZReport data={data} totals={final ? { ...data.report, ...final } : data.report} />
          <div className="space-y-4">
            {isToday && (
              <Card title="Opening float">
                <OpeningFloat
                  key={`${day}-${data.opened?.openedAt ?? 'none'}`}
                  shopId={shop.id}
                  day={day}
                  opened={data.opened}
                  onSaved={onSaved}
                />
              </Card>
            )}
            {data.previousClose && (
              <Card title="Last day's count">
                <LastDayCount close={data.previousClose} />
              </Card>
            )}
            <DaySummary totals={data.report} />
            {isToday ? (
              <Card title="Count the drawer and save the tally">
                <div className="mb-3 space-y-1 text-sm">
                  {data.closed && data.closed.saveCount > 0 && <p className="font-medium">{savedText(data.closed)}</p>}
                  <p className="text-ink/70">Save as often as you like. The day closes automatically at midnight.</p>
                </div>
                <TallyForm key={`${day}-${data.closed?.saveCount ?? 0}`} shopId={shop.id} day={day} data={data} onSaved={onSaved} />
              </Card>
            ) : (
              <Card title={final ? 'Day closed' : 'Day not closed'}>
                <ClosedDay data={data} />
              </Card>
            )}
            {data.tallySaves.length > 0 && (
              <Card title="Tally saves">
                <TallyHistory saves={data.tallySaves} />
              </Card>
            )}
          </div>
        </div>
      )}
    </Page>
  )
}
