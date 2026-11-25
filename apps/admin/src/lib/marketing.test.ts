import { describe, expect, it } from 'vitest'
import { captionText, formatDay, groupByDay, istToday } from './marketing.ts'

describe('captionText', () => {
  it('drops markdown markers and puts the hashtags on their own paragraph', () => {
    expect(captionText('## Launch\n**We are live!** 🎉', '#BoonBaby #KeralaMoms')).toBe('Launch\nWe are live! 🎉\n\n#BoonBaby #KeralaMoms')
  })
  it('works without hashtags or without text', () => {
    expect(captionText('  Something soft is coming  ', null)).toBe('Something soft is coming')
    expect(captionText('', ' #BoonBaby ')).toBe('#BoonBaby')
  })
})

describe('groupByDay', () => {
  it('orders days and puts undated items last', () => {
    const groups = groupByDay([
      { id: 1, scheduledFor: '2026-12-10' },
      { id: 2, scheduledFor: null },
      { id: 3, scheduledFor: '2026-11-26' },
      { id: 4, scheduledFor: '2026-12-10' },
    ])
    expect(groups.map((g) => [g.day, g.items.map((i) => i.id)])).toEqual([
      ['2026-11-26', [3]],
      ['2026-12-10', [1, 4]],
      [null, [2]],
    ])
  })
})

describe('IST days', () => {
  it('rolls over at midnight in India, not UTC', () => {
    expect(istToday(new Date('2026-11-25T18:29:00Z'))).toBe('2026-11-25')
    expect(istToday(new Date('2026-11-25T18:30:00Z'))).toBe('2026-11-26')
  })
  it('formats a stored day without shifting it', () => {
    expect(formatDay('2026-12-10')).toMatch(/10 Dec/)
  })
})
