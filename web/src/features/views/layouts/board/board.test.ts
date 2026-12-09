import { describe, expect, it } from 'vitest'
import { makeItem, makeLabelKey } from '@/features/items/test-fixtures'
import { NONE_KEY } from '../../grouping'
import { addPrefill, boardColumns, canDrag, columnTarget, planMove, TAG_NONE } from './board'
import { DIGITS, evenKeys, increasing, isKey, keyBetween } from './fractional'

const keys = new Map([['urgency', makeLabelKey()]])
const now = new Date(2026, 10, 15, 9)
const item = (id: string, over = {}) => makeItem({ id, title: id, ...over })
const group = { source: 'group' as const, tags: [], hide_empty: false }

describe('boardColumns', () => {
  it('shows every defined value of an enum key, in order, then unknown values and none', () => {
    const cols = boardColumns([item('a', { labels: { urgency: 'low' } }), item('b', { labels: { urgency: 'odd' } }), item('c')], 'labels.urgency', group, keys, now)
    expect(cols.map((c) => [c.key, c.name, c.items.length])).toEqual([
      ['v:high', 'High', 0],
      ['v:medium', 'Medium', 0],
      ['v:low', 'Low', 1],
      ['v:odd', 'odd', 1],
      [NONE_KEY, 'No urgency', 1],
    ])
    expect(cols[0]!.tone).toBe('urgent')
  })

  it('hides empty columns when asked', () => {
    const cols = boardColumns([item('a', { labels: { urgency: 'low' } })], 'labels.urgency', { ...group, hide_empty: true }, keys, now)
    expect(cols.map((c) => c.key)).toEqual(['v:low'])
  })

  it('defaults to status columns', () => {
    expect(boardColumns([item('a', { status: 'in_progress' })], '', group, keys, now).map((c) => c.key)).toEqual(['open', 'in_progress', 'done'])
  })

  it('tag columns: chosen tags, first match wins, then no tag', () => {
    const cols = boardColumns([item('a', { tags: ['x', 'y'] }), item('b', { tags: ['y'] }), item('c')], '', { source: 'tags', tags: ['y', 'x'], hide_empty: false }, keys, now)
    expect(cols.map((c) => [c.key, c.items.map((i) => i.id)])).toEqual([
      ['t:y', ['a', 'b']],
      ['t:x', []],
      [TAG_NONE, ['c']],
    ])
  })

  it('due and source columns are read-only', () => {
    expect(canDrag('due', group)).toBe(false)
    expect(canDrag('source', group)).toBe(false)
    expect(canDrag('labels.urgency', group)).toBe(true)
    expect(canDrag('', group)).toBe(true)
    expect(columnTarget('today', 'due', group)).toBeNull()
  })
})

