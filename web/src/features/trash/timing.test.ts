import { describe, expect, it } from 'vitest'
import { deletedAgo, goneIn, trashTiming } from './timing'

const now = new Date('2026-12-09T12:00:00Z')

describe('trash timing', () => {
  it('says how long ago an item was deleted', () => {
    expect(deletedAgo('2026-12-09T08:00:00Z', now)).toBe('today')
    expect(deletedAgo('2026-12-08T11:00:00Z', now)).toBe('1 day ago')
    expect(deletedAgo('2026-11-29T12:00:00Z', now)).toBe('10 days ago')
  })

  it('says when it is gone, rounding up', () => {
    expect(goneIn('2026-12-12T12:00:00Z', now)).toBe('in 3 days')
    expect(goneIn('2026-12-10T13:00:00Z', now)).toBe('in 2 days')
    expect(goneIn('2026-12-10T12:00:00Z', now)).toBe('in 1 day')
    expect(goneIn('2026-12-09T20:00:00Z', now)).toBe('within a day')
    expect(goneIn('2026-12-09T11:00:00Z', now)).toBe('any moment')
  })

  it('joins both', () => {
    expect(trashTiming({ trashed_at: '2026-11-29T12:00:00Z', purge_at: '2026-12-29T12:00:00Z' }, now)).toBe('Deleted 10 days ago, gone in 20 days')
  })
})
