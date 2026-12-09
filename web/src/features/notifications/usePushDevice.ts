import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { isStandalone } from '@/lib/platform'
import { currentSubscription, isIOS, permission, pushState, pushSupported, registration, thisDeviceId, type PushFacts, type PushState } from '@/lib/push'
import { pushSubscriptionsQuery, vapidEnabledQuery } from './api'

interface Local {
  /** A service worker is registered (production builds only). */
  worker: boolean
  hasSubscription: boolean
  deviceId?: string
  permission: PushFacts['permission']
}

async function readLocal(): Promise<Local> {
  const worker = !!(await registration())
  const [sub, deviceId] = await Promise.all([currentSubscription(), thisDeviceId()])
  return { worker, hasSubscription: !!sub, deviceId, permission: permission() }
}

export interface PushDevice {
  state: PushState | 'loading'
  /** Why push is unsupported, when it is. */
  reason?: 'browser' | 'worker'
  ios: boolean
  /** Server id of this device's subscription, when the server lists it. */
  deviceId?: string
  refresh: () => Promise<void>
}

/**
 * usePushDevice derives this device's web push state from the browser
 * (support, permission, subscription) and the server (push enabled, the
 * subscription list). It re-reads when the app comes back to the
 * foreground, since permission is changed in system settings.
 */
export function usePushDevice(): PushDevice {
  const [local, setLocal] = React.useState<Local>()
  const vapid = useQuery(vapidEnabledQuery)
  const subs = useQuery(pushSubscriptionsQuery)
  const refresh = React.useCallback(async () => setLocal(await readLocal()), [])
  React.useEffect(() => {
    void refresh()
    const onVisible = () => document.visibilityState === 'visible' && void refresh()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh])

  const ios = isIOS()
  const standalone = isStandalone()
  if (!local) return { state: 'loading', ios, refresh }
  const registered = !!local.deviceId && !!subs.data?.some((s) => s.id === local.deviceId)
  const supported = pushSupported() && local.worker
  const state = pushState({
    supported,
    ios,
    standalone,
    permission: local.permission,
    hasSubscription: local.hasSubscription,
    registered,
    serverEnabled: vapid.data ?? null,
  })
  return {
    state: state === 'ready' && subs.isPending ? 'loading' : state,
    reason: state === 'unsupported' ? (pushSupported() ? 'worker' : 'browser') : undefined,
    ios,
    deviceId: registered ? local.deviceId : undefined,
    refresh,
  }
}
