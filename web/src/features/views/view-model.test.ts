import { describe, expect, it } from 'vitest'
import { makeItem, makeLabelKey } from '@/features/items/test-fixtures'
import { layoutGroups, navItems, DONE_OPEN_KEY } from './layouts/layout-groups'
import { mergeOptions, readOptions } from './options'
import { applyQuickFilters, quickFilterId } from './quick-filters'
import { applyTieBreakers } from './sorting'

const urgency = makeLabelKey({
  key: 'urgency',
  name: 'Urgency',
  values: [
    { value: 'high', name: 'High', color: 'urgent' },
    { value: 'low', name: 'Low', color: 'neutral' },
  ],
})
const keys = new Map([['urgency', urgency]])

describe('options', () => {
  it('reads defaults and keeps unknown keys on merge', () => {
    const o = readOptions({ board: { source: 'nope' }, table: { sizing: { title: 320.4, tags: 9000 } } }, { group_by: 'labels.store' })
    expect(o.board).toEqual({ source: 'group', tags: [], hide_empty: false })
    expect(o.aisle.group_key).toBe('store')
    expect(o.table.sizing).toEqual({ title: 320 })
    const merged = mergeOptions({ show_done: true, table: { density: 'compact', order: ['title'] } }, { table: { sizing: { title: 300 } }, quick_filters: [{ kind: 'tag', tag: 'x' }] })
    expect(merged).toEqual({ show_done: true, table: { density: 'compact', order: ['title'], sizing: { title: 300 } }, quick_filters: [{ kind: 'tag', tag: 'x' }] })
  })
})

describe('applyQuickFilters', () => {
  const items = [
    makeItem({ id: 'a', labels: { urgency: 'high' }, tags: ['home'] }),
    makeItem({ id: 'b', labels: { urgency: 'low' }, tags: ['work'] }),
    makeItem({ id: 'c', labels: {}, tags: ['home', 'work'] }),
  ]
  const all = [
    { kind: 'label' as const, key: 'urgency', value: 'high' },
    { kind: 'label' as const, key: 'urgency', value: 'low' },
    { kind: 'tag' as const, tag: 'home' },
    { kind: 'tag' as const, tag: 'work' },
  ]
  const ids = (on: number[]) => new Set(on.map((i) => quickFilterId(all[i]!)))
  it('ORs within a key and ANDs across keys', () => {
    expect(applyQuickFilters(items, all, ids([])).map((i) => i.id)).toEqual(['a', 'b', 'c'])
    expect(applyQuickFilters(items, all, ids([0, 1])).map((i) => i.id)).toEqual(['a', 'b'])
    expect(applyQuickFilters(items, all, ids([0, 3])).map((i) => i.id)).toEqual([])
    expect(applyQuickFilters(items, all, ids([2, 3])).map((i) => i.id)).toEqual(['a', 'b', 'c'])
    expect(applyQuickFilters(items, all, ids([1, 3])).map((i) => i.id)).toEqual(['b'])
  })
  it('ignores active ids the view no longer offers', () => {
    expect(applyQuickFilters(items, all, new Set(['t:gone'])).length).toBe(3)
  })
})

describe('applyTieBreakers', () => {
  it('keeps the server order without tie-breakers and breaks ties with them', () => {
    const items = [
      makeItem({ id: 'x', due_at: '2026-11-16T10:00:00Z', labels: { urgency: 'low' } }),
      makeItem({ id: 'y', due_at: '2026-11-16T10:00:00Z', labels: { urgency: 'high' } }),
      makeItem({ id: 'z', due_at: '2026-11-15T10:00:00Z' }),
    ]
    expect(applyTieBreakers(items, 'due_at:desc', [], keys)).toBe(items)
    expect(applyTieBreakers(items, 'due_at:desc', ['labels.urgency:asc'], keys).map((i) => i.id)).toEqual(['y', 'x', 'z'])
  })
})

describe('layoutGroups and navItems', () => {
  const now = new Date('2026-11-15T09:00:00Z')
  const opts = readOptions({ aisle: { group_key: 'urgency' } })
  it('aisle: Done is its own group and only navigable when expanded', () => {
    const items = [makeItem({ id: 'a', labels: { urgency: 'high' } }), makeItem({ id: 'b', status: 'done', completed_at: '2026-11-15T08:00:00Z' })]
    const groups = layoutGroups('aisle', items, { groupBy: '', options: opts, labelKeys: keys, now })
    expect(groups.map((g) => g.name)).toEqual(['High', 'Done'])
    expect(navItems('aisle', groups, new Set()).map((i) => i.id)).toEqual(['a'])
    expect(navItems('aisle', groups, new Set([DONE_OPEN_KEY])).map((i) => i.id)).toEqual(['a', 'b'])
  })
  it('board: every enum value is a column, even when empty', () => {
    const groups = layoutGroups('board', [makeItem({ id: 'a', labels: { urgency: 'low' } })], { groupBy: 'labels.urgency', options: opts, labelKeys: keys, now })
    expect(groups.map((g) => [g.name, g.items.length])).toEqual([
      ['High', 0],
      ['Low', 1],
      ['No urgency', 0],
    ])
  })
})
