import { describe, expect, it } from 'vitest'
import { mapsUrl } from './places'

const base = 'https://www.google.com/maps/search/?api=1&query='

describe('mapsUrl', () => {
  it('prefers coordinates', () => {
    expect(mapsUrl({ name: 'Home', address: 'Street 1', lat: 54.6872, lng: 25.2797 })).toBe(base + '54.6872%2C25.2797')
  })
  it('uses the address, then the name', () => {
    expect(mapsUrl({ name: 'Home', address: ' Street 1 ' })).toBe(base + 'Street%201')
    expect(mapsUrl({ name: 'Home' })).toBe(base + 'Home')
  })
  it('encodes non-ASCII text', () => {
    expect(mapsUrl({ name: 'Romainiai', address: 'Aitvarų g. 33, Romainiai, Kaunas' })).toBe(base + encodeURIComponent('Aitvarų g. 33, Romainiai, Kaunas'))
    expect(mapsUrl({ address: 'Aitvarų g. 33' })).toContain('Aitvar%C5%B3')
  })
  it('returns nothing for an empty place', () => {
    expect(mapsUrl(null)).toBeUndefined()
    expect(mapsUrl({})).toBeUndefined()
  })
})
