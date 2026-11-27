import type { StaffUser } from './api.ts'

/** The till is for every staff role. The API enforces this and limits STAFF and STORE_STAFF to their allowed shops. */
export const canUsePos = (user: StaffUser) => ['DEVELOPER', 'OWNER', 'STAFF', 'STORE_STAFF'].includes(user.role)

/**
 * STAFF and STORE_STAFF: limited to their assigned shops (or an approved access request), the 5% discount cap, cash
 * rules, and the last 7 days of bills. The API has the final say.
 */
export const isShopStaff = (user: Pick<StaffUser, 'role'>) => user.role === 'STAFF' || user.role === 'STORE_STAFF'

/** Bill edits are for DEVELOPER and OWNER only (the API enforces it with a 403). */
export const canEditBills = (user: Pick<StaffUser, 'role'>) => user.role === 'DEVELOPER' || user.role === 'OWNER'

/** Only STAFF have their own month at the till; anyone on the till can use the shared attendance kiosk. */
export const canMarkAttendance = (user: StaffUser) => user.role === 'STAFF'
