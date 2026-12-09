import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installStandaloneViewport, isStandalone } from './standalone'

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
  it('has the status-bar fill element', () => {
    expect(html).toContain('<div id="status-fill"')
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
  it('uses a 100vh root when installed', () => {
    expect(css).toMatch(/@media \(display-mode: standalone\)\s*{\s*html\s*{\s*min-height: 100vh/)
    expect(css).toMatch(/html\[data-standalone\]\s*{\s*min-height: 100vh/)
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

  it('flags the installed app and nudges the layout on pageshow', () => {
    vi.useFakeTimers()
    Object.defineProperty(window.navigator, 'standalone', { value: true, configurable: true })
    const raf = vi.fn((cb: FrameRequestCallback) => (cb(0), 1))
    vi.stubGlobal('requestAnimationFrame', raf)
    expect(isStandalone()).toBe(true)
    const off = installStandaloneViewport()
    expect(document.documentElement.dataset.standalone).toBe('')
    const before = raf.mock.calls.length
    window.dispatchEvent(new Event('pageshow'))
    expect(raf.mock.calls.length).toBe(before + 1)
    expect(document.documentElement.style.minHeight).toBe('')
    vi.advanceTimersByTime(2000)
    expect(raf.mock.calls.length).toBe(before + 4)
    off()
    expect(document.documentElement.dataset.standalone).toBeUndefined()
  })
})
