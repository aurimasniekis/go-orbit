import { describe, expect, it } from 'vitest'
import { sanitizeIconBody } from './sanitize-svg'

const dirty = (body: string) => {
  const host = document.createElement('div')
  host.innerHTML = `<svg>${sanitizeIconBody(body)}</svg>`
  return host
}

describe('sanitizeIconBody', () => {
  it('drops style, script, foreignObject, a, image and animation elements', () => {
    const out = sanitizeIconBody(
      '<style>*{fill:url(https://evil.example/x)}</style><script>alert(1)</script><foreignObject><div>x</div></foreignObject><a href="https://evil.example"><path d="M0 0"/></a><image href="https://evil.example/p.png"/><animate attributeName="href" values="javascript:alert(1)"/><set attributeName="href" to="https://evil.example"/><path d="M1 1h2"/>',
    )
    for (const bad of ['style', 'script', 'foreignObject', '<a', 'image', 'animate', '<set', 'evil', 'alert']) expect(out).not.toContain(bad)
    expect(out).toContain('d="M1 1h2"')
  })

  it('drops event handlers and javascript urls', () => {
    const out = sanitizeIconBody('<path d="M0 0" onload="alert(1)" onclick="x()"/><g onmouseover="x()"><use href="javascript:alert(1)"/></g>')
    expect(out).not.toMatch(/on\w+=/)
    expect(out).not.toContain('javascript')
  })

  it('keeps only local href and url() references', () => {
    const out = dirty(
      '<defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient><path id="p" d="M0 0"/></defs>' +
        '<use href="#p"/><use xlink:href="https://evil.example/s.svg#p"/><use href="//evil.example/s.svg#p"/>' +
        '<path fill="url(#g)" d="M1 1"/><path fill="url(https://evil.example/g)" d="M2 2"/><path style="fill:url(//evil.example/g)" d="M3 3"/><rect filter="url(&quot;http://evil.example/f#x&quot;)"/>',
    )
    const uses = [...out.querySelectorAll('use')]
    expect(uses.map((u) => u.getAttribute('href'))).toEqual(['#p', null, null])
    expect(uses.every((u) => !u.getAttribute('xlink:href'))).toBe(true)
    expect(out.innerHTML).not.toContain('evil')
    expect(out.querySelector('path[fill="url(#g)"]')).not.toBeNull()
  })

  // Bodies as served by the Iconify API (shortened to the structure that matters).
  it('keeps a tabler icon (strokes) intact', () => {
    const out = sanitizeIconBody('<g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"><path d="M16 10h4a2 2 0 0 1 0 4h-4l-4 7h-3l2-7h-4l-2 2h-3l2-4l-2-4h3l2 2h4l-2-7h3z"/></g>')
    expect(out).toContain('stroke="currentColor"')
    expect(out).toContain('stroke-linecap="round"')
    expect(out).toContain('d="M16 10h4')
  })

  it('keeps an mdi icon (single path) intact', () => {
    const body = '<path fill="currentColor" d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1l3.5 1v-1.5L13 19v-5.5z"/>'
    expect(sanitizeIconBody(body)).toBe(body.replace('/>', '></path>'))
  })

  it('keeps a fluent-emoji icon with gradients, defs and local url() references', () => {
    const body =
      '<defs><linearGradient id="a" x1="16" x2="16" y1="2" y2="30" gradientUnits="userSpaceOnUse"><stop stop-color="#ffe55b"/><stop offset="1" stop-color="#ff9a1b"/></linearGradient>' +
      '<radialGradient id="b" cx="0" cy="0" r="1" gradientTransform="translate(10 8) rotate(90) scale(8)" gradientUnits="userSpaceOnUse"><stop stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>' +
      '<filter id="c" x="0" y="0" width="32" height="32" filterUnits="userSpaceOnUse"><feGaussianBlur stdDeviation=".5"/></filter><clipPath id="d"><path d="M0 0h32v32H0z"/></clipPath></defs>' +
      '<g clip-path="url(#d)"><path fill="url(#a)" d="M16 2a14 14 0 1 0 0 28a14 14 0 0 0 0-28"/><path fill="url(#b)" filter="url(#c)" d="M4 4h8v8H4z"/></g>'
    const out = dirty(body)
    expect(out.querySelectorAll('stop')).toHaveLength(4)
    expect(out.querySelector('linearGradient#a')).not.toBeNull()
    expect(out.querySelector('radialGradient#b')?.getAttribute('gradientTransform')).toBe('translate(10 8) rotate(90) scale(8)')
    expect(out.querySelector('clipPath#d')).not.toBeNull()
    expect(out.querySelector('feGaussianBlur')).not.toBeNull()
    expect(out.querySelector('path[fill="url(#a)"]')).not.toBeNull()
    expect(out.querySelector('path[filter="url(#c)"]')).not.toBeNull()
    expect(out.querySelector('g')?.getAttribute('clip-path')).toBe('url(#d)')
  })

  it('returns an empty body for markup that is not svg', () => {
    expect(sanitizeIconBody('')).toBe('')
  })
})
