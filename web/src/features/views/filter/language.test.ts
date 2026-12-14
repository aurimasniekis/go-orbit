import { describe, expect, it } from 'vitest'
import type { LabelKey } from '@/lib/api/types'
import { classify, completionAt, errorRange, suggestions } from './language'

const aisle: LabelKey = {
  id: 'lbk_1',
  key: 'aisle',
  name: 'Aisle',
  type: 'enum',
  icon: 'shopping-cart',
  icon_style: {},
  values: [
    { value: 'produce', name: 'Produce', color: 'location' },
    { value: 'dairy', name: 'Dairy', color: 'primary' },
  ],
  position: 1,
  item_count: 0,
  revision: 1,
  created_at: '',
  updated_at: '',
}

describe('classify', () => {
  it('colours fields, labels, functions, keywords, strings and numbers', () => {
    const src = 'labels.aisle == "dairy" && due_at < today() + days(7) && not has_place'
    const spans = classify(src).map((s) => [src.slice(s.from, s.to), s.cls])
    expect(spans).toContainEqual(['labels.aisle', 'label'])
    expect(spans).toContainEqual(['"dairy"', 'string'])
    expect(spans).toContainEqual(['due_at', 'field'])
    expect(spans).toContainEqual(['today', 'fn'])
    expect(spans).toContainEqual(['days', 'fn'])
    expect(spans).toContainEqual(['7', 'number'])
    expect(spans).toContainEqual(['not', 'keyword'])
    expect(spans).toContainEqual(['&&', 'operator'])
  })

  it('marks unknown identifiers and broken strings', () => {
    const src = 'colour == "red'
    const spans = classify(src).map((s) => [src.slice(s.from, s.to), s.cls])
    expect(spans).toContainEqual(['colour', 'unknown'])
    expect(spans).toContainEqual(['"red', 'error'])
  })

  it('a function name without a call is not a function', () => {
    expect(classify('today').map((s) => s.cls)).toEqual(['unknown'])
  })
})

describe('completionAt and suggestions', () => {
  it('suggests fields, label keys, functions and keywords for a word', () => {
    const ctx = completionAt('sta', 3)
    expect(ctx).toEqual({ kind: 'word', from: 0, text: 'sta' })
    expect(suggestions(ctx, [aisle]).map((s) => s.label)).toEqual(['status', 'start_at', 'startsWith'])
    expect(suggestions(completionAt('labels.a', 8), [aisle]).map((s) => s.label)).toEqual(['labels.aisle'])
    expect(suggestions(completionAt('due_at < to', 11), []).find((s) => s.type === 'fn')).toMatchObject({ label: 'today()', apply: 'today()' })
    expect(suggestions(completionAt('d', 1), []).find((s) => s.label === 'days()')).toMatchObject({ apply: 'days(' })
  })

  it('suggests enum values inside a compared string', () => {
    const src = 'labels.aisle == "da'
    const ctx = completionAt(src, src.length)
    expect(ctx).toEqual({ kind: 'value', from: src.length - 2, field: 'labels.aisle', text: 'da' })
    expect(suggestions(ctx, [aisle])).toEqual([{ label: 'dairy', apply: 'dairy', detail: 'Dairy', type: 'value', tone: 'primary' }])
    const st = 'status in ["open", "'
    expect(suggestions(completionAt(st, st.length), []).map((s) => s.label)).toEqual(['open', 'in_progress', 'done', 'archived'])
  })

  it('suggests nothing inside other strings', () => {
    expect(completionAt('title contains "sta', 18)).toBeNull()
  })
})

describe('errorRange', () => {
  it('underlines the word at the position', () => {
    expect(errorRange('colour == "red"', 0)).toEqual({ from: 0, to: 6 })
    expect(errorRange('status === 1', 9)).toEqual({ from: 9, to: 10 })
  })
  it('clamps past the end to the last character', () => {
    expect(errorRange('status ==', 9)).toEqual({ from: 8, to: 9 })
    expect(errorRange('', 0)).toBeNull()
    expect(errorRange('x', undefined)).toBeNull()
  })
})
