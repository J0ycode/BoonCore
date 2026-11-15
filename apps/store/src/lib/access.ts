import { useQuery } from '@tanstack/react-query'
import { fetchMe, meQueryKey, type StaffUser } from './api.ts'

/**
 * STAFF get a read-only stock view of their shops (the API filters the locations); every other role may receive,
 * adjust, transfer and edit locations. The API enforces the same rules; this only decides what to show.
 */
export const canManageStock = (user: StaffUser) => user.role !== 'STAFF'

/** Whether the signed-in user may change stock. The user is already loaded by Layout. */
export function useCanManageStock() {
  const me = useQuery({ queryKey: meQueryKey, queryFn: fetchMe })
  return me.data ? canManageStock(me.data) : false
}

/** Only STORE_STAFF have their own month in the store app; anyone signed in can use the shared attendance kiosk. */
export const canMarkAttendance = (user: StaffUser) => user.role === 'STORE_STAFF'
