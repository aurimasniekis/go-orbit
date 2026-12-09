import { describe, expect, it } from 'vitest'
import { linkHost, linkSite, linkTitle, previewImage, safeHref } from './links'

describe('link helpers', () => {
  it('reads title, site and host', () => {
    expect(linkHost('https://www.example.com/a')).toBe('example.com')
    expect(linkTitle({ url: 'https://www.example.com/a' })).toBe('example.com')
    expect(linkTitle({ url: 'https://example.com', title: ' Tap repair ', site: 'Example' })).toBe('Tap repair')
    expect(linkSite({ url: 'https://example.com', title: 'Tap repair', site: 'Example Shop' })).toBe('Example Shop')
    expect(linkSite({ url: 'https://example.com', title: 'Tap repair', site: 'example.com' })).toBe('example.com')
    expect(linkSite({ url: 'https://example.com', title: 'Example', site: 'Example' })).toBe('example.com')
  })

  it('only loads images the page may show (same origin or data)', () => {
    expect(previewImage('https://cdn.example.com/x.jpg', 'https://orbit.home')).toBeUndefined()
    expect(previewImage('https://orbit.home/api/v1/x.jpg', 'https://orbit.home')).toBe('https://orbit.home/api/v1/x.jpg')
    expect(previewImage('data:image/png;base64,AA', 'https://orbit.home')).toBe('data:image/png;base64,AA')
    expect(previewImage(undefined)).toBeUndefined()
  })

  it('keeps only http(s) links', () => {
    expect(safeHref('javascript:alert(1)')).toBeUndefined()
    expect(safeHref('https://example.com/a b')).toBe('https://example.com/a%20b')
  })
})
