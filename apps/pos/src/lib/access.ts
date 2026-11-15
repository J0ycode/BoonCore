import type { StaffUser } from './api.ts'

/** The till is for DEVELOPER, OWNER and STAFF. The API enforces this and limits STAFF to their allowed shops. */
export const canUsePos = (user: StaffUser) => user.role !== 'STORE_STAFF'

/** Only STAFF have their own month at the till; anyone on the till can use the shared attendance kiosk. */
export const canMarkAttendance = (user: StaffUser) => user.role === 'STAFF'
