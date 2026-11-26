import { describe, expect, it } from 'vitest'
import type { Staff } from './ops.ts'
import { diffRoleForm, emptyRoleForm, generatePassword, roleFormFrom } from './roles.ts'

const owner: Staff = {
  id: 7,
  name: 'Asha',
  username: 'asha',
  email: null,
  deletedAt: null,
  role: 'OWNER',
  staffCode: '03',
  active: true,
  createdAt: '2026-01-01T00:00:00Z',
  lastLoginAt: null,
  lastLoginApp: null,
  lastSeenAt: null,
  hasAttendancePin: false,
  locations: [{ id: 1, name: 'Kochi', code: 'KOC' }, { id: 2, name: 'Thrissur', code: 'TCR' }],
}

describe('diffRoleForm', () => {
  it('sends nothing when nothing changed', () => {
    const values = roleFormFrom(owner)
    expect(diffRoleForm(owner, { ...values, locationIds: [2, 1] })).toEqual({ changes: {}, sensitive: false, problems: {} })
  })

  it('sends only changed fields; name, email and shops are not sensitive', () => {
    const r = diffRoleForm(owner, { ...roleFormFrom(owner), name: ' Asha K ', email: 'A@B.in', locationIds: [1] })
    expect(r.changes).toEqual({ name: 'Asha K', email: 'a@b.in', locationIds: [1] })
    expect(r.sensitive).toBe(false)
  })

  it('marks login ID, role, password and deactivation as sensitive, but not activation', () => {
    const base = roleFormFrom(owner)
    expect(diffRoleForm(owner, { ...base, username: 'Asha.K' })).toMatchObject({ changes: { username: 'asha.k' }, sensitive: true })
    expect(diffRoleForm(owner, { ...base, role: 'STAFF' }).sensitive).toBe(true)
    expect(diffRoleForm(owner, { ...base, password: 'secret1' })).toMatchObject({ changes: { password: 'secret1' }, sensitive: true })
    expect(diffRoleForm(owner, { ...base, active: false }).sensitive).toBe(true)
    expect(diffRoleForm({ ...owner, active: false }, { ...base, active: true }).sensitive).toBe(false)
  })

  it('validates login ID, email and password', () => {
    const base = roleFormFrom(owner)
    const r = diffRoleForm(owner, { ...base, name: ' ', username: 'a b', email: 'nope', password: '12345' })
    expect(Object.keys(r.problems).sort()).toEqual(['email', 'name', 'password', 'username'])
    expect(diffRoleForm(undefined, { ...emptyRoleForm(), name: 'New', username: 'new-user' }).problems).toEqual({
      password: 'Set a password for the new user',
    })
  })

  it('sends every field for a new user', () => {
    const r = diffRoleForm(undefined, { ...emptyRoleForm(), name: 'New', username: 'NEW', password: 'secret1', locationIds: [3, 3] })
    expect(r).toEqual({
      changes: { name: 'New', username: 'new', email: '', role: 'STAFF', active: true, locationIds: [3], password: 'secret1' },
      sensitive: true,
      problems: {},
    })
  })
})

describe('generatePassword', () => {
  it('makes 10 unambiguous characters', () => {
    const p = generatePassword()
    expect(p).toMatch(/^[a-km-np-zA-HJ-NP-Z2-9]{10}$/)
    expect(generatePassword()).not.toBe(p)
  })
})

describe('diffRoleForm attendance PIN', () => {
  const staff: Staff = { ...owner, role: 'STAFF', hasAttendancePin: true }

  it('sends a new PIN or a clear, and both need your password', () => {
    const values = roleFormFrom(staff)
    expect(diffRoleForm(staff, { ...values, attendancePin: '2468' })).toEqual({ changes: { attendancePin: '2468' }, sensitive: true, problems: {} })
    expect(diffRoleForm(staff, { ...values, clearAttendancePin: true })).toEqual({ changes: { attendancePin: null }, sensitive: true, problems: {} })
    expect(diffRoleForm({ ...staff, hasAttendancePin: false }, { ...values, clearAttendancePin: true }).changes).toEqual({})
  })

  it('rejects bad PINs and PINs for owners', () => {
    expect(diffRoleForm(staff, { ...roleFormFrom(staff), attendancePin: '12' }).problems.attendancePin).toBe('PIN must be 4 to 6 digits')
    expect(diffRoleForm(owner, { ...roleFormFrom(owner), attendancePin: '1234' }).problems.attendancePin).toBe(
      'Only staff and store staff have an attendance PIN',
    )
  })
})

describe('diffRoleForm staff code', () => {
  const values = roleFormFrom(owner)

  it('sends a changed code and is not sensitive', () => {
    expect(diffRoleForm(owner, { ...values, staffCode: '07' })).toEqual({ changes: { staffCode: '07' }, sensitive: false, problems: {} })
  })

  it('rejects codes outside 01-99 and a cleared code', () => {
    for (const code of ['00', '7', '100', 'ab']) {
      expect(diffRoleForm(owner, { ...values, staffCode: code }).problems.staffCode).toBe('Staff code is 2 digits, 01 to 99')
    }
    expect(diffRoleForm(owner, { ...values, staffCode: '' }).problems.staffCode).toBe('Enter a 2-digit staff code')
  })

  it('leaves the code out of a new user when empty, so the next free one is taken', () => {
    const base = { ...emptyRoleForm(), name: 'Rahul', username: 'rahul', password: 'secret1' }
    expect(diffRoleForm(undefined, base).changes.staffCode).toBeUndefined()
    expect(diffRoleForm(undefined, { ...base, staffCode: '12' }).changes.staffCode).toBe('12')
  })
})
