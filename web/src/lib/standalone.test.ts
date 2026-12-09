import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installStandaloneViewport, installViewportDebug, isStandalone } from './standalone'

const html = readFileSync('index.html', 'utf8')
const css = readFileSync('src/styles/index.css', 'utf8')

function meta(name: string): string | undefined {
  return new RegExp(`<meta name="${name}" content="([^"]*)"`).exec(html)?.[1]
}

describe('index.html', () => {
  it('extends under the status bar and is installable on iOS', () => {
    expect(meta('viewport')).toContain('viewport-fit=cover')
    expect(meta('apple-mobile-web-app-capable')).toBe('yes')
  })
  it('does not use black-translucent, which makes iOS 26+ draw its blur over the status bar', () => {
    expect(meta('apple-mobile-web-app-status-bar-style')).toBe('default')
    expect(html).not.toContain('black-translucent')
  })
  it('has the status-bar fill element (legacy installs)', () => {
    expect(html).toContain('<div id="status-fill"')
  })
  it('theme-color matches the canvas colour', () => {
    const canvas = /--bg-canvas:\s*(#[0-9a-fA-F]{6})/.exec(readFileSync('src/styles/tokens.css', 'utf8'))?.[1]
    expect(meta('theme-color')?.toLowerCase()).toBe(canvas?.toLowerCase())
  })
})

describe('index.css', () => {
  it('sizes the status-bar fill to the top inset with an opaque canvas background and no backdrop filter', () => {
    const block = /#status-fill\s*{([^}]*)}/.exec(css)?.[1] ?? ''
    expect(block).toContain('position: fixed')
    expect(block).toContain('height: env(safe-area-inset-top)')
    expect(block).toContain('background-color: var(--bg-canvas)')
    expect(block).not.toContain('backdrop-filter')
  })
  it('uses a min(100vh, 100dvh + inset) root when installed', () => {
    const h = 'min-height: min(100vh, calc(100dvh + env(safe-area-inset-top)))'
    expect(css).toMatch(/@media \(display-mode: standalone\)\s*{\s*html\s*{\s*/)
    expect(css).toContain(h)
    expect(css).toMatch(/html\[data-standalone\]\s*{\s*min-height: min\(100vh/)
  })
})

describe('installStandaloneViewport', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    delete (window.navigator as { standalone?: boolean }).standalone
  })

  it('does nothing in a browser tab', () => {
    expect(isStandalone()).toBe(false)
    const off = installStandaloneViewport()
    expect(document.documentElement.dataset.standalone).toBeUndefined()
    off()
  })

  it('ignores a non-iOS display-mode match', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    expect(isStandalone()).toBe(false)
  })

  it('flags the installed app and nudges the layout once, debounced, on events', () => {
    vi.useFakeTimers()
    Object.defineProperty(window.navigator, 'standalone', { value: true, configurable: true })
    const raf = vi.fn((cb: FrameRequestCallback) => (cb(0), 1))
    vi.stubGlobal('requestAnimationFrame', raf)
    expect(isStandalone()).toBe(true)
    const off = installStandaloneViewport()
    expect(document.documentElement.dataset.standalone).toBe('')
    const before = raf.mock.calls.length
    window.dispatchEvent(new Event('pageshow'))
    window.dispatchEvent(new Event('resize'))
    window.dispatchEvent(new Event('resize'))
    expect(raf.mock.calls.length).toBe(before)
    vi.advanceTimersByTime(150)
    expect(raf.mock.calls.length).toBe(before + 1)
    expect(document.documentElement.style.minHeight).toBe('')
    vi.advanceTimersByTime(2000)
    expect(raf.mock.calls.length).toBe(before + 2)
    off()
    expect(document.documentElement.dataset.standalone).toBeUndefined()
  })
})

describe('installViewportDebug', () => {
  afterEach(() => window.history.replaceState(null, '', '/'))

  it('is off by default', () => {
    const off = installViewportDebug()
    expect(document.getElementById('viewport-debug')).toBeNull()
    off()
  })

  it('shows the readout with ?debug=viewport', () => {
    window.history.replaceState(null, '', '/?debug=viewport')
    const off = installViewportDebug()
    const text = document.getElementById('viewport-debug')?.textContent ?? ''
    expect(text).toContain('innerHeight')
    expect(text).toContain('100dvh')
    expect(text).toContain('inset top')
    off()
    expect(document.getElementById('viewport-debug')).toBeNull()
  })
})
