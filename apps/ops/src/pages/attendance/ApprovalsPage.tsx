import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Banner, Button, Card, EmptyState, ErrorState, Field, Input, LoadingState, Page, ResponsiveTable, Select, dayLabel, formatHours, istTime, markedByText } from '@boon/ui'
import { errorMessage, nextParams } from '../../components/shared.tsx'
import { attendanceQueryKey, fetchPending, reviewAttendance } from '../../lib/attendance.ts'
import { fetchLocations, locationsQueryKey, roleLabel } from '../../lib/ops.ts'

type Pending = Awaited<ReturnType<typeof fetchPending>>[number]

const inOut = (i: Pending) => `${istTime(i.checkInAt)} – ${i.checkOutAt ? `${istTime(i.checkOutAt)} (${formatHours(i.hours)})` : 'not checked out'}`

function StaffLink({ item: i }: { item: Pending }) {
  return (
    <>
      <Link to={`/attendance/staff/${i.user.id}?month=${i.date.slice(0, 7)}`} className="text-indigo hover:underline">
        {i.user.name}
      </Link>
      <span className="block text-xs font-normal text-ink/60">{roleLabel(i.user.role)}</span>
    </>
  )
}

export function ApprovalsPage() {
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const filters = {
    locationId: Number(params.get('locationId')) || undefined,
    from: params.get('from') ?? undefined,
    to: params.get('to') ?? undefined,
  }
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [reviewNote, setReviewNote] = useState('')
  const locations = useQuery({ queryKey: locationsQueryKey, queryFn: fetchLocations })
  const pending = useQuery({ queryKey: [...attendanceQueryKey, 'pending', filters], queryFn: () => fetchPending(filters) })
  const review = useMutation({
    mutationFn: ({ ids, status }: { ids: number[]; status: 'APPROVED' | 'REJECTED' }) => reviewAttendance(ids, status, reviewNote),
    onSuccess: () => {
      setSelected(new Set())
      setReviewNote('')
      return queryClient.invalidateQueries({ queryKey: attendanceQueryKey })
    },
  })

  const items = pending.data ?? []
  // Only ids still in the list count, so a refetch never leaves a hidden record selected.
  const chosen = items.filter((i) => selected.has(i.id)).map((i) => i.id)
  const toggle = (id: number) =>
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const setFilter = (changes: Record<string, string | undefined>) => {
    setSelected(new Set())
    setParams(nextParams(params, changes))
  }

  return (
    <Page
      title="Attendance approvals"
      subtitle="Staff check in at the till or store app. Approve or reject each day; every review is recorded in the audit log."
      actions={[{ label: 'Monthly report', icon: 'reports', to: '/attendance/report' }]}
    >
      <Card>
        <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
          <Field label="Location" className="col-span-2">
            <Select value={filters.locationId ?? ''} onChange={(e) => setFilter({ locationId: e.target.value || undefined })}>
              <option value="">All locations</option>
              {(locations.data ?? [])
                .filter((l) => l.type !== 'ONLINE')
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="From">
            <Input type="date" value={filters.from ?? ''} onChange={(e) => setFilter({ from: e.target.value || undefined })} />
          </Field>
          <Field label="To">
            <Input type="date" value={filters.to ?? ''} onChange={(e) => setFilter({ to: e.target.value || undefined })} />
          </Field>
        </div>
      </Card>

      <Card flush>
        {review.isError && (
          <div className="p-4">
            <Banner tone="critical">{errorMessage(review.error)}</Banner>
          </div>
        )}
        {pending.isPending ? (
          <LoadingState />
        ) : pending.isError ? (
          <ErrorState onRetry={() => pending.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState heading="Nothing waiting for approval" icon="check" />
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
              <Field label="Review note (optional)" className="w-full sm:w-auto sm:min-w-64 sm:flex-1">
                <Input value={reviewNote} maxLength={300} onChange={(e) => setReviewNote(e.target.value)} />
              </Field>
              <Button
                variant="primary"
                disabled={chosen.length === 0}
                loading={review.isPending && review.variables?.status === 'APPROVED'}
                onClick={() => review.mutate({ ids: chosen, status: 'APPROVED' })}
              >
                Approve selected ({chosen.length})
              </Button>
              <Button
                variant="critical"
                disabled={chosen.length === 0}
                loading={review.isPending && review.variables?.status === 'REJECTED'}
                onClick={() => review.mutate({ ids: chosen, status: 'REJECTED' })}
              >
                Reject selected
              </Button>
            </div>
            <label className="flex min-h-11 items-center gap-3 border-b border-line px-4 text-sm">
              <input
                type="checkbox"
                aria-label="Select all"
                checked={chosen.length === items.length}
                onChange={(e) => setSelected(new Set(e.target.checked ? items.map((i) => i.id) : []))}
                className="size-4"
              />
              <span aria-hidden="true">Select all</span>
            </label>
            <ResponsiveTable
              label="Pending attendance"
              rows={items}
              rowKey={(i) => i.id}
              columns={[
                { id: 'day', header: 'Day', className: 'whitespace-nowrap', cell: (i) => `${dayLabel(i.date)} ${i.date.slice(0, 7)}` },
                { id: 'staff', header: 'Staff', cell: (i) => <StaffLink item={i} /> },
                { id: 'location', header: 'Location', cell: (i) => i.location.name },
                { id: 'inout', header: 'In / out', className: 'whitespace-nowrap', cell: inOut },
                { id: 'marked', header: 'Marked', cell: (i) => <span className="text-ink/70">{markedByText(i)}</span> },
                { id: 'note', header: 'Note', cell: (i) => <span className="text-ink/70">{i.note ?? ''}</span> },
                {
                  id: 'review',
                  header: <span className="sr-only">Review</span>,
                  className: 'whitespace-nowrap',
                  cell: (i) => (
                    <>
                      <Button size="sm" disabled={review.isPending} onClick={() => review.mutate({ ids: [i.id], status: 'APPROVED' })}>
                        Approve
                      </Button>{' '}
                      <Button size="sm" disabled={review.isPending} onClick={() => review.mutate({ ids: [i.id], status: 'REJECTED' })}>
                        Reject
                      </Button>
                    </>
                  ),
                },
              ]}
              card={{
                primary: (i) => <StaffLink item={i} />,
                secondary: (i) =>
                  [`${dayLabel(i.date)} ${i.date.slice(0, 7)}`, i.location.name, inOut(i), markedByText(i), i.note].filter(Boolean).join(' · '),
                trailing: (i) => (
                  <>
                    <Button size="sm" disabled={review.isPending} onClick={() => review.mutate({ ids: [i.id], status: 'APPROVED' })} aria-label={`Approve ${i.user.name} on ${i.date}`}>
                      Approve
                    </Button>
                    <Button size="sm" disabled={review.isPending} onClick={() => review.mutate({ ids: [i.id], status: 'REJECTED' })} aria-label={`Reject ${i.user.name} on ${i.date}`}>
                      Reject
                    </Button>
                  </>
                ),
              }}
              rowActionsLabel="Select"
              rowActions={(i) => (
                <label className="inline-flex size-11 items-center justify-center">
                  <input type="checkbox" aria-label={`Select ${i.user.name} on ${i.date}`} checked={selected.has(i.id)} onChange={() => toggle(i.id)} className="size-4" />
                </label>
              )}
            />
          </>
        )}
      </Card>
    </Page>
  )
}
