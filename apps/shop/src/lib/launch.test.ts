import { describe, expect, it } from 'vitest'
import { LAUNCH_AT, launchDay, launchDayShort, timeToLaunch } from './launch.ts'

describe('timeToLaunch', () => {
  it('launches at midnight IST on 15 December 2026', () => {
    expect(new Date(LAUNCH_AT).toISOString()).toBe('2026-12-14T18:30:00.000Z')
    expect(launchDay(LAUNCH_AT)).toBe('15 December')
    expect(launchDayShort(LAUNCH_AT)).toBe('15 Dec')
  })

  it('counts down to an admin-set launch time', () => {
    expect(timeToLaunch(Date.UTC(2026, 11, 20), Date.UTC(2026, 11, 21))).toEqual({ days: 1, hours: 0, minutes: 0 })
  })

  it('splits the time left into days, hours and minutes', () => {
    expect(timeToLaunch(LAUNCH_AT - (2 * 1440 + 3 * 60 + 4) * 60_000)).toEqual({ days: 2, hours: 3, minutes: 4 })
  })

  it('rounds part of a minute up so it never shows zero early', () => {
    expect(timeToLaunch(LAUNCH_AT - 1_000)).toEqual({ days: 0, hours: 0, minutes: 1 })
  })

  it('returns null at and after launch', () => {
    expect(timeToLaunch(LAUNCH_AT)).toBeNull()
    expect(timeToLaunch(LAUNCH_AT + 60_000)).toBeNull()
  })
})
