/**
 * The installed iOS web app can launch with a viewport one status bar short:
 * innerHeight, 100dvh and fixed bottom:0 all stop above the real screen edge
 * and the tab bar floats over an empty band until something forces a relayout.
 * The CSS half of the fix is in styles/index.css (a 100vh root when installed);
 * this is the JS half: flag the installed app and nudge the layout again when
 * the page is shown, comes back to the foreground or the viewport changes.
 */

/** isStandalone is true in an installed web app. iOS 26 can report the display-mode media query as false, so navigator.standalone counts too. */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  const nav = window.navigator as Navigator & { standalone?: boolean }
  return nav.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true
}

/** nudgeLayout forces a one-frame reflow with a root one pixel taller than the viewport. */
export function nudgeLayout(root: HTMLElement = document.documentElement): void {
  root.style.minHeight = 'calc(100vh + 1px)'
  void root.offsetHeight
  requestAnimationFrame(() => {
    root.style.minHeight = ''
  })
}

/** installStandaloneViewport flags the installed app and re-runs layout on launch events. Returns the cleanup. */
export function installStandaloneViewport(): () => void {
  if (typeof window === 'undefined' || !isStandalone()) return () => {}
  const root = document.documentElement
  root.dataset.standalone = ''
  const nudge = () => nudgeLayout(root)
  const onVisible = () => {
    if (document.visibilityState === 'visible') nudge()
  }
  // The first measurement can be short; a few late nudges catch the correction iOS applies after launch.
  const timers = [150, 600, 1500].map((ms) => window.setTimeout(nudge, ms))
  window.addEventListener('pageshow', nudge)
  window.addEventListener('orientationchange', nudge)
  window.addEventListener('resize', nudge)
  document.addEventListener('visibilitychange', onVisible)
  nudge()
  return () => {
    timers.forEach((t) => window.clearTimeout(t))
    window.removeEventListener('pageshow', nudge)
    window.removeEventListener('orientationchange', nudge)
    window.removeEventListener('resize', nudge)
    document.removeEventListener('visibilitychange', onVisible)
    delete root.dataset.standalone
  }
}
