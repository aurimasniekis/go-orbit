import * as React from 'react'

/** isApplePlatform is true on macOS and iOS, where ⌘ is the shortcut modifier. */
export function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  const p = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? ''
  return /mac|iphone|ipad|ipod/i.test(p) || /Mac OS X|iPhone|iPad/.test(navigator.userAgent)
}

/** isStandalone is true when Orbit runs as an installed PWA. */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
}

export function useMediaQuery(query: string): boolean {
  const subscribe = React.useCallback(
    (cb: () => void) => {
      const m = window.matchMedia(query)
      m.addEventListener('change', cb)
      return () => m.removeEventListener('change', cb)
    },
    [query],
  )
  return React.useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  )
}

/**
 * The shell layout: `mobile` below 768 px (and the installed PWA on touch
 * screens below 1024 px), `rail` from 768 px (sidebar collapsed to icons),
 * `desktop` from 1024 px.
 */
export type LayoutMode = 'mobile' | 'rail' | 'desktop'

export const MOBILE_QUERY = '(max-width: 767.98px), (display-mode: standalone) and (pointer: coarse) and (max-width: 1023.98px)'
export const DESKTOP_QUERY = '(min-width: 1024px)'

export function useLayoutMode(): LayoutMode {
  const mobile = useMediaQuery(MOBILE_QUERY)
  const desktop = useMediaQuery(DESKTOP_QUERY)
  if (mobile) return 'mobile'
  return desktop ? 'desktop' : 'rail'
}

export function useIsMobile(): boolean {
  return useMediaQuery(MOBILE_QUERY)
}
