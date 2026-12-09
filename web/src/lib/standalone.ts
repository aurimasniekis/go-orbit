/**
 * The installed iOS web app can launch with a viewport one status bar short
 * (WebKit bug 317153): innerHeight, 100dvh and fixed bottom:0 all stop above
 * the real screen edge and the tab bar floats over an empty band until
 * something forces a relayout. Under apple-mobile-web-app-status-bar-style
 * "default" 100vh is itself too tall by a status bar (WebKit bug 316008).
 * The CSS half of the fix is in styles/index.css (a root of
 * min(100vh, 100dvh + top inset) when installed); this is the JS half, for iOS
 * installed apps only: flag the installed app and nudge the layout again when
 * the page is shown, comes back to the foreground or the viewport changes.
 * ?debug=viewport shows the numbers on screen.
 */

const ROOT_HEIGHT = 'min(100vh, calc(100dvh + env(safe-area-inset-top)))'

/** isStandalone is true in an installed iOS web app. iOS 26 can report the display-mode media query as false, so navigator.standalone is the signal; other platforms are left alone. */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  const nav = window.navigator as Navigator & { standalone?: boolean }
  return nav.standalone === true
}

/** nudgeLayout forces a one-frame reflow with a root one pixel taller than the viewport. */
export function nudgeLayout(root: HTMLElement = document.documentElement): void {
  root.style.minHeight = `calc(${ROOT_HEIGHT} + 1px)`
  void root.offsetHeight
  requestAnimationFrame(() => {
    root.style.minHeight = ''
  })
}

function probe(css: string): number {
  const el = document.createElement('div')
  el.style.cssText = `position:fixed;visibility:hidden;pointer-events:none;height:${css}`
  document.body.appendChild(el)
  const h = el.getBoundingClientRect().height
  el.remove()
  return Math.round(h)
}

/** viewportReport lists the measurements that decide the app height. */
export function viewportReport(): string {
  const vv = window.visualViewport
  return [
    `innerHeight ${window.innerHeight}  visualViewport ${vv ? Math.round(vv.height) : '-'}`,
    `100vh ${probe('100vh')}  100dvh ${probe('100dvh')}  100svh ${probe('100svh')}`,
    `screen ${screen.width}x${screen.height}  standalone ${isStandalone()}`,
    `inset top ${probe('env(safe-area-inset-top)')} bottom ${probe('env(safe-area-inset-bottom)')} left ${probe('env(safe-area-inset-left)')} right ${probe('env(safe-area-inset-right)')}`,
    `html ${Math.round(document.documentElement.getBoundingClientRect().height)}`,
  ].join('\n')
}

/** installViewportDebug shows a live readout when the URL has ?debug=viewport. Returns the cleanup. */
export function installViewportDebug(): () => void {
  if (typeof window === 'undefined' || new URLSearchParams(window.location.search).get('debug') !== 'viewport') return () => {}
  const out = document.createElement('pre')
  out.id = 'viewport-debug'
  out.setAttribute('aria-hidden', 'true')
  document.body.appendChild(out)
  const update = () => {
    out.textContent = viewportReport()
  }
  update()
  window.addEventListener('resize', update)
  window.addEventListener('pageshow', update)
  const timer = window.setInterval(update, 1000)
  return () => {
    window.clearInterval(timer)
    window.removeEventListener('resize', update)
    window.removeEventListener('pageshow', update)
    out.remove()
  }
}

/** installStandaloneViewport flags the installed iOS app and re-runs layout on launch events. Returns the cleanup. */
export function installStandaloneViewport(): () => void {
  if (typeof window === 'undefined' || !isStandalone()) return () => {}
  const root = document.documentElement
  root.dataset.standalone = ''
  let pending = 0
  const nudge = () => {
    window.clearTimeout(pending)
    pending = window.setTimeout(() => nudgeLayout(root), 100)
  }
  const onVisible = () => {
    if (document.visibilityState === 'visible') nudge()
  }
  // The first measurement can be short; one late nudge catches the correction iOS applies after launch.
  const late = window.setTimeout(() => nudgeLayout(root), 800)
  window.addEventListener('pageshow', nudge)
  window.addEventListener('orientationchange', nudge)
  window.addEventListener('resize', nudge)
  document.addEventListener('visibilitychange', onVisible)
  nudgeLayout(root)
  return () => {
    window.clearTimeout(late)
    window.clearTimeout(pending)
    window.removeEventListener('pageshow', nudge)
    window.removeEventListener('orientationchange', nudge)
    window.removeEventListener('resize', nudge)
    document.removeEventListener('visibilitychange', onVisible)
    delete root.dataset.standalone
  }
}
