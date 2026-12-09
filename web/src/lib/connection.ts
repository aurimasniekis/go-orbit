import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { ApiError } from './api/client'
import { sessionQuery } from './session'
import { useWatchState } from './watch'

export type ConnectionState = 'online' | 'offline' | 'reconnecting'

function subscribe(cb: () => void) {
  window.addEventListener('online', cb)
  window.addEventListener('offline', cb)
  return () => {
    window.removeEventListener('online', cb)
    window.removeEventListener('offline', cb)
  }
}

/**
 * useConnection reports whether Orbit can reach its server: the browser's
 * online flag, the last session probe and the live-changes stream (/watch,
 * lib/watch.ts). While the stream is open, changes made elsewhere arrive on their own.
 */
export function useConnection(): { state: ConnectionState; label: string } {
  const online = React.useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  )
  const session = useQuery({ ...sessionQuery, refetchInterval: 60_000, refetchIntervalInBackground: false })
  const watch = useWatchState()
  const unreachable = session.error instanceof ApiError && session.error.code === 'network_error'
  if (!online || watch === 'offline') return { state: 'offline', label: 'Offline' }
  if (unreachable || watch === 'reconnecting') return { state: 'reconnecting', label: 'Reconnecting…' }
  if (watch === 'connecting') return { state: 'reconnecting', label: 'Connecting…' }
  return { state: 'online', label: 'Connected' }
}
