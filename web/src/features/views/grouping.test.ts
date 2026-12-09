import { describe, expect, it } from 'vitest'
import { tintFor } from '@/components/ui/chip'
import { makeItem, makeLabelKey } from '@/features/items/test-fixtures'
import { buildRows, chipFields, groupByName, groupItems, mergeLingering, NONE_KEY } from './grouping'

const keys = new Map([['urgency', makeLabelKey()]])
const now = new Date(2026, 10, 15, 9, 0)
const item = (id: string, over = {}) => makeItem({ id, title: id, ...over })

describe('groupItems', () => {
  it('no group_by gives one unnamed group in server order', () => {
    const g = groupItems([item('a'), item('b')], '', keys, now)
    expect(g).toHaveLength(1)
    expect(g[0]!.name).toBe('')
    expect(g[0]!.items.map((i) => i.id)).toEqual(['a', 'b'])
  })

  it('label groups follow the key value order, then unknown values, then none', () => {
    const items = [
      item('1', { labels: { urgency: 'low' } }),
      item('2', { labels: { urgency: 'zeta' } }),
      item('3', { labels: { urgency: 'high' } }),
      item('4'),
      item('5', { labels: { urgency: 'alpha' } }),
      item('6', { labels: { urgency: 'high' } }),
    ]
    const g = groupItems(items, 'labels.urgency', keys, now)
    expect(g.map((x) => [x.name, x.tone, x.items.map((i) => i.id)])).toEqual([
      ['High', 'urgent', ['3', '6']],
      ['Low', 'neutral', ['1']],
      ['alpha', tintFor('alpha'), ['5']],
      ['zeta', tintFor('zeta'), ['2']],
      ['No urgency', 'neutral', ['4']],
    ])
    expect(g.at(-1)!.key).toBe(NONE_KEY)
  })

  it('number keys order unknown values numerically', () => {
    const k = new Map([['effort', makeLabelKey({ key: 'effort', name: 'Effort', type: 'number', values: [] })]])
    const g = groupItems([item('a', { labels: { effort: '10' } }), item('b', { labels: { effort: '9' } })], 'labels.effort', k, now)
    expect(g.map((x) => x.name)).toEqual(['9', '10'])
  })

  it('label keys without a definition still group by raw value', () => {
    const g = groupItems([item('a', { labels: { store: 'Rimi' } }), item('b')], 'labels.store', new Map(), now)
    expect(g.map((x) => x.name)).toEqual(['Rimi', 'No store'])
  })

  it('status and source use their fixed order', () => {
    const items = [item('a', { status: 'done' }), item('b', { status: 'in_progress' }), item('c', { source: 'mcp' })]
    expect(groupItems(items, 'status', keys, now).map((g) => g.name)).toEqual(['Open', 'In progress', 'Done'])
    expect(groupItems(items, 'source', keys, now).map((g) => g.name)).toEqual(['AI via MCP', 'You'])
  })

  it('due groups into overdue, today, this week, later and no date (start when there is no due)', () => {
    const items = [
      item('later', { due_at: new Date(2026, 11, 20).toISOString() }),
      item('none'),
      item('today', { due_at: new Date(2026, 10, 15, 18).toISOString() }),
      item('over', { due_at: new Date(2026, 10, 14, 9).toISOString() }),
      item('week', { start_at: new Date(2026, 10, 18, 9).toISOString() }),
    ]
    expect(groupItems(items, 'due', keys, now).map((g) => [g.name, g.items.map((i) => i.id)])).toEqual([
      ['Overdue', ['over']],
      ['Today', ['today']],
      ['This week', ['week']],
      ['Later', ['later']],
      ['No date', ['none']],
    ])
  })

  it('groupByName names the grouping', () => {
    expect(groupByName('labels.urgency', keys)).toBe('Urgency')
    expect(groupByName('labels.store', keys)).toBe('Store')
    expect(groupByName('due', keys)).toBe('Due')
  })
})

describe('buildRows', () => {
  it('adds headers for named groups and hides collapsed groups’ items', () => {
    const g = groupItems([item('1', { labels: { urgency: 'high' } }), item('2')], 'labels.urgency', keys, now)
    expect(buildRows(g, new Set()).map((r) => (r.type === 'header' ? `h:${r.group.name}` : r.item.id))).toEqual(['h:High', '1', 'h:No urgency', '2'])
    const rows = buildRows(g, new Set(['v:high']))
    expect(rows.map((r) => (r.type === 'header' ? `h:${r.group.name}:${r.collapsed}` : r.item.id))).toEqual(['h:High:true', 'h:No urgency:false', '2'])
  })
  it('an ungrouped list has no header row', () => {
    expect(buildRows(groupItems([item('1')], '', keys, now), new Set()).map((r) => r.type)).toEqual(['item'])
  })
})

describe('mergeLingering', () => {
  it('keeps just-completed rows at their old position until they expire', () => {
    const a = item('a')
    const b = item('b')
    const c = item('c')
    const lingering = new Map([['b', { item: { ...b, status: 'done' as const }, index: 1 }]])
    expect(mergeLingering([a, c], lingering).map((i) => i.id)).toEqual(['a', 'b', 'c'])
    // Still in the list: the server copy wins.
    expect(mergeLingering([a, b, c], lingering).map((i) => i.status)).toEqual(['open', 'open', 'open'])
  })
})

describe('chipFields', () => {
  it('empty visible_fields shows everything', () => {
    expect(chipFields({ visible_fields: [] })).toEqual({ labels: true, tags: true, source: true, attachments: true })
  })
  it('labels.<key> picks keys; source and thumbnails stay on every row', () => {
    const f = chipFields({ visible_fields: ['labels.effort', 'due_at'] })
    expect(f.labels).toEqual(new Set(['effort']))
    expect(f.tags).toBe(false)
    expect(f.source).toBe(true)
  })
})
