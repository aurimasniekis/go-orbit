import { api, ApiError } from '@/lib/api/client'
import { kvDelete, kvGet, kvSet } from '@/lib/offline/idb'
import { isStandalone } from '@/lib/platform'
import { sameKey, urlBase64ToBytes } from '@/lib/push-payload'

/**
 * Web push on this device: what the browser allows, the subscription it
 * holds, and enabling / disabling it against the server
 * (docs/contracts/notifications.md "Web push").
 */

export type PushState =
  /** No service worker, Push API or Notification API here. */
  | 'unsupported'
  /** iPhone / iPad in the browser: iOS only delivers push to the installed app. */
  | 'needs-install'
  /** The server has web push switched off (push.enabled). */
  | 'server-off'
  /** Never asked. */
  | 'default'
  /** The user blocked notifications for Orbit. */
  | 'denied'
  /** Allowed, but this device has no subscription the server knows. */
  | 'ready'
  /** This device receives notifications. */
  | 'subscribed'

export interface PushFacts {
  supported: boolean
  ios: boolean
  standalone: boolean
  permission: NotificationPermission | 'unknown'
  /** The browser holds a push subscription. */
  hasSubscription: boolean
  /** The server lists the subscription this device registered. */
  registered: boolean
  /** null while unknown. */
  serverEnabled: boolean | null
}

/** pushState is the device state machine (pure, so it is testable). */
export function pushState(f: PushFacts): PushState {
  if (f.ios && !f.standalone) return 'needs-install'
  if (!f.supported) return 'unsupported'
  if (f.serverEnabled === false) return 'server-off'
  if (f.permission === 'denied') return 'denied'
  if (f.permission !== 'granted') return 'default'
  return f.hasSubscription && f.registered ? 'subscribed' : 'ready'
}

export function isIOS(nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> = navigator): boolean {
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)
}

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

/** deviceLabel names this device for the subscription list ("iPhone", "Mac · Chrome"). */
export function deviceLabel(ua: string = navigator.userAgent, standalone: boolean = isStandalone()): string {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'Browser'
  if (os === 'iPhone' || os === 'iPad') return standalone ? `${os} app` : os
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : ''
  const base = browser ? `${os} · ${browser}` : os
  return standalone ? `${base} app` : base
}

/** The server's id for this device's subscription, kept to mark "This device". */
const DEVICE_KEY = 'push-subscription-id'
/** The label, reused by the service worker when it resubscribes. */
const LABEL_KEY = 'push-label'

export function thisDeviceId(): Promise<string | undefined> {
  return kvGet<string>(DEVICE_KEY).catch(() => undefined)
}

/**
 * registration returns the active service worker registration. On a first
 * visit the worker registers on `load`, so wait for it briefly; development
 * builds have none and resolve undefined after `waitMs`.
 */
export async function registration(waitMs = 3000): Promise<ServiceWorkerRegistration | undefined> {
  if (!pushSupported()) return undefined
  const now = await navigator.serviceWorker.getRegistration('/').catch(() => undefined)
  if (now?.active) return now
  return Promise.race([navigator.serviceWorker.ready, new Promise<undefined>((r) => setTimeout(() => r(undefined), waitMs))]).catch(() => undefined)
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await registration()
  return (await reg?.pushManager.getSubscription().catch(() => null)) ?? null
}

export function permission(): NotificationPermission | 'unknown' {
  return typeof Notification === 'undefined' ? 'unknown' : Notification.permission
}

export class PushError extends Error {}

/**
 * subscribeRefusal turns subscribe-push's refusals into a message for the
 * person enabling notifications (notifications.md "Web push"): 422 for a push
 * service the server does not send to (it names `push.allowed_hosts`, the
 * setting that adds one), 409 when push is off. undefined for other errors.
 */
