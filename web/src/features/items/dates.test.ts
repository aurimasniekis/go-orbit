import { describe, expect, it } from 'vitest'
import { dayDiff, dueBucket, formatAge, formatDay, formatRange, formatRelative, formatTime, formatWhen, fromLocalInput, isOverdue, toLocalInput } from './dates'

// Local times (the browser's zone), so the wording is checked the way people read it.
const now = new Date(2026, 10, 15, 9, 0) // Sun 15 Nov 2026 9:00
const at = (d: number, h = 0, m = 0, month = 10, y = 2026) => new Date(y, month, d, h, m)

describe('date wording', () => {
  it('formatTime is 24-hour without a leading zero', () => {
    expect(formatTime(at(15, 9, 5))).toBe('9:05')
    expect(formatTime(at(15, 14, 0))).toBe('14:00')
    expect(formatTime(at(15, 0, 30))).toBe('0:30')
  })

  it.each([
    [at(15, 14), 'Today 14:00'],
    [at(16, 9), 'Tomorrow 9:00'],
    [at(14, 18, 30), 'Yesterday 18:30'],
    [at(21, 9), 'Sat 9:00'],
    [at(12, 9), 'Thu 9:00'],
    [at(22, 9), '22 Nov'],
    [at(2, 9, 0, 0, 2027), '2 Jan 2027'],
  ])('formatWhen(%s) = %s', (d, want) => {
    expect(formatWhen(d, { now })).toBe(want)
  })

  it('all-day dates drop the time', () => {
    expect(formatWhen(at(16), { now, allDay: true })).toBe('Tomorrow')
    expect(formatWhen(at(15), { now, allDay: true })).toBe('Today')
  })

  it('formatDay and dayDiff count calendar days, not 24-hour spans', () => {
    expect(dayDiff(at(16, 0, 5), at(15, 23, 55))).toBe(1)
    expect(formatDay(at(16, 0, 5), at(15, 23, 55))).toBe('Tomorrow')
  })

  it('formatRange shows a same-day span compactly', () => {
    expect(formatRange(at(15, 14).toISOString(), at(15, 15, 30).toISOString(), { now })).toBe('Today 14:00–15:30')
    expect(formatRange(at(15, 14).toISOString(), at(17, 10).toISOString(), { now })).toBe('Today 14:00 – Tue 10:00')
    expect(formatRange(at(15, 14).toISOString(), null, { now })).toBe('Today 14:00')
    // More than a week away the start time stays (it used to read "17 Dec–22:00").
    expect(formatRange(at(17, 20, 0, 11).toISOString(), at(17, 22, 0, 11).toISOString(), { now })).toBe('17 Dec 20:00–22:00')
    expect(formatRange(at(17, 0, 0, 11).toISOString(), at(17, 23, 0, 11).toISOString(), { now, allDay: true })).toBe('17 Dec')
  })

  it('formatAge is compact for the time column', () => {
    expect(formatAge(new Date(now.getTime() - 20_000), now)).toBe('now')
    expect(formatAge(new Date(now.getTime() - 12 * 60_000), now)).toBe('12m')
    expect(formatAge(at(15, 6), now)).toBe('3h')
    expect(formatAge(at(14, 20), now)).toBe('Yesterday')
    expect(formatAge(at(1, 20), now)).toBe('1 Nov')
  })

  it('formatRelative reads naturally for tooltips', () => {
    expect(formatRelative(new Date(now.getTime() + 3 * 3600_000), now)).toBe('in 3 hours')
    expect(formatRelative(at(14, 9), now)).toBe('yesterday')
    expect(formatRelative(at(1, 9), now)).toBe('2 weeks ago')
  })

  it('isOverdue and dueBucket', () => {
    expect(isOverdue(at(15, 8).toISOString(), { now })).toBe(true)
    expect(isOverdue(at(15, 10).toISOString(), { now })).toBe(false)
    expect(isOverdue(at(15).toISOString(), { now, allDay: true })).toBe(false)
    expect(isOverdue(at(14).toISOString(), { now, allDay: true })).toBe(true)
    expect(dueBucket(at(15, 8).toISOString(), { now })).toBe('overdue')
    expect(dueBucket(at(15, 18).toISOString(), { now })).toBe('today')
    expect(dueBucket(at(20, 9).toISOString(), { now })).toBe('week')
    expect(dueBucket(at(30, 9).toISOString(), { now })).toBe('later')
    expect(dueBucket(null, { now })).toBe('none')
  })

  it('local input values round-trip', () => {
    const iso = at(16, 9, 30).toISOString()
    expect(toLocalInput(iso)).toBe('2026-11-16T09:30')
    expect(toLocalInput(iso, true)).toBe('2026-11-16')
    expect(fromLocalInput('2026-11-16T09:30')).toBe(iso)
    expect(fromLocalInput('2026-11-16')).toBe(at(16).toISOString())
    expect(fromLocalInput('nope')).toBeNull()
  })
})
