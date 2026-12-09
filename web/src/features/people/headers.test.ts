import { describe, expect, it } from 'vitest'
import { buildHeaders, headerErrors, headersPatch, newHeaderRow, rowsFromNames, type HeaderRow } from './headers'

const row = (name: string, value: string): HeaderRow => ({ ...newHeaderRow(name), value })

describe('headers are write-only', () => {
  it('leaves the stored set alone unless the user replaces it', () => {
    expect(headersPatch('keep', [row('X-Api-Key', 'secret')])).toBeUndefined()
  })

  it('restarts a replacement from the stored names with empty values', () => {
    const rows = rowsFromNames(['X-Api-Key', 'X-Team'])
    expect(rows.map((r) => [r.name, r.value])).toEqual([
      ['X-Api-Key', ''],
      ['X-Team', ''],
    ])
    const errs = headerErrors(rows)
    expect(Object.values(errs).map((e) => e.value)).toEqual(['Enter a value', 'Enter a value'])
  })

  it('sends an empty map to remove every header', () => {
    expect(headersPatch('replace', [])).toEqual({})
    expect(headersPatch('replace', [newHeaderRow()])).toEqual({})
  })

  it('builds the map from filled rows and trims names', () => {
    expect(buildHeaders([row(' X-Api-Key ', 'abc'), newHeaderRow(), row('X-Team', 'home')])).toEqual({ 'X-Api-Key': 'abc', 'X-Team': 'home' })
  })
})

describe('headerErrors', () => {
  it('flags bad names, duplicates and reserved prefixes', () => {
    const a = row('X Bad', 'v')
    const b = row('X-Ok', 'v')
    const c = row('x-ok', 'v')
    const d = row('Orbit-Signature', 'v')
    const e = row('', 'v')
    const errs = headerErrors([a, b, c, d, e])
    expect(errs[a.id]?.name).toBeTruthy()
    expect(errs[b.id]).toBeUndefined()
    expect(errs[c.id]?.name).toBe('Already listed')
    expect(errs[d.id]?.name).toMatch(/reserved/)
    expect(errs[e.id]?.name).toBe('Enter a header name')
  })

  it('ignores blank rows', () => {
    expect(headerErrors([newHeaderRow()])).toEqual({})
  })
})
