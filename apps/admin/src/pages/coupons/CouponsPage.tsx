import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Badge, ButtonLink, Card, EmptyState, ErrorState, Field, Page, ResponsiveTable, Select, Toolbar, useDebounced } from '@boon/ui'
import { couponsQueryKey, couponSummary, fetchCoupons, statusLabels, statusTones, type Coupon, type CouponStatus } from '../../lib/coupons.ts'
import { formatDateTime } from '../../lib/format.ts'
import { nextParams, Pagination } from '../inventory/shared.tsx'

const statuses = Object.keys(statusLabels) as CouponStatus[]
const isStatus = (s: string | null): s is CouponStatus => statuses.includes(s as CouponStatus)

const used = (c: Coupon) => (c.usageLimit === null ? `${c.usedCount}` : `${c.usedCount} / ${c.usageLimit}`)
const dates = (c: Coupon) => {
  const from = c.startsAt ? formatDateTime(c.startsAt) : 'Created'
  return c.endsAt ? `${from} to ${formatDateTime(c.endsAt)}` : `From ${from}`
}
const addButton = <ButtonLink to="/coupons/new" variant="primary">Create coupon</ButtonLink>

/** Website discount codes, newest first. Status follows the enable switch and the active dates (IST). */
export function CouponsPage() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const rawStatus = params.get('status')
  const status = isStatus(rawStatus) ? rawStatus : undefined
  const page = Number(params.get('page')) || 1
  const list = useQuery({
    queryKey: [...couponsQueryKey, q, status ?? 'all', page],
    queryFn: () => fetchCoupons({ q: q || undefined, status, page }),
    placeholderData: keepPreviousData,
  })
  const [text, setText] = useState(q)
  // The search box writes to the URL once typing pauses, so each keystroke does not hit the API.
  const settled = useDebounced(text.trim())
  useEffect(() => {
    if (settled !== q) setParams((p) => nextParams(p, { q: settled || undefined }), { replace: true })
  }, [settled, q, setParams])
  const coupons = list.data?.coupons
  const filtered = Boolean(q || status)

  return (
    <Page title="Coupons" subtitle="Discount codes customers enter at checkout on the website." primaryAction={addButton}>
      <Toolbar
        search={text}
        onSearch={setText}
        searchLabel="Search coupons"
        searchPlaceholder="Code or staff note"
        activeFilters={status ? 1 : 0}
        onClearFilters={() => setParams(nextParams(params, { status: undefined }))}
        filters={
          <Field label="Status" labelHidden>
            <Select value={status ?? ''} onChange={(e) => setParams(nextParams(params, { status: e.target.value || undefined }))}>
              <option value="">All statuses</option>
              {statuses.map((s) => (
                <option key={s} value={s}>{statusLabels[s]}</option>
              ))}
            </Select>
          </Field>
        }
      />
      <Card flush>
        {list.isError && !coupons ? (
          <ErrorState onRetry={() => list.refetch()} />
        ) : coupons?.length === 0 ? (
          <EmptyState heading={filtered ? 'No coupons match' : 'No coupons yet'} action={filtered ? undefined : addButton}>
            {filtered ? 'Try a different search or status.' : 'Create a code for a sale, a first order or free delivery.'}
          </EmptyState>
        ) : (
          <>
            <ResponsiveTable
              label="Coupons"
              rows={coupons}
              rowKey={(c) => c.id}
              loading={list.isPending}
              stale={list.isPlaceholderData}
              rowHref={(c) => `/coupons/${c.id}`}
              columns={[
                {
                  id: 'code',
                  header: 'Code',
                  cell: (c) => (
                    <>
                      {c.code}
                      <span className="block text-xs font-normal text-ink/60">{couponSummary(c)}</span>
                    </>
                  ),
                },
                { id: 'status', header: 'Status', cell: (c) => <Badge tone={statusTones[c.status]}>{statusLabels[c.status]}</Badge> },
                { id: 'used', header: 'Used', numeric: true, cell: used },
                { id: 'dates', header: 'Active dates', cell: dates },
              ]}
              card={{
                primary: (c) => c.code,
                secondary: (c) => `${couponSummary(c)} · Used ${used(c)}`,
                trailing: (c) => <Badge tone={statusTones[c.status]}>{statusLabels[c.status]}</Badge>,
              }}
            />
            {list.data && (
              <Pagination
                page={list.data.page}
                total={list.data.total}
                pageSize={list.data.pageSize}
                noun="coupons"
                onPage={(p) => setParams(nextParams(params, { page: String(p) }))}
              />
            )}
          </>
        )}
      </Card>
    </Page>
  )
}
