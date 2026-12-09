import { describe, expect, it } from 'vitest'
import { splitAtPosition } from './filter'

describe('splitAtPosition', () => {
  it('marks the character at the offset', () => {
    expect(splitAtPosition('status ==', 7)).toEqual({ before: 'status ', at: '=', after: '=' })
  })
  it('handles the end of the expression', () => {
    expect(splitAtPosition('a &&', 4)).toEqual({ before: 'a &&', at: '', after: '' })
    expect(splitAtPosition('a', 99)).toEqual({ before: 'a', at: '', after: '' })
  })
  it('counts UTF-16 units and keeps surrogate pairs whole', () => {
    expect(splitAtPosition('😀x', 2)).toEqual({ before: '😀', at: 'x', after: '' })
    expect(splitAtPosition('😀x', 0)).toEqual({ before: '', at: '😀', after: 'x' })
  })
})
