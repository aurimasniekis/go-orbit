import * as React from 'react'
import { isStandalone } from './platform'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: BeforeInstallPromptEvent | null = null
const listeners = new Set<() => void>()
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferred = e as BeforeInstallPromptEvent
    listeners.forEach((l) => l())
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    listeners.forEach((l) => l())
  })
}

export type InstallState = 'installed' | 'promptable' | 'ios' | 'unsupported'

/** useInstall says how Orbit can be installed on this device, and offers the browser prompt where there is one. */
export function useInstall(): { state: InstallState; prompt: () => Promise<void> } {
  const [, force] = React.useReducer((n: number) => n + 1, 0)
  React.useEffect(() => {
    listeners.add(force)
    return () => void listeners.delete(force)
  }, [])
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const state: InstallState = isStandalone() ? 'installed' : deferred ? 'promptable' : ios ? 'ios' : 'unsupported'
  return {
    state,
    prompt: async () => {
      if (!deferred) return
      await deferred.prompt()
      deferred = null
      force()
    },
  }
}
