import { describe, expect, it } from 'vitest'
import { makeItem } from '../test-fixtures'
import type { Item } from '@/lib/api/types'
import { calendarBlocker, isSettling, readCalendar } from './calendar-api'

const link = { account_id: 'cal_1', provider: 'google', calendar_id: 'primary', calendar_name: 'Home', state: 'synced', last_synced_at: '2026-11-15T09:00:00Z', html_url: 'https://calendar.google.com/event?eid=abc' } as const

/** An item whose `calendar` is whatever an older or newer server sent (the generated type is stricter than the wire). */
const withRaw = (calendar: unknown) => makeItem({ calendar: calendar as Item['calendar'] })

describe('readCalendar', () => {
  it('is null for an item that is not on a calendar', () => {
    expect(readCalendar(makeItem())).toBeNull()
  })

  it('reads the promoted event', () => {
    const c = readCalendar(makeItem({ calendar: link }))!
    expect(c).toMatchObject({ account_id: 'cal_1', provider: 'google', calendar_name: 'Home', state: 'synced', html_url: link.html_url })
    expect(isSettling(c)).toBe(false)
  })

  it('carries the failure reason and treats pending and deleting as settling', () => {
    const failed = readCalendar(makeItem({ calendar: { ...link, state: 'error', error: 'The calendar refused the event' } }))!
    expect(failed.error).toBe('The calendar refused the event')
    expect(isSettling(readCalendar(makeItem({ calendar: { ...link, state: 'pending' } })))).toBe(true)
    expect(isSettling(readCalendar(makeItem({ calendar: { ...link, state: 'deleting' } })))).toBe(true)
    expect(isSettling(null)).toBe(false)
  })

  it('opens only https links and ignores shapes it does not know', () => {
    expect(readCalendar(withRaw({ ...link, html_url: 'javascript:alert(1)' }))!.html_url).toBeUndefined()
    expect(readCalendar(withRaw({ state: 'bogus', account_id: 'cal_1' }))).toBeNull()
    expect(readCalendar(withRaw('x'))).toBeNull()
  })
})

describe('calendarBlocker', () => {
  it('needs a start or due time', () => {
    expect(calendarBlocker(makeItem())).toBe('Needs a start or due time')
    expect(calendarBlocker(makeItem({ due_at: '2026-11-15T16:00:00Z' }))).toBeNull()
    expect(calendarBlocker(makeItem({ start_at: '2026-11-15T16:00:00Z' }))).toBeNull()
  })
})
