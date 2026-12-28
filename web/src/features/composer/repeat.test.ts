import { describe, expect, it } from 'vitest'
import { analyse, buildCreateInput } from './create'
import { findRepeatPhrases } from './repeat'

// Sunday 15 Nov 2026, 10:00 local time (as dates.test.ts).
const NOW = new Date(2026, 10, 15, 10, 0)
const local = (m: number, d: number, h = 0, min = 0) => new Date(2026, m - 1, d, h, min).toISOString()

const build = (text: string, o: Parameters<typeof buildCreateInput>[1] = { now: NOW }) => {
  const r = buildCreateInput(text, o)
  if (!r.ok) throw new Error(r.error)
  return r.input
}
const rule = (every: number, unit: string, basis = 'schedule', weekdays: string[] = []) => ({ every, unit, basis, weekdays, until: null })

describe('findRepeatPhrases', () => {
  const found: [string, string, number, string, string[], boolean][] = [
    ['Water the plants every 7 days after done', 'every 7 days after done', 7, 'day', [], true],
    ['Water plants every 2 weeks', 'every 2 weeks', 2, 'week', [], false],
    ['Pay rent every month', 'every month', 1, 'month', [], false],
    ['Bins every mon', 'every mon', 1, 'week', ['mon'], false],
    ['Gym Every Thursday, Tue and sun', 'Every Thursday, Tue and sun', 1, 'week', ['tue', 'thu', 'sun'], false],
    ['Stretch every 3 hours after done', 'every 3 hours after done', 3, 'hour', [], true],
    ['Backup (every year)', 'every year', 1, 'year', [], false],
  ]
  for (const [text, phrase, every, unit, weekdays, afterDone] of found) {
    it(text, () => {
      const [p, ...rest] = findRepeatPhrases(text)
      expect(rest).toEqual([])
      expect(p).toMatchObject({ text: phrase, every, unit, weekdays, afterDone })
      expect(text.slice(p!.start, p!.end)).toBe(phrase)
    })
  }

  const ordinary = [
    'Check every document',
    'Thank everyone every single time',
    'Buy every days of the calendar',
    'Read "every day" by Levithan',
    'Order everyday plates',
    'Every day-care form signed',
    "Collect every week's receipts",
    'Every monument in town',
    'Every 0 days',
    'Every 400 days',
    'Call every 2 hours',
    'Title\nrun every day',
    'Run `every day` in cron',
  ]
  for (const text of ordinary) {
    it(`leaves ${JSON.stringify(text)} alone`, () => expect(analyse(text, NOW).repeat).toBeUndefined())
  }
})

