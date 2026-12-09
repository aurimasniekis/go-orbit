import { describe, expect, it } from 'vitest'
import { makeItem, makeLabelKey } from '@/features/items/test-fixtures'
import { mergeOptions, readOptions } from '../../options'
import { commonLabelKeys, moveColumn, orderColumns, sameTableState, tableColumnIds, tablePatch } from './columns'

const keys = new Map([
  ['urgency', makeLabelKey({ position: 1 })],
  ['effort', makeLabelKey({ key: 'effort', name: 'Effort', type: 'duration', values: [], position: 0 })],
])
const items = [makeItem({ labels: { urgency: 'high', effort: '1h' } }), makeItem({ id: 'b', labels: { zone: 'x' } })]

describe('table columns', () => {
  it('resolves visible fields, title first, labels expanded in key order', () => {
    expect(tableColumnIds(['status', 'labels', 'tags'], keys, items)).toEqual(['title', 'status', 'labels.effort', 'labels.urgency', 'labels.zone', 'tags'])
    expect(tableColumnIds(['labels.urgency', 'due_at', 'bogus'], keys, items)).toEqual(['title', 'labels.urgency', 'due_at'])
    expect(tableColumnIds([], keys, items)[0]).toBe('title')
  })

  it('gives "labels" columns only for keys most rows use, at most six', () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      makeItem({ id: `i${i}`, labels: { urgency: 'high', ...(i < 2 ? { effort: '1h' } : {}), ...(i === 0 ? { zone: 'x' } : {}), ...Object.fromEntries(Array.from({ length: 8 }, (_, j) => [`k${j}`, i < 5 ? 'v' : undefined]).filter(([, v]) => v)) } }),
    )
    // urgency 10/10, k0..k7 5/10, effort 2/10 (exactly 20%), zone 1/10 (below).
    const common = commonLabelKeys(many, keys)
    expect(common).toHaveLength(6)
    expect(common).toContain('urgency')
    expect(common).not.toContain('zone')
    expect(common).not.toContain('effort') // cut by the cap: the more used keys win
    expect(commonLabelKeys(many.slice(0, 5), keys, 0.2, 20)).toEqual(['effort', 'urgency', 'k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'zone']) // zone is 1 of 5 here
    expect(tableColumnIds(['labels', 'labels.zone'], keys, many).filter((c) => c.startsWith('labels.'))).toHaveLength(7)
    expect(commonLabelKeys([], keys)).toEqual([])
  })

  it('applies a saved order and appends new columns', () => {
    expect(orderColumns(['title', 'status', 'tags', 'due_at'], ['due_at', 'gone', 'status'])).toEqual(['title', 'due_at', 'status', 'tags'])
  })

  it('moves columns but never the title', () => {
    expect(moveColumn(['title', 'a', 'b', 'c'], 'c', 'a')).toEqual(['title', 'c', 'a', 'b'])
    expect(moveColumn(['title', 'a', 'b'], 'a', 'title')).toEqual(['title', 'a', 'b'])
    expect(moveColumn(['title', 'a', 'b'], 'title', 'b')).toEqual(['title', 'a', 'b'])
  })

  it('persists order and widths per view in layout options, keeping other options', () => {
    const ids = ['title', 'status', 'due_at']
    const raw = { show_done: false, table: { density: 'compact' }, board: { hide_empty: true } }
    const next = mergeOptions(raw, tablePatch(['title', 'due_at', 'status'], { title: 420, due_at: 99.6, removed: 200 }, ids))
    expect(next.show_done).toBe(false)
    expect(next.board).toEqual({ hide_empty: true })
    const back = readOptions(next).table
    expect(back).toEqual({ density: 'compact', order: ['due_at', 'status'], sizing: { title: 420, due_at: 100 } })
    // Reading it back and applying gives the same columns.
    expect(orderColumns(ids, back.order)).toEqual(['title', 'due_at', 'status'])
    expect(sameTableState(back, { order: ['due_at', 'status'], sizing: { due_at: 100, title: 420 } })).toBe(true)
    expect(sameTableState(back, { order: ['status', 'due_at'], sizing: back.sizing })).toBe(false)
  })

  it('ignores junk in stored options', () => {
    expect(readOptions({ table: { sizing: { a: 'wide', b: 10, c: 5000, d: 200 }, order: [1, 'x'], density: 'huge' } }).table).toEqual({ density: 'comfortable', sizing: { d: 200 }, order: ['x'] })
  })
})
