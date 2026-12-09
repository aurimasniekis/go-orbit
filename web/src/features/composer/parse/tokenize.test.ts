import { describe, expect, it } from 'vitest'
import vectors from '../../../../../testdata/parse-vectors.json'
import { codeRangesOf, parse, type ParseResult } from './tokenize'

interface Vector {
  name: string
  text: string
  expect: ParseResult
}

const all = vectors as unknown as Vector[]

describe('shared parse vectors (testdata/parse-vectors.json)', () => {
  it('loads the shared file', () => {
    expect(all.length).toBeGreaterThanOrEqual(40)
    expect(new Set(all.map((v) => v.name)).size).toBe(all.length)
  })

  for (const v of all) {
    it(v.name, () => {
      const got = parse(v.text)
      expect(got).toEqual(v.expect)
      // Offsets are UTF-16 code units: slicing the text gives the token text.
      for (const t of got.tokens) expect(v.text.slice(t.start, t.end)).toBe(t.text)
    })
  }
})

describe('parse', () => {
  it('never throws on awkward input', () => {
    const inputs = ['`', '``', '```', '~~~\n', '#', '@', '=', 'a=', 'a="', 'http://', '(', ')', '\n', '\r\n', '"', "'@'", '# ', '`'.repeat(100), '#a '.repeat(1000), '\ud800 lone #tag']
    for (const s of inputs) {
      const r = parse(s)
      let last = 0
      for (const t of r.tokens) {
        expect(t.start).toBeGreaterThanOrEqual(last)
        expect(t.end).toBeGreaterThan(t.start)
        last = t.end
      }
    }
  })

  it('reports code ranges in UTF-16 offsets', () => {
    const text = '🎉 `x` y\n```\n#a\n```'
    expect(codeRangesOf(text)).toEqual([
      { from: 9, to: 19 },
      { from: 3, to: 6 },
    ])
  })
})
