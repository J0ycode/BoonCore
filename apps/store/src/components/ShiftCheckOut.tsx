import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ShiftControl, openShift, type AttendanceRecord, type MyAttendance } from '@boon/ui'
import { canMarkAttendance } from '../lib/access.ts'
import { ApiError, request, type StaffUser } from '../lib/api.ts'

/** "Checked in since 09:12 · Check out" for STORE_STAFF who are checked in today (the same query as the My month tab). */
export function ShiftCheckOut({ user, tone }: { user: StaffUser; tone?: 'dark' | 'light' }) {
  const queryClient = useQueryClient()
  const enabled = canMarkAttendance(user)
  const mine = useQuery({
    queryKey: ['attendance', 'me', null],
    queryFn: () => request<MyAttendance>('GET', '/attendance/me'),
    enabled,
  })
  if (!enabled) return null

  const checkOut = async () => {
    try {
      return await request<AttendanceRecord>('POST', '/attendance/me/check-out', {})
    } catch (err) {
      throw new Error(err instanceof ApiError ? err.message : 'Could not save. Try again.')
    } finally {
      await queryClient.invalidateQueries({ queryKey: ['attendance'] })
    }
  }
  return <ShiftControl name={user.name} shift={openShift(mine.data)} onCheckOut={checkOut} tone={tone} />
}
