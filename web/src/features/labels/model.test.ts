import { describe, expect, it } from 'vitest'
import type { LabelKey } from '@/lib/api/types'
import { draftFrom, emptyDraft, hasErrors, nextColor, suggestKey, toInput, undefinedValues, validateDraft, valueFromName, withValue } from './model'

const urgency = {
  id: 'lbk_1',
  key: 'urgency',
  name: 'Urgency',
  type: 'enum',
  icon: 'flame',
  values: [
    { value: 'high', name: 'High', color: 'urgent' },
    { value: 'low', name: 'Low', color: 'neutral' },
  ],
  known_values: [
    { value: 'high', count: 4 },
    { value: 'someday', count: 2 },
  ],
  position: 0,
  item_count: 6,
  revision: 3,
  created_at: '2026-11-15T08:00:00Z',
  updated_at: '2026-11-15T08:00:00Z',
} as LabelKey

describe('label key model', () => {
  it('suggests a key from a name and a value from a choice name', () => {
    expect(suggestKey('Due soon')).toBe('due_soon')
    expect(suggestKey('  2nd Café!')).toBe('nd_cafe')
    expect(suggestKey('x'.repeat(40))).toHaveLength(32)
    expect(valueFromName('Very high')).toBe('very-high')
  })

  it('validates the key only on create, and each choice', () => {
    const d = { ...emptyDraft(), key: 'Urgency' }
    expect(validateDraft(d, [], true).key).toMatch(/lower-case/)
    expect(validateDraft({ ...d, key: 'urgency' }, ['urgency'], true).key).toMatch(/already exists/)
    expect(validateDraft({ ...d, key: '' }, [], true).key).toBe('Enter a key')
    expect(hasErrors(validateDraft(draftFrom(urgency), ['urgency'], false))).toBe(false)
    const dup = draftFrom(urgency)
    dup.values.push({ uid: 'x', value: 'high', name: 'Again', color: 'neutral' }, { uid: 'y', value: ' ', name: '', color: 'neutral' })
    const e = validateDraft(dup, [], false)
    expect(e.value).toEqual({ x: '“high” is listed twice', y: 'Enter a value' })
  })

  it('round-trips a key and keeps choices for every type', () => {
    const d = draftFrom(urgency)
    expect(toInput({ ...d, type: 'text', name: ' Urgency ' })).toEqual({
      key: 'urgency',
      name: 'Urgency',
      type: 'text',
      icon: 'flame',
      icon_style: {},
      values: [
        { value: 'high', name: 'High', color: 'urgent' },
        { value: 'low', name: 'Low', color: 'neutral' },
      ],
    })
  })

  it('finds values in use that are not choices', () => {
    expect(undefinedValues(urgency, urgency.values)).toEqual([{ value: 'someday', count: 2 }])
    expect(undefinedValues(undefined, [])).toEqual([])
  })

  it('appends an inline value with an unused colour', () => {
    expect(nextColor(urgency.values)).toBe('primary')
    expect(withValue(urgency, 'medium', 'Medium').values?.at(-1)).toEqual({ value: 'medium', name: 'Medium', color: 'primary' })
  })
})
