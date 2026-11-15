import type { StaffUser } from './api.ts'

/** The till is for DEVELOPER, OWNER and STAFF. The API enforces this and limits STAFF to their allowed shops. */
export const canUsePos = (user: StaffUser) => user.role !== 'STORE_STAFF'

/** Only STAFF mark attendance at the till; OWNER and DEVELOPER review it in Ops. */
export const canMarkAttendance = (user: StaffUser) => user.role === 'STAFF'
