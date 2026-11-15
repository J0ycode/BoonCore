import type { StaffUser } from './api.ts'

/** Ops (customers, reports, attendance) is for DEVELOPER and OWNER only; the API enforces the same rule. */
export const canUseOps = (user: StaffUser) => user.role === 'DEVELOPER' || user.role === 'OWNER'

/** Roles, settings & security (service keys, vault, audit log) and the developer dashboard: DEVELOPER only. */
export const isDeveloper = (user: StaffUser) => user.role === 'DEVELOPER'
