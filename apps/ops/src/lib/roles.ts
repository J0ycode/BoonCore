import type { StaffRole } from './api.ts'
import type { Staff } from './ops.ts'

/** What the Roles form edits. An empty password means "keep the current one" when editing. */
export type RoleFormValues = {
  name: string
  username: string
  email: string
  role: StaffRole
  active: boolean
  locationIds: number[]
  /** Two-digit bill code, "01" to "99". Empty on a new user: the next free code is taken. */
  staffCode: string
  password: string
  /** New attendance PIN; empty keeps the current one. Editing only. */
  attendancePin: string
  clearAttendancePin: boolean
}

export type RoleFormField = 'name' | 'username' | 'email' | 'staffCode' | 'password' | 'attendancePin'

/** Body for POST/PATCH /ops/staff. `currentPassword` is added by the caller when `sensitive` is true. */
export type StaffChanges = {
  name?: string
  username?: string
  email?: string
  role?: StaffRole
  active?: boolean
  locationIds?: number[]
  staffCode?: string
  password?: string
  /** 4-6 digits to set, null to clear. */
  attendancePin?: string | null
}

export type RoleFormResult = {
  /** Fields to send: everything for a new user, only what changed for an existing one. */
  changes: StaffChanges
  /**
   * Login ID, role or password change, deactivation, or a new account: needs your password and signs them out.
   * An attendance PIN change also needs your password but keeps their sessions.
   */
  sensitive: boolean
  problems: Partial<Record<RoleFormField, string>>
}

/** Same rule as the API and the login form: 3-64 of a-z 0-9 . _ - @, stored lowercase. */
const LOGIN_ID = /^[a-z0-9._@-]{3,64}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PIN = /^\d{4,6}$/
/** Same rule as the API: two digits, 01 to 99. */
const STAFF_CODE = /^(0[1-9]|[1-9]\d)$/
/** Roles that mark attendance and so can have a kiosk PIN. */
export const hasPinRole = (role: StaffRole) => role === 'STAFF' || role === 'STORE_STAFF'

export const emptyRoleForm = (): RoleFormValues => ({
  name: '',
  username: '',
  email: '',
  role: 'STAFF',
  active: true,
  locationIds: [],
  staffCode: '',
  password: '',
  attendancePin: '',
  clearAttendancePin: false,
})

export const roleFormFrom = (s: Staff): RoleFormValues => ({
  name: s.name,
  username: s.username,
  email: s.email ?? '',
  role: s.role,
  active: s.active,
  locationIds: s.locations.map((l) => l.id),
  staffCode: s.staffCode ?? '',
  password: '',
  attendancePin: '',
  clearAttendancePin: false,
})

const sameIds = (a: number[], b: number[]) => {
  const set = new Set(a)
  return set.size === new Set(b).size && b.every((id) => set.has(id))
}

/** Validates the form and works out what to send. `original` is undefined for a new user. */
export function diffRoleForm(original: Staff | undefined, values: RoleFormValues): RoleFormResult {
  const name = values.name.trim()
  const username = values.username.trim().toLowerCase()
  const email = values.email.trim().toLowerCase()
  const locationIds = [...new Set(values.locationIds)]
  const staffCode = values.staffCode.trim()

  const problems: RoleFormResult['problems'] = {}
  if (!name) problems.name = 'Enter a name'
  else if (name.length > 80) problems.name = 'Name must be at most 80 characters'
  if (!LOGIN_ID.test(username)) problems.username = 'Login ID must be 3-64 letters, digits or . _ - @'
  if (email && (!EMAIL.test(email) || email.length > 200)) problems.email = 'Enter a valid email or leave it empty'
  if (staffCode && !STAFF_CODE.test(staffCode)) problems.staffCode = 'Staff code is 2 digits, 01 to 99'
  else if (!staffCode && original?.staffCode) problems.staffCode = 'Enter a 2-digit staff code'
  if (!original && !values.password) problems.password = 'Set a password for the new user'
  else if (values.password && values.password.length < 6) problems.password = 'Password must be at least 6 characters'
  else if (values.password.length > 200) problems.password = 'Password must be at most 200 characters'
  if (values.attendancePin && !PIN.test(values.attendancePin)) problems.attendancePin = 'PIN must be 4 to 6 digits'
  else if ((values.attendancePin || values.clearAttendancePin) && !hasPinRole(values.role)) {
    problems.attendancePin = 'Only staff and store staff have an attendance PIN'
  }

  if (!original) {
    return {
      changes: { name, username, email, role: values.role, active: values.active, locationIds, ...(staffCode && { staffCode }), password: values.password },
      sensitive: true,
      problems,
    }
  }

  const changes: StaffChanges = {}
  if (name !== original.name) changes.name = name
  if (username !== original.username) changes.username = username
  if (email !== (original.email ?? '')) changes.email = email
  if (values.role !== original.role) changes.role = values.role
  if (values.active !== original.active) changes.active = values.active
  if (!sameIds(locationIds, original.locations.map((l) => l.id))) changes.locationIds = locationIds
  if (staffCode && staffCode !== (original.staffCode ?? '')) changes.staffCode = staffCode
  if (values.password) changes.password = values.password
  if (values.attendancePin) changes.attendancePin = values.attendancePin
  else if (values.clearAttendancePin && original.hasAttendancePin) changes.attendancePin = null
  const sensitive =
    changes.username !== undefined ||
    changes.role !== undefined ||
    changes.password !== undefined ||
    changes.active === false ||
    changes.attendancePin !== undefined
  return { changes, sensitive, problems }
}

const PASSWORD_CHARS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** Random password from unambiguous letters and digits (no 0/O, 1/l/I), using the browser's CSPRNG. */
export function generatePassword(length = 10) {
  const out: string[] = []
  const bytes = new Uint8Array(1)
  // Rejection sampling keeps every character equally likely.
  const limit = 256 - (256 % PASSWORD_CHARS.length)
  while (out.length < length) {
    crypto.getRandomValues(bytes)
    if (bytes[0] < limit) out.push(PASSWORD_CHARS[bytes[0] % PASSWORD_CHARS.length])
  }
  return out.join('')
}