describe('buildCreateInput with "every"', () => {
  it('reads the example in one line: completion_time, 7 days', () => {
    expect(build('Water the plants every 7 days after done')).toEqual({
      title: 'Water the plants every 7 days after done',
      repeat: rule(7, 'day', 'completion_time'),
      due_at: local(11, 22, 10),
    })
  })

  it('starts today without a date, or on the first named day', () => {
    expect(build('Stretch every day')).toMatchObject({ repeat: rule(1, 'day'), due_at: local(11, 15), all_day: true })
    expect(build('Bins every mon')).toMatchObject({ repeat: rule(1, 'week', 'schedule', ['mon']), due_at: local(11, 16), all_day: true })
    // A time only: the day is the pattern's, not the date reader's.
    expect(build('Standup every mon and wed 9:00')).toMatchObject({ due_at: local(11, 16, 9) })
    expect(build('Standup every mon 9:00').all_day).toBeUndefined()
  })

  it('takes the date phrase beside it', () => {
    expect(build('Pay rent every month 1 dec')).toMatchObject({ repeat: rule(1, 'month'), due_at: local(12, 1), all_day: true })
    expect(build('Water plants tomorrow 8:00 every 3 days')).toMatchObject({ repeat: rule(3, 'day'), due_at: local(11, 16, 8) })
  })

  it('counts an all-day "after done" from the day, not the moment', () => {
    expect(build('Change filter tomorrow every 3 months after done')).toMatchObject({ repeat: rule(3, 'month', 'completion_date'), all_day: true })
  })

  it('uses the basis chosen on the chip', () => {
    const o = { now: NOW, repeatBases: { 'every 2 weeks': 'completion_date' as const } }
    expect(build('Haircut every 2 weeks', o)).toMatchObject({ repeat: rule(2, 'week', 'completion_date'), due_at: local(11, 15), all_day: true })
  })

  it('a dismissed phrase is plain text, dates inside it included', () => {
    expect(build('Bins every mon', { now: NOW, dismissedDates: ['every mon'] })).toEqual({ title: 'Bins every mon' })
    expect(build('Read every day poem', { now: NOW, dismissedDates: ['every day'] })).toEqual({ title: 'Read every day poem' })
    // Another date on the line still counts.
    expect(build('Read every day poem tomorrow', { now: NOW, dismissedDates: ['every day'] })).toMatchObject({ due_at: local(11, 16) })
    expect(build('Read every day poem tomorrow', { now: NOW, dismissedDates: ['every day'] }).repeat).toBeUndefined()
  })

  it('ends the series on the "until" day, which is never the first date', () => {
    expect(build('Stretch every day until friday')).toMatchObject({ repeat: { ...rule(1, 'day'), until: '2026-11-20' }, due_at: local(11, 15) })
    expect(build('Standup every mon 9:00 until 9 dec')).toMatchObject({ repeat: { until: '2026-12-09' }, due_at: local(11, 16, 9) })
    expect(build('Gym until 9 dec every week tomorrow')).toMatchObject({ repeat: { until: '2026-12-09' }, due_at: local(11, 16) })
    expect(analyse('Stretch every day until further notice', NOW).until).toBeUndefined()
    // Turned down, it is an ordinary date again, which the chip shows.
    expect(build('Read every day until friday', { now: NOW, dismissedDates: ['every day'] })).toMatchObject({ due_at: local(11, 20) })
  })

  it('reads "after done" after a time or a day', () => {
    expect(build('Water plants every 7 days 9:00 after done')).toMatchObject({ repeat: rule(7, 'day', 'completion_time'), due_at: local(11, 16, 9) })
    expect(build('Water plants every 2 weeks tomorrow after done')).toMatchObject({ repeat: rule(2, 'week', 'completion_date') })
    expect(build('Check every week what is left after done')).toMatchObject({ repeat: rule(1, 'week') })
  })

  it('keeps weekdays weekly when "after done" is written', () => {
    for (const text of ['Gym every mon 9:00 after done', 'Gym every mon after done 9:00']) {
      expect(build(text), text).toMatchObject({ repeat: rule(1, 'week', 'schedule', ['mon']), due_at: local(11, 16, 9) })
    }
    for (const o of [{ now: NOW, kind: 'note' as const }, { now: NOW, repeats: false }]) {
      for (const text of ['Bins every mon after done', 'Bins every mon 9:00 after done']) {
        expect(build(text, o).due_at, text).toBeUndefined()
      }
    }
  })

  it('leaves a time after "until" to the items', () => {
    expect(build('Stretch every day until friday at 9:00')).toMatchObject({ repeat: { until: '2026-11-20' }, due_at: local(11, 16, 9) })
    expect(build('Stretch every day until 31 dec 18:00')).toMatchObject({ repeat: { until: '2026-12-31' }, due_at: local(11, 15, 18) })
    expect(build('Stretch every day until 31 dec 18:00').all_day).toBeUndefined()
  })

  it('drops a time range after "until", spaces or not', () => {
    for (const range of ['9:00-10:00', '9:00 - 10:00', '9:00 – 10:00', '9:00 to 10:00']) {
      const out = build(`Stretch every day until friday ${range}`)
      expect(out, range).toMatchObject({ repeat: { until: '2026-11-20' }, due_at: local(11, 15) })
      expect(out.all_day, range).toBe(true)
    }
  })

  it('drops a range whose start hour follows a date ending in a number or month', () => {
    for (const date of ['31 dec', '31st december', '31/12', '31 dec 2026']) {
      const out = build(`Stretch every day until ${date} 9 - 10:00`)
      expect(out, date).toMatchObject({ repeat: { until: '2026-12-31' }, due_at: local(11, 15) })
      expect(out.all_day, date).toBe(true)
    }
    // No number after the month here, so the time is a single one.
    expect(build('Stretch every day until 9 dec - 9:00')).toMatchObject({ repeat: { until: '2026-12-09' }, due_at: local(11, 16, 9) })
  })

  it('keeps a single time after a dash', () => {
    expect(build('Stretch every day until friday - 9:00')).toMatchObject({ repeat: { until: '2026-11-20' }, due_at: local(11, 16, 9) })
  })

  it('reads "until" over several spaces, and "after done" after it', () => {
    expect(build('Stretch every day until  friday')).toMatchObject({ repeat: { until: '2026-11-20' }, due_at: local(11, 15) })
    for (const text of ['Water every 7 days until 31 dec after done', 'Water every 7 days until friday after done']) {
      expect(build(text).repeat, text).toMatchObject({ basis: 'completion_time' })
    }
  })

  it('a note and quick capture make no date from the words', () => {
    for (const o of [{ now: NOW, kind: 'note' as const }, { now: NOW, repeats: false }]) {
      for (const text of ['Bins every mon', 'Bins every mon 9:00', 'Bins every mon until friday', 'Bins every mon until friday at 9:00']) {
        const input = build(text, o)
        expect(input.due_at, text).toBeUndefined()
        expect(input.repeat, text).toBeUndefined()
      }
    }
  })

  it('a note and quick capture read no repeat', () => {
    expect(build('Poem for every day', { now: NOW, kind: 'note' })).toEqual({ title: 'Poem for every day', kind: 'note' })
    expect(build('Bins every mon', { now: NOW, repeats: false }).repeat).toBeUndefined()
  })
})
