import { describe, expect, it } from 'vitest'
import type { LabelKey } from './api'
import { applyChanges, hostOf, labelDisplay, removalChanges, tokenChips } from './chips'
import { parse } from './parse/tokenize'

const remove = (text: string, id: string) => {
  const chip = tokenChips(parse(text).tokens).find((c) => c.id === id)
  if (!chip) throw new Error(`no chip ${id} in ${JSON.stringify(text)}`)
  return applyChanges(text, removalChanges(text, chip.ranges))
}

describe('tokenChips', () => {
  it('groups tokens into one chip per key, tag, person and link', () => {
    const chips = tokenChips(parse('Fix urgency=low #home @Ana urgency=high #Home https://www.example.com/x').tokens)
    expect(chips.map((c) => c.id)).toEqual(['label:urgency', 'tag:home', 'mention:ana', 'url:https://www.example.com/x'])
    expect(chips[0]).toMatchObject({ kind: 'label', value: 'high' })
    expect(chips[0]!.ranges).toHaveLength(2)
    expect(chips[1]!.ranges).toHaveLength(2)
    expect(chips[3]).toMatchObject({ host: 'example.com' })
  })
})

describe('removing a chip removes its tokens from the text', () => {
  const cases: [string, string, string][] = [
    ['Fix faucet #home now', 'tag:home', 'Fix faucet now'],
    ['Fix faucet #home', 'tag:home', 'Fix faucet'],
    ['#home Fix faucet', 'tag:home', 'Fix faucet'],
    ['Fix faucet #home.', 'tag:home', 'Fix faucet.'],
    ['Fix (#urgent) now', 'tag:urgent', 'Fix now'],
    ['Fix urgency=high #a urgency=low', 'label:urgency', 'Fix #a'],
    ['Trip place="Trader Joe\'s" ok', 'label:place', 'Trip ok'],
    ['Call @partner about rent', 'mention:partner', 'Call about rent'],
    ['Read https://x.io/a later', 'url:https://x.io/a', 'Read later'],
    ['Title #a\nBody #a and more', 'tag:a', 'Title\nBody and more'],
    ['x #a #A y', 'tag:a', 'x y'],
  ]
  for (const [text, id, want] of cases) {
    it(`${JSON.stringify(text)} − ${id}`, () => {
      const got = remove(text, id)
      expect(got).toBe(want)
      // The removed token is gone from what capture would read.
      expect(tokenChips(parse(got).tokens).some((c) => c.id === id)).toBe(false)
    })
  }

  it('keeps UTF-16 offsets right after emoji', () => {
    expect(remove('🎉 Party @mom #fun', 'mention:mom')).toBe('🎉 Party #fun')
  })
})

describe('labelDisplay', () => {
  const keys = [
    {
      key: 'urgency',
      name: 'Urgency',
      icon: 'flame',
      values: [
        { value: 'high', name: 'High', color: 'urgent' },
        { value: 'low', name: 'Low' },
      ],
    },
  ] as unknown as LabelKey[]

  it('shows a defined value by its display name and colour', () => {
    expect(labelDisplay('urgency', 'high', keys)).toEqual({ text: 'High', keyName: 'Urgency', tone: 'urgent', known: true })
    expect(labelDisplay('urgency', 'HIGH', keys).text).toBe('High')
    expect(labelDisplay('urgency', 'low', keys).tone).toBe('neutral')
  })

  it('shows other values as written, with the key name', () => {
    expect(labelDisplay('urgency', 'meh', keys)).toEqual({ text: 'meh', keyName: 'Urgency', tone: 'neutral', known: false })
    expect(labelDisplay('due_on', 'fri', undefined)).toEqual({ text: 'fri', keyName: 'Due on', tone: 'neutral', known: false })
  })
})

it('hostOf', () => {
  expect(hostOf('https://www.youtube.com/watch?v=1')).toBe('youtube.com')
  expect(hostOf('HTTP://EXAMPLE.COM')).toBe('example.com')
})
