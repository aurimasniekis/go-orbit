import { describe, expect, it } from 'vitest'
import { activeDate, findDatePhrases, formatWhen, itemTimes } from './dates'

// Sunday 15 Nov 2026, 10:00 local time. Expectations are built with local
// Date constructors, so the suite passes in any timezone.
const NOW = new Date(2026, 10, 15, 10, 0)
const local = (m: number, d: number, h = 0, min = 0, y = 2026) => new Date(y, m - 1, d, h, min)

describe('findDatePhrases', () => {
  const cases: [string, string, Date, boolean][] = [
    ['Call mom tomorrow 9am', 'tomorrow 9am', local(11, 16, 9), false],
    ['Standup fri 14:00', 'fri 14:00', local(11, 20, 14), false],
    ['Check oven in 2 hours', 'in 2 hours', local(11, 15, 12), false],
    ['Dentist 12 nov', '12 nov', local(11, 12, 0, 0, 2027), true],
    ['Pay rent 1 dec', '1 dec', local(12, 1), true],
    ['Water plants today', 'today', local(11, 15), true],
    ['Movie tonight', 'tonight', local(11, 15, 22), false],
    ['Taxes by friday', 'friday', local(11, 20), true],
  ]
  for (const [text, phrase, at, allDay] of cases) {
    it(text, () => {
      const [p, ...rest] = findDatePhrases(text, NOW)
      expect(rest).toEqual([])
      expect(p?.text).toBe(phrase)
      expect(text.slice(p!.start, p!.end)).toBe(phrase)
      expect(p?.at.getTime()).toBe(at.getTime())
      expect(p?.allDay).toBe(allDay)
      expect(p?.role).toBe('due')
    })
  }

  it('reads ranges and "from" as a start', () => {
    const [range] = findDatePhrases('Workshop fri 14:00-15:00', NOW)
    expect(range?.role).toBe('start')
    expect(range?.at.getTime()).toBe(local(11, 20, 14).getTime())
    expect(range?.endAt?.getTime()).toBe(local(11, 20, 15).getTime())
    expect(findDatePhrases('Holiday from monday', NOW)[0]?.role).toBe('start')
  })

  it('ignores plain words and phrases outside the title line', () => {
    expect(findDatePhrases('Buy sun cream', NOW)).toEqual([])
    expect(findDatePhrases('Call now', NOW)).toEqual([])
    expect(findDatePhrases('Read chapter 12', NOW)).toEqual([])
    expect(findDatePhrases('Notes\nmeeting tomorrow 9am', NOW)).toEqual([])
    expect(findDatePhrases('Trip on sat', NOW)[0]?.at.getTime()).toBe(local(11, 21).getTime())
  })

  it('skips phrases inside tokens and code', () => {
    const text = 'See https://x.io/2026-11-12 `tomorrow`'
    expect(findDatePhrases(text, NOW, [{ from: 4, to: 27 }, { from: 28, to: 38 }])).toEqual([])
  })
})

describe('activeDate', () => {
  it('keeps a dismissed phrase dismissed and falls through to the next', () => {
    const ps = findDatePhrases('Call tomorrow 9am or fri 14:00', NOW)
    expect(ps.map((p) => p.key)).toEqual(['tomorrow 9am', 'fri 14:00'])
    expect(activeDate(ps, [])?.key).toBe('tomorrow 9am')
    expect(activeDate(ps, ['tomorrow 9am'])?.key).toBe('fri 14:00')
    expect(activeDate(ps, ['tomorrow 9am', 'fri 14:00'])).toBeUndefined()
    // The same phrase typed with other spacing or case is the same phrase.
    expect(activeDate(findDatePhrases('Call Tomorrow  9am', NOW), ['tomorrow 9am'])).toBeUndefined()
  })
})

describe('itemTimes', () => {
  it('sends structured UTC times', () => {
    const [p] = findDatePhrases('Call tomorrow 9am', NOW)
    expect(itemTimes(p)).toEqual({ due_at: local(11, 16, 9).toISOString() })
    expect(itemTimes(p, 'start')).toEqual({ start_at: local(11, 16, 9).toISOString() })
    const [d] = findDatePhrases('Dentist 12 nov', NOW)
    expect(itemTimes(d)).toEqual({ due_at: local(11, 12, 0, 0, 2027).toISOString(), all_day: true })
    const [r] = findDatePhrases('Workshop fri 14:00-15:00', NOW)
    expect(itemTimes(r)).toEqual({ start_at: local(11, 20, 14).toISOString(), end_at: local(11, 20, 15).toISOString() })
    expect(itemTimes(undefined)).toEqual({})
  })
})

describe('formatWhen', () => {
  it('uses the 24-hour wording from DESIGN.md', () => {
    expect(formatWhen(local(11, 15, 14), false, NOW)).toBe('Today 14:00')
    expect(formatWhen(local(11, 16), true, NOW)).toBe('Tomorrow')
    expect(formatWhen(local(11, 21, 9), false, NOW)).toBe('Sat 9:00')
    expect(formatWhen(local(11, 12, 0, 0, 2027), true, NOW)).toBe('12 Nov 2027')
    expect(formatWhen(local(12, 1), true, NOW)).toBe('1 Dec')
    expect(formatWhen(local(11, 20, 14), false, NOW, local(11, 20, 15, 30))).toBe('Fri 14:00–15:30')
  })
})
