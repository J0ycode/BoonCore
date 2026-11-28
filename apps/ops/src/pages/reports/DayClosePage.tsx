import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { Badge, Card, EmptyState, ErrorState, LoadingState, Page, ResponsiveTable, StatCard, StatGrid } from '@boon/ui'
import { fieldClass, nextParams } from '../../components/shared.tsx'
import { fetchDayClose, type DayCloseReport } from '../../lib/dayClose.ts'
import { fetchPosShops } from '../../lib/posSettings.ts'
import { formatDateTime, formatPaise } from '../../lib/format.ts'

const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)
const money = (paise: number | null) => (paise === null ? '—' : formatPaise(paise))
const signed = (paise: number | null) => (paise === null ? '—' : paise === 0 ? formatPaise(0) : `${paise > 0 ? '+' : '−'}${formatPaise(Math.abs(paise))}`)

function CloseBadge({ data }: { data: DayCloseReport }) {
  const c = data.closed
  if (c?.finalizedAt) return <Badge tone="neutral">{c.noTally ? 'Closed · no tally' : 'Closed'}</Badge>
  if (c) return <Badge tone="info">Tally saved</Badge>
  return <Badge tone="warning">Not closed</Badge>
}

/** A shop's day close for any day, read-only: the same figures the POS day close shows, plus every tally save. */
export function DayClosePage() {
  const [params, setParams] = useSearchParams()
  const today = istToday()
  const dayParam = params.get('day')
  const day = dayParam && dayParam <= today ? dayParam : today
  const shops = useQuery({ queryKey: ['ops', 'pos-shops'], queryFn: fetchPosShops, staleTime: 300_000 })
  const shopId = Number(params.get('shop')) || shops.data?.[0]?.id
  const set = (changes: Record<string, string | undefined>) => setParams(nextParams(params, changes), { replace: true })
  const report = useQuery({ queryKey: ['ops', 'day-close', shopId, day], queryFn: () => fetchDayClose(shopId!, day), enabled: !!shopId })
  const d = report.data
  const final = d?.closed?.finalizedAt ? d.closed : null
  const t = final ?? d?.report

  return (
    <Page title="Day close" subtitle="Any shop's day close, read-only. Days are India time.">
      <Card>
        <div className="grid grid-cols-2 items-end gap-3 text-sm sm:flex sm:flex-wrap">
          <label className="grid gap-1">
            Day
            <input type="date" value={day} max={today} onChange={(e) => set({ day: e.target.value || undefined })} className={fieldClass} />
          </label>
          <label className="grid gap-1">
            Shop
            <select value={shopId ?? ''} onChange={(e) => set({ shop: e.target.value || undefined })} className={fieldClass} disabled={!shops.data}>
              {shops.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </Card>

      {(shops.isPending || (!!shopId && report.isPending)) && <LoadingState />}
      {shops.isError && <ErrorState onRetry={() => shops.refetch()} />}
      {shops.data?.length === 0 && <EmptyState heading="No shops yet" />}
      {report.isError && <ErrorState onRetry={() => report.refetch()} />}
      {d && t && (
        <>
          <p className="text-sm">
            {d.shop.name} · {day} <CloseBadge data={d} />
            {d.closed?.lastSavedByName && d.closed.lastSavedAt && (
              <span className="ml-2 text-ink/60">
                Last tally by {d.closed.lastSavedByName}, {formatDateTime(d.closed.lastSavedAt)}
              </span>
            )}
          </p>
          <StatGrid>
            <StatCard label="Bills" value={t.billCount} hint={t.returnCount ? `${t.returnCount} returns` : undefined} />
            <StatCard label="Net after returns" value={formatPaise(t.netAfterReturns)} />
            <StatCard label="Cash · Card · UPI" value={formatPaise(t.cashSales)} hint={`${formatPaise(t.cardSales)} · ${formatPaise(t.upiSales)}`} />
            <StatCard label="Discounts" value={formatPaise(t.discounts)} />
            <StatCard label="Opening float" value={formatPaise(t.openingFloat)} />
            <StatCard label="Expenses · Withdrawals" value={formatPaise(t.expensesTotal)} hint={formatPaise(t.withdrawalsTotal)} />
            <StatCard label="Expected cash" value={formatPaise(t.expectedCash)} />
            <StatCard label="Counted · Variance" value={money(d.closed?.countedCash ?? null)} hint={signed(d.closed?.variance ?? null)} />
          </StatGrid>
          {d.closed?.note && <Card title="Note">{d.closed.note}</Card>}
          <Card title="Tally saves" flush>
            {d.tallySaves.length === 0 ? (
              <EmptyState heading="No tally saved for this day" />
            ) : (
              <ResponsiveTable
                label="Tally saves"
                rows={d.tallySaves}
                rowKey={(s) => s.id}
                columns={[
                  { id: 'when', header: 'Saved', className: 'whitespace-nowrap', cell: (s) => formatDateTime(s.savedAt) },
                  { id: 'by', header: 'By', cell: (s) => s.savedByName },
                  { id: 'expected', header: 'Expected', numeric: true, cell: (s) => formatPaise(s.expectedCash) },
                  { id: 'counted', header: 'Counted', numeric: true, cell: (s) => money(s.countedCash) },
                  { id: 'variance', header: 'Variance', numeric: true, cell: (s) => <span className={s.variance ? 'font-semibold text-critical' : ''}>{signed(s.variance)}</span> },
                  { id: 'note', header: 'Note', className: 'max-w-64', cell: (s) => s.note ?? '—' },
                ]}
                card={{
                  primary: (s) => `${formatDateTime(s.savedAt)} · ${s.savedByName}`,
                  secondary: (s) => `Expected ${formatPaise(s.expectedCash)} · Counted ${money(s.countedCash)}${s.note ? ` · ${s.note}` : ''}`,
                  trailing: (s) => <span className={s.variance ? 'font-semibold text-critical' : ''}>{signed(s.variance)}</span>,
                }}
              />
            )}
          </Card>
        </>
      )}
    </Page>
  )
}
