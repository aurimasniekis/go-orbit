import * as React from 'react'

interface Sentinel {
  released: boolean
  release: () => Promise<void>
  addEventListener: (type: 'release', fn: () => void) => void
}
type WakeLockNavigator = Navigator & { wakeLock?: { request: (type: 'screen') => Promise<Sentinel> } }

/**
 * useWakeLock keeps the screen on while `enabled` (the shopping list in a
 * shop). The browser drops the lock when the page is hidden, so it is taken
 * again when the page comes back. `supported` is false where the Screen Wake
 * Lock API is missing (older iOS); the toggle hides then.
 */
export function useWakeLock(enabled: boolean): { supported: boolean; active: boolean } {
  const supported = typeof navigator !== 'undefined' && !!(navigator as WakeLockNavigator).wakeLock
  const [active, setActive] = React.useState(false)

  React.useEffect(() => {
    if (!enabled || !supported) return
    let sentinel: Sentinel | null = null
    let cancelled = false
    const acquire = async () => {
      if (document.visibilityState !== 'visible' || (sentinel && !sentinel.released)) return
      try {
        const s = await (navigator as WakeLockNavigator).wakeLock!.request('screen')
        if (cancelled) {
          void s.release()
          return
        }
        sentinel = s
        setActive(true)
        s.addEventListener('release', () => setActive(false))
      } catch {
        // Denied (battery saver, not focused): the toggle shows it as off.
        setActive(false)
      }
    }
    void acquire()
    const onVisible = () => void acquire()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      if (sentinel && !sentinel.released) void sentinel.release()
      setActive(false)
    }
  }, [enabled, supported])

  return { supported, active }
}
