import { describe, expect, it } from 'vitest'
import { makeItem } from '@/features/items/test-fixtures'
import { addDays, dayKey, dayLabel, navOrder, relativeDay, timelineDays } from './timeline'

const item = (id: string, over = {}) => makeItem({ id, title: id, ...over })
const shape = (r: ReturnType<typeof timelineDays>) => r.days.map((d) => [d.key, d.entries.map((e) => `${e.item.id}:${e.kind}${e.time ? '@' + e.time : ''}`)])

describe('timelineDays', () => {
  it('buckets by the local day, across midnight and timezones', () => {
    const late = item('late', { due_at: '2026-11-14T23:30:00Z' })
    expect(shape(timelineDays([late], { field: 'auto', timeZone: 'Europe/Vilnius' }))).toEqual([['2026-11-15', ['late:point@01:30']]])
    expect(shape(timelineDays([late], { field: 'auto', timeZone: 'America/New_York' }))).toEqual([['2026-11-14', ['late:point@18:30']]])
    expect(shape(timelineDays([late], { field: 'auto', timeZone: 'Asia/Tokyo' }))).toEqual([['2026-11-15', ['late:point@08:30']]])
  })

  it('places by start, else due; the date field option chooses', () => {
    const both = item('both', { start_at: '2026-11-16T08:00:00Z', due_at: '2026-11-20T08:00:00Z' })
    const due = item('due', { due_at: '2026-11-17T10:00:00Z' })
    const none = item('none')
    const auto = timelineDays([both, due, none], { field: 'auto', timeZone: 'UTC' })
    expect(shape(auto)).toEqual([
      ['2026-11-16', ['both:point@08:00']],
      ['2026-11-17', ['due:point@10:00']],
    ])
    expect(auto.undated.map((i) => i.id)).toEqual(['none'])
    const byDue = timelineDays([both, due], { field: 'due_at', timeZone: 'UTC' })
    expect(byDue.days.map((d) => d.key)).toEqual(['2026-11-17', '2026-11-20'])
    expect(timelineDays([due], { field: 'start_at', timeZone: 'UTC' }).undated).toHaveLength(1)
  })

  it('draws a multi-day span on every day it covers', () => {
    const hotel = item('hotel', { start_at: '2026-11-11T15:00:00Z', end_at: '2026-11-15T10:00:00Z' })
    const r = timelineDays([hotel], { field: 'auto', timeZone: 'UTC' })
    expect(shape(r)).toEqual([
      ['2026-11-11', ['hotel:start@15:00']],
      ['2026-11-12', ['hotel:middle']],
      ['2026-11-13', ['hotel:middle']],
      ['2026-11-14', ['hotel:middle']],
      ['2026-11-15', ['hotel:end@10:00']],
    ])
    expect(r.days[2]!.entries[0]).toMatchObject({ day: 3, days: 5 })
    // Keyboard order lists the span once.
    expect(navOrder(r).map((i) => i.id)).toEqual(['hotel'])
  })

  it('a span within one day is a point; an all-day span ending at midnight ends the day before', () => {
    const meeting = item('m', { start_at: '2026-11-11T09:00:00Z', end_at: '2026-11-11T10:00:00Z' })
    expect(shape(timelineDays([meeting], { field: 'auto', timeZone: 'UTC' }))).toEqual([['2026-11-11', ['m:point@09:00']]])
    const trip = item('t', { all_day: true, start_at: '2026-11-11T00:00:00Z', end_at: '2026-11-13T00:00:00Z' })
    expect(shape(timelineDays([trip], { field: 'auto', timeZone: 'UTC' }))).toEqual([
      ['2026-11-11', ['t:start']],
      ['2026-11-12', ['t:end']],
    ])
  })

  it('orders carried-over bars, then all-day, then by time', () => {
    const r = timelineDays(
      [
        item('late', { start_at: '2026-11-12T18:00:00Z' }),
        item('early', { start_at: '2026-11-12T07:00:00Z' }),
        item('allday', { start_at: '2026-11-12T00:00:00Z', all_day: true }),
        item('span', { start_at: '2026-11-11T12:00:00Z', end_at: '2026-11-13T12:00:00Z' }),
      ],
      { field: 'auto', timeZone: 'UTC' },
    )
    expect(r.days.find((d) => d.key === '2026-11-12')!.entries.map((e) => e.item.id)).toEqual(['span', 'allday', 'early', 'late'])
  })

  it('adds today inside the range so the Now marker has a place', () => {
    const r = timelineDays([item('a', { due_at: '2026-11-10T10:00:00Z' }), item('b', { due_at: '2026-11-20T10:00:00Z' })], {
      field: 'auto',
      timeZone: 'UTC',
      now: new Date('2026-11-15T09:00:00Z'),
    })
    expect(r.days.map((d) => [d.key, d.entries.length])).toEqual([
      ['2026-11-10', 1],
      ['2026-11-15', 0],
      ['2026-11-20', 1],
    ])
  })
})

describe('day helpers', () => {
  it('formats and steps days', () => {
    expect(dayKey(new Date('2026-12-12T10:00:00Z'), 'UTC')).toBe('2026-12-12')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30')
    expect(dayLabel('2026-12-12', '2026-11-15')).toBe('Sat 12 Dec')
    expect(dayLabel('2027-01-02', '2026-11-15')).toBe('Sat 2 Jan 2027')
    expect([relativeDay('2026-11-15', '2026-11-15'), relativeDay('2026-11-16', '2026-11-15'), relativeDay('2026-11-14', '2026-11-15'), relativeDay('2026-11-18', '2026-11-15')]).toEqual([
      'Today',
      'Tomorrow',
      'Yesterday',
      '',
    ])
  })
})
