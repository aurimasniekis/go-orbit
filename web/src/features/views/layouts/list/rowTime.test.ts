import { describe, expect, it } from 'vitest'
import { makeItem } from '@/features/items/test-fixtures'
import { rowTime } from './ItemRow'

const now = new Date(2026, 10, 15, 11, 0)
const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).toISOString()

describe('rowTime', () => {
  it('shows the start, or the span, when scheduled', () => {
    expect(rowTime(makeItem({ start_at: at(21, 9) }), now)).toMatchObject({ kind: 'start', text: 'Sat 9:00' })
    const span = rowTime(makeItem({ start_at: at(15, 14), end_at: at(15, 15, 30), due_at: at(12, 9) }), now)
    expect(span.text).toContain('14:00')
    expect(span.overdue).toBe(false)
  })

  it('shows the due date when there is no start, flagged when overdue', () => {
    expect(rowTime(makeItem({ due_at: at(15, 18) }), now)).toMatchObject({ kind: 'due', text: 'Today 18:00', overdue: false })
    expect(rowTime(makeItem({ due_at: at(12, 12) }), now)).toMatchObject({ overdue: true })
    expect(rowTime(makeItem({ due_at: at(12, 12), status: 'done' }), now).overdue).toBe(false)
  })

  it('falls back to how long ago it was captured', () => {
    const t = rowTime(makeItem({ created_at: new Date(now.getTime() - 3 * 3_600_000).toISOString() }), now)
    expect(t).toMatchObject({ kind: 'age', text: '3h', overdue: false })
  })
})
