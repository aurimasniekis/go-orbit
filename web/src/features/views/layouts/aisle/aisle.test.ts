import { describe, expect, it } from 'vitest'
import { makeItem, makeLabelKey } from '@/features/items/test-fixtures'
import { aisleModel, aisleNavOrder, quantity } from './aisle'

const aisle = makeLabelKey({
  key: 'aisle',
  name: 'Aisle',
  values: [
    { value: 'produce', name: 'Produce', color: 'location' },
    { value: 'bakery', name: 'Bakery', color: 'time' },
    { value: 'dairy', name: 'Dairy', color: 'primary' },
  ],
})
const keys = new Map([['aisle', aisle]])
const item = (id: string, over = {}) => makeItem({ id, title: id, ...over })

describe('aisleModel', () => {
  it('groups open items in the walking order, unknown values after, no aisle last', () => {
    const m = aisleModel(
      [
        item('milk', { labels: { aisle: 'dairy' } }),
        item('bread', { labels: { aisle: 'bakery' } }),
        item('foil'),
        item('apples', { labels: { aisle: 'produce' } }),
        item('pears', { labels: { aisle: 'produce' } }),
        item('soap', { labels: { aisle: 'household' } }),
      ],
      'aisle',
      keys,
    )
    expect(m.sections.map((s) => [s.name, s.items.map((i) => i.id)])).toEqual([
      ['Produce', ['apples', 'pears']],
      ['Bakery', ['bread']],
      ['Dairy', ['milk']],
      ['household', ['soap']],
      ['Other', ['foil']],
    ])
    expect(m.sections[0]!.tone).toBe('location')
  })

  it('sinks checked items to Done, most recent first, and counts progress', () => {
    const m = aisleModel(
      [
        item('a', { labels: { aisle: 'produce' } }),
        item('b', { status: 'done', completed_at: '2026-11-15T08:00:00Z', labels: { aisle: 'produce' } }),
        item('c', { status: 'done', completed_at: '2026-11-15T09:00:00Z', labels: { aisle: 'dairy' } }),
        item('gone', { status: 'archived' }),
      ],
      'aisle',
      keys,
    )
    expect(m.sections.map((s) => s.items.map((i) => i.id))).toEqual([['a']])
    expect(m.done.items.map((i) => i.id)).toEqual(['c', 'b'])
    expect([m.checked, m.total]).toEqual([2, 3])
    expect(aisleNavOrder(m, false).map((i) => i.id)).toEqual(['a'])
    expect(aisleNavOrder(m, true).map((i) => i.id)).toEqual(['a', 'c', 'b'])
  })

  it('an all-done list has no sections', () => {
    const m = aisleModel([item('a', { status: 'done' })], 'aisle', keys)
    expect(m.sections).toEqual([])
    expect(m.checked).toBe(1)
  })

  it('reads the quantity label', () => {
    expect(quantity(item('a', { labels: { qty: ' 2 ' } }), 'qty')).toBe('2')
    expect(quantity(item('a'), 'qty')).toBeNull()
  })
})