export function subscribeRefusal(e: unknown, endpoint: string | undefined): string | undefined {
  if (!(e instanceof ApiError)) return undefined
  if (e.status === 409) return 'Push notifications are turned off on this server.'
  if (e.status !== 422) return undefined
  let host: string
  try {
    host = endpoint ? new URL(endpoint).hostname : ''
  } catch {
    host = ''
  }
  const service = host ? `This browser’s push service (${host})` : 'This browser’s push service'
  const msg = e.fieldErrors().endpoint ?? ''
  if (/allowed_hosts/.test(msg) || /known web push service/.test(msg)) {
    return `${service} is not one Orbit sends to. Whoever runs this server can add it to push.allowed_hosts.`
  }
  if (msg) return `${service} was refused: it ${msg}.`
  return `This browser’s push subscription was refused: ${e.message}`
}

/**
 * enablePush asks for permission (call it straight from a tap: iOS only
 * shows the prompt inside a user gesture), subscribes with the server's VAPID
 * key and registers the subscription. Resolves with the server id.
 */
export async function enablePush(label: string = deviceLabel()): Promise<string> {
  // Ask first, before any await, so the request keeps the user gesture.
  const asked = Notification.permission === 'granted' ? Promise.resolve<NotificationPermission>('granted') : Notification.requestPermission()
  const perm = await asked
  if (perm !== 'granted') throw new PushError(perm === 'denied' ? 'Notifications are blocked for Orbit in this browser.' : 'Notifications were not allowed.')
  const reg = await registration()
  if (!reg) throw new PushError('The Orbit service worker is not running. Reload the page and try again.')
  const { public_key } = await api<{ public_key: string }>('/push/vapid-key')
  const key = urlBase64ToBytes(public_key)
  let sub = await reg.pushManager.getSubscription()
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe().catch(() => false)
    sub = null
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  const json = sub.toJSON()
  let created: { id: string }
  try {
    created = await api<{ id: string }>('/push/subscriptions', { method: 'POST', body: { endpoint: json.endpoint, keys: json.keys, label } })
  } catch (e) {
    const refused = subscribeRefusal(e, json.endpoint)
    if (!refused) throw e
    // The server will never send to it: do not leave a subscription in the browser.
    await sub.unsubscribe().catch(() => false)
    throw new PushError(refused)
  }
  await kvSet(DEVICE_KEY, created.id).catch(() => undefined)
  await kvSet(LABEL_KEY, label).catch(() => undefined)
  return created.id
}

/** disablePush removes this device's subscription on the server and in the browser. */
export async function disablePush(): Promise<void> {
  const id = await thisDeviceId()
  if (id) {
    try {
      await api(`/push/subscriptions/${encodeURIComponent(id)}`, { method: 'DELETE' })
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e
    }
  }
  await forgetThisDevice()
}

/** forgetThisDevice drops the browser subscription after the server one was removed. */
export async function forgetThisDevice(): Promise<void> {
  const sub = await currentSubscription()
  await sub?.unsubscribe().catch(() => false)
  await kvDelete(DEVICE_KEY).catch(() => undefined)
}

/**
 * listenForWorkerMessages handles messages from the service worker: a
 * notification tap routes the open window inside the app, and replayed or
 * acted-on changes refresh what is on screen.
 */
export function listenForWorkerMessages(handlers: { navigate: (url: string) => void; changed: () => void }): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => {}
  const onMessage = (e: MessageEvent) => {
    const d = e.data as { type?: string; url?: unknown } | undefined
    if (d?.type === 'ORBIT_NAVIGATE' && typeof d.url === 'string' && d.url.startsWith('/') && !d.url.startsWith('//')) handlers.navigate(d.url)
    else if (d?.type === 'ORBIT_ITEM_CHANGED' || d?.type === 'ORBIT_QUEUE_REPLAYED') handlers.changed()
  }
  navigator.serviceWorker.addEventListener('message', onMessage)
  navigator.serviceWorker.startMessages?.()
  return () => navigator.serviceWorker.removeEventListener('message', onMessage)
}