describe('planMove → PATCH payload', () => {
  const base = { groupBy: 'labels.urgency', opts: group, toItems: [], index: 0, manual: false }

  it('a label column sets the label', () => {
    const a = item('a', { labels: { urgency: 'low' } })
    expect(planMove({ ...base, item: a, fromKey: 'v:low', toKey: 'v:high' })).toEqual([{ item: a, patch: { set_labels: { urgency: 'high' } } }])
  })

  it('the "No …" column removes the label', () => {
    const a = item('a', { labels: { urgency: 'low' } })
    expect(planMove({ ...base, item: a, fromKey: 'v:low', toKey: NONE_KEY })[0]!.patch).toEqual({ unset_labels: ['urgency'] })
  })

  it('a status column sets the status', () => {
    const a = item('a')
    expect(planMove({ ...base, groupBy: 'status', item: a, fromKey: 'open', toKey: 'done' })[0]!.patch).toEqual({ status: 'done' })
  })

  it('a tag column swaps the tag', () => {
    const tags = { source: 'tags' as const }
    const a = item('a', { tags: ['x', 'keep'] })
    expect(planMove({ ...base, opts: tags, item: a, fromKey: 't:x', toKey: 't:y' })[0]!.patch).toEqual({ remove_tags: ['x'], add_tags: ['y'] })
    expect(planMove({ ...base, opts: tags, item: a, fromKey: 't:x', toKey: TAG_NONE })[0]!.patch).toEqual({ remove_tags: ['x'] })
    const b = item('b')
    expect(planMove({ ...base, opts: tags, item: b, fromKey: TAG_NONE, toKey: 't:y' })[0]!.patch).toEqual({ add_tags: ['y'] })
  })

  it('reordering in an unsorted view writes nothing', () => {
    expect(planMove({ ...base, item: item('a'), fromKey: 'v:low', toKey: 'v:low', index: 1, toItems: [item('b'), item('c')] })).toEqual([])
  })

  it('manual order: a key between the new neighbours', () => {
    const b = item('b', { sort_key: 'a' })
    const c = item('c', { sort_key: 'c' })
    const [plan, ...rest] = planMove({ ...base, manual: true, item: item('a', { sort_key: 'z' }), fromKey: 'v:low', toKey: 'v:low', index: 1, toItems: [b, c] })
    expect(rest).toEqual([])
    expect(plan!.patch.sort_key! > 'a' && plan!.patch.sort_key! < 'c').toBe(true)
    // Moving across columns writes the value and the position together.
    const [p2] = planMove({ ...base, manual: true, item: item('a', { sort_key: 'z' }), fromKey: 'v:low', toKey: 'v:high', index: 0, toItems: [b, c] })
    expect(p2!.patch.set_labels).toEqual({ urgency: 'high' })
    expect(p2!.patch.sort_key! < 'a').toBe(true)
  })

  it('manual order: re-keys a column whose items have no keys yet', () => {
    const b = item('b')
    const c = item('c')
    const plans = planMove({ ...base, manual: true, item: item('a'), fromKey: 'v:low', toKey: 'v:low', index: 1, toItems: [b, c] })
    const byId = Object.fromEntries(plans.map((p) => [p.item.id, p.patch.sort_key]))
    expect(Object.keys(byId).sort()).toEqual(['a', 'b', 'c'])
    expect(increasing([byId.b, byId.a, byId.c])).toBe(true)
  })
})

describe('fractional keys', () => {
  it('finds keys between any two', () => {
    let lo: string | null = null
    const made: string[] = []
    // Repeatedly insert at the front, the end and in the middle.
    let hi: string | null = null
    for (let i = 0; i < 200; i++) {
      const k = keyBetween(lo, hi)
      expect(isKey(k)).toBe(true)
      if (lo !== null) expect(k > lo).toBe(true)
      if (hi !== null) expect(k < hi).toBe(true)
      made.push(k)
      if (i % 3 === 0) hi = k
      else lo = k
    }
    expect(Math.max(...made.map((k) => k.length))).toBeLessThanOrEqual(64)
  })

  it('evenKeys are increasing and usable', () => {
    for (const n of [1, 2, 10, 61, 62, 500]) {
      const k = evenKeys(n)
      expect(k).toHaveLength(n)
      expect(increasing(k)).toBe(true)
    }
    expect(evenKeys(3).every((k) => [...k].every((c) => DIGITS.includes(c)))).toBe(true)
  })
})

describe('addPrefill', () => {
  it('writes tokens for the column and the view filter', () => {
    expect(addPrefill({ kind: 'label', key: 'urgency', value: 'high' }, { labels: { project: 'home' }, tags: ['diy'] })).toBe('project=home urgency=high #diy ')
    expect(addPrefill({ kind: 'label', key: 'aisle', value: 'fresh produce' }, { labels: {}, tags: [] })).toBe('aisle="fresh produce" ')
    expect(addPrefill({ kind: 'tag', tag: 'garden' }, { labels: {}, tags: [] })).toBe('#garden ')
    expect(addPrefill({ kind: 'status', status: 'done' }, { labels: {}, tags: [] })).toBeNull()
    expect(addPrefill({ kind: 'status', status: 'open' }, { labels: {}, tags: [] })).toBe('')
  })
})
