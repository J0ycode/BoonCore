import type { StaffUser } from './api.ts'

/** Ops (customers, reports, staff) is for DEVELOPER and OWNER only; the API enforces the same rule. */
export const canUseOps = (user: StaffUser) => user.role === 'DEVELOPER' || user.role === 'OWNER'
