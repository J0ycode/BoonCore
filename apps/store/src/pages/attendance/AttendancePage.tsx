import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { AttendancePortal, Page, type AttendanceRecord, type MyAttendance } from '@boon/ui'
import { ApiError, request } from '../../lib/api.ts'

const queryKey = ['attendance', 'me'] as const

/** The signed-in staff member's own attendance: check in/out today and review past months. */
export function AttendancePage() {
  const queryClient = useQueryClient()
  const [month, setMonth] = useState<string | null>(null)
  const data = useQuery({
    queryKey: [...queryKey, month],
    queryFn: () => request<MyAttendance>('GET', `/attendance/me${month ? `?month=${month}` : ''}`),
  })
  const done = () => queryClient.invalidateQueries({ queryKey })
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
    <Page title="Attendance" subtitle="Check in when you start and check out when you leave. The owner approves each day.">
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
      />
    </Page>
  )
}
