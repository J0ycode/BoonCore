import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import {
  AttendanceKiosk,
  AttendancePortal,
  Page,
  Tabs,
  type AttendanceRecord,
  type KioskList,
  type KioskMarkInput,
  type MyAttendance,
} from '@boon/ui'
import { useShop } from '../../components/Layout.tsx'
import { canMarkAttendance } from '../../lib/access.ts'
import { ApiError, fetchMe, meQueryKey, request } from '../../lib/api.ts'

const queryKey = ['attendance', 'me'] as const
type View = 'kiosk' | 'me'

/** The signed-in staff member's own attendance: check in/out today and review past months. */
function MyMonth({ name }: { name: string }) {
  const queryClient = useQueryClient()
  const [month, setMonth] = useState<string | null>(null)
  const data = useQuery({
    queryKey: [...queryKey, month],
    queryFn: () => request<MyAttendance>('GET', `/attendance/me${month ? `?month=${month}` : ''}`),
  })
  const done = () => queryClient.invalidateQueries({ queryKey: ['attendance'] })
  const checkIn = useMutation({
    mutationFn: ({ locationId, note }: { locationId: number; note: string }) =>
      request<AttendanceRecord>('POST', '/attendance/me/check-in', { locationId, note }),
    onSuccess: done,
  })
  const checkOut = useMutation({
    mutationFn: (note: string) => request<AttendanceRecord>('POST', '/attendance/me/check-out', note ? { note } : {}),
    onSuccess: done,
  })
  const failed = checkIn.error ?? checkOut.error
  const actionError = failed ? (failed instanceof ApiError ? failed.message : 'Could not save. Try again.') : null

  return (
    <AttendancePortal
      month={month ?? data.data?.month ?? ''}
      onMonthChange={(m) => {
        checkIn.reset()
        checkOut.reset()
        setMonth(m)
      }}
      data={data.data}
      loading={data.isPending}
      loadError={data.isError}
      onRetry={() => data.refetch()}
      onCheckIn={(locationId, note) => checkIn.mutate({ locationId, note })}
      onCheckOut={(note) => checkOut.mutate(note)}
      busy={checkIn.isPending || checkOut.isPending}
      actionError={actionError}
      name={name}
    />
  )
}

/** Shared till: anyone signed in marks a colleague at this till's shop. */
function Kiosk({ locationId }: { locationId: number }) {
  const queryClient = useQueryClient()
  const list = useQuery({
    queryKey: ['attendance', 'kiosk', locationId],
    queryFn: () => request<KioskList>('GET', `/attendance/kiosk?locationId=${locationId}`),
  })
  const mark = async ({ userId, action, note, pin }: KioskMarkInput) => {
    const body = { userId, ...(action === 'check-in' && { locationId }), ...(note && { note }), ...(pin && { pin }) }
    try {
      return await request<AttendanceRecord>('POST', `/attendance/kiosk/${action}`, body)
    } catch (err) {
      throw new Error(err instanceof ApiError ? err.message : 'Could not save. Try again.')
    } finally {
      await queryClient.invalidateQueries({ queryKey: ['attendance'] })
    }
  }
  return <AttendanceKiosk data={list.data} loading={list.isPending} loadError={list.isError} onRetry={() => list.refetch()} onMark={mark} />
}

/** Attendance at the till: mark colleagues on this device, and (for STAFF) their own month. */
export function AttendancePage() {
  const shop = useShop()
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  const [view, setView] = useState<View>('kiosk')
  const ownMonth = !!me.data && canMarkAttendance(me.data)
  const shown = ownMonth ? view : 'kiosk'

  return (
    <Page title="Attendance" subtitle={`Tap a name to check in or out at ${shop.name}. The owner approves each day.`}>
      {ownMonth && (
        <div className="mb-4">
          <Tabs
            label="Attendance view"
            value={shown}
            onChange={setView}
            items={[
              { id: 'kiosk', label: 'Mark attendance for…' },
              { id: 'me', label: 'My month' },
            ]}
          />
        </div>
      )}
      {shown === 'kiosk' ? <Kiosk locationId={shop.id} /> : <MyMonth name={me.data?.name ?? ''} />}
    </Page>
  )
}
