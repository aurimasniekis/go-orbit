/// <reference lib="webworker" />
/**
 * Orbit service worker (built by vite-plugin-pwa with injectManifest).
 *
 * - App shell: precaches the built assets and answers page navigations with
 *   the cached index.html.
 * - Attachment thumbnails: cache-first in a size-capped cache, so lists show
 *   their pictures offline. The page deletes the cache on sign-out.
 * - Web push: shows reminders, sets the app badge, runs Done / Snooze 1h from
 *   the notification with the browser session, and resubscribes when the
 *   push service rotates the subscription.
 * - Background Sync: replays the offline write queue (lib/offline/queue.ts)
 *   where the browser supports it (not Safari; the page replays there).
 *
 * Nothing else under /api (sessions, auth, OIDC redirects, data) is cached
 * or intercepted; those requests go straight to the network.
 */
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { kvGet } from './lib/offline/idb'
import { OfflineQueue } from './lib/offline/queue'
import { actionPath, parsePayload, planNotification, safePath, sameKey, urlBase64ToBytes, type NotificationData } from './lib/push-payload'

declare const self: ServiceWorkerGlobalScope

/**
 * Paths the worker must never answer, even for navigations. /sign-in stays on
 * the network because the server may redirect it straight to single sign-on;
 * /oauth/ and /.well-known/ are server endpoints (an app's authorization
 * request must reach the server, not the app shell).
 */
const NETWORK_ONLY = [/^\/api\//, /^\/healthz/, /^\/readyz/, /^\/metrics/, /^\/sign-in/, /^\/oauth\//, /^\/\.well-known\//]

/** Keep in step with lib/offline (persist.ts THUMBS_CACHE, index.ts SYNC_TAG). */
const THUMBS_CACHE = 'orbit-thumbs'
const SYNC_TAG = 'orbit-offline-queue'
const THUMBS_MAX_ENTRIES = 400
const THUMBS_MAX_BYTES = 40 * 1024 * 1024
const API = '/api/v1'

cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: NETWORK_ONLY }))

// ---------- thumbnails ----------

const THUMB = /^\/api\/v1\/attachments\/att_[0-9A-Za-z]{1,64}\/thumb$/

let trimming = false
async function trimThumbs(cache: Cache) {
  if (trimming) return
  trimming = true
  try {
    const keys = await cache.keys() // insertion order: oldest first
    let bytes = 0
    const sizes: number[] = []
    for (const k of keys) {
      const r = await cache.match(k)
      const n = Number(r?.headers.get('Content-Length') ?? 0) || 0
      sizes.push(n)
      bytes += n
    }
    let count = keys.length
    for (let i = 0; i < keys.length && (count > THUMBS_MAX_ENTRIES || bytes > THUMBS_MAX_BYTES); i++) {
      await cache.delete(keys[i]!)
      count--
      bytes -= sizes[i]!
    }
  } finally {
    trimming = false
  }
}

registerRoute(
  ({ url, request }) => url.origin === self.location.origin && request.method === 'GET' && THUMB.test(url.pathname),
  async ({ request }) => {
    const cache = await caches.open(THUMBS_CACHE)
    const hit = await cache.match(request)
    if (hit) return hit
    const res = await fetch(request)
    if (res.status === 200 && res.type === 'basic') {
      await cache.put(request, res.clone())
      void trimThumbs(cache)
    }
    return res
  },
)

// ---------- fonts ----------

/**
 * Font subsets left out of the precache (vite.config.ts globIgnores:
 * cyrillic, greek, vietnamese) load when a page needs them and are kept here
 * for offline use. Their names carry a content hash, so cache-first is safe.
 */
const FONTS_CACHE = 'orbit-fonts'
const FONT = /^\/assets\/[\w.-]+\.woff2$/

registerRoute(
  ({ url, request }) => url.origin === self.location.origin && request.method === 'GET' && FONT.test(url.pathname),
  async ({ request }) => {
    const cache = await caches.open(FONTS_CACHE)
    const hit = await cache.match(request)
    if (hit) return hit
    const res = await fetch(request)
    if (res.status === 200 && res.type === 'basic') await cache.put(request, res.clone())
    return res
  },
)

// ---------- session for API calls ----------

interface SessionBody {
  authenticated?: boolean
  limit?: string
  csrf_token?: string
  user?: { id?: string }
}

/**
 * session asks the server for the session behind the cookie: the worker has
 * no other way to learn the CSRF token. Cookie fetches from the worker are
 * same-origin and carry an Origin header, which the CSRF check accepts.
 * Throws when the server cannot be reached.
 */
async function session(): Promise<{ csrf: string; userId?: string } | null> {
  const res = await fetch(`${API}/session`, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
  if (!res.ok) return null
  const s = (await res.json()) as SessionBody
  if (!s.authenticated || s.limit || !s.csrf_token) return null
  return { csrf: s.csrf_token, userId: s.user?.id }
}

async function post(path: string, body?: unknown): Promise<Response | null> {
  const s = await session().catch(() => null)
  if (!s) return null
  const headers: Record<string, string> = { Accept: 'application/json', 'X-CSRF-Token': s.csrf }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return fetch(API + path, { method: 'POST', credentials: 'same-origin', headers, body: body === undefined ? undefined : JSON.stringify(body) }).catch(() => null)
}

// ---------- push ----------

async function setBadge(n: number | undefined) {
  if (n === undefined) return
  const nav = self.navigator as WorkerNavigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
  try {
    if (n > 0) await nav.setAppBadge?.(n)
    else await nav.clearAppBadge?.()
  } catch {
    // Badging is best effort (permission or platform).
  }
}

self.addEventListener('push', (event) => {
  let text: string | undefined
  try {
    text = event.data?.text()
  } catch {
    text = undefined
  }
  const maxActions = (globalThis as { Notification?: { maxActions?: number } }).Notification?.maxActions ?? 0
  const plan = planNotification(parsePayload(text), self.location.origin, maxActions)
  // Every push must show a notification (Safari revokes silent subscriptions).
  event.waitUntil(Promise.all([self.registration.showNotification(plan.title, plan.options as NotificationOptions), setBadge(plan.badge)]))
})

/** openOrFocus brings an Orbit window forward and routes it to `path`, or opens one. */
async function openOrFocus(path: string) {
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const mine = all.filter((c) => new URL(c.url).origin === self.location.origin)
  const client = mine.find((c) => c.focused) ?? mine.find((c) => c.visibilityState === 'visible') ?? mine[0]
  if (client) {
    // The page navigates inside the app (no reload); see lib/push.ts listenForWorkerMessages.
    client.postMessage({ type: 'ORBIT_NAVIGATE', url: path })
    try {
      await client.focus()
    } catch {
      // Focus may be refused without a user gesture; the notification click counts as one.
    }
    return
  }
  await self.clients.openWindow(path)
}

async function tellClients(message: unknown) {
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  for (const c of all) c.postMessage(message)
}

self.addEventListener('notificationclick', (event) => {
  const n = event.notification
  const data = (n.data ?? {}) as Partial<NotificationData>
  const path = safePath(data.url, self.location.origin)
  n.close()
  const act = actionPath(data, event.action)
  if (!act) {
    event.waitUntil(openOrFocus(path))
    return
  }
  event.waitUntil(
    (async () => {
      const res = await post(act)
      if (res?.ok) {
        // Lists open in a window refresh; nothing else to show.
        await tellClients({ type: 'ORBIT_ITEM_CHANGED', item_id: data.item_id })
        return
      }
      // Signed out, offline or no longer offered: open the item so the user can act there.
      await openOrFocus(path)
    })(),
  )
})

interface PushSubscriptionChangeEvent extends ExtendableEvent {
  readonly oldSubscription: PushSubscription | null
  readonly newSubscription: PushSubscription | null
}

async function resubscribe(e: PushSubscriptionChangeEvent) {
  let sub = e.newSubscription
  if (!sub) {
    const res = await fetch(`${API}/push/vapid-key`, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
    if (!res.ok) return
    const key = urlBase64ToBytes(((await res.json()) as { public_key: string }).public_key)
    const old = e.oldSubscription?.options.applicationServerKey
    if (old && !sameKey(old, key)) return // the server's key changed; the page subscribes again on next visit
    sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  }
  const label = (await kvGet<string>('push-label').catch(() => undefined)) ?? ''
  await post('/push/subscriptions', { ...sub.toJSON(), label })
  // The old endpoint is deleted by the server on its first 404 / 410 from the push service.
}

self.addEventListener('pushsubscriptionchange', ((event: PushSubscriptionChangeEvent) => {
  event.waitUntil(resubscribe(event).catch(() => undefined))
}) as EventListener)

// ---------- offline write queue ----------

interface SyncEvent extends ExtendableEvent {
  readonly tag: string
}

async function replayQueue() {
  const q = new OfflineQueue({ session: () => session() })
  try {
    await q.ready
    const r = await q.flush()
    // Rejecting asks the browser to try the sync again later.
    if (r.outcome === 'offline' || r.outcome === 'retry') throw new Error(`offline queue: ${r.outcome}`)
    if (r.applied || r.dropped) await tellClients({ type: 'ORBIT_QUEUE_REPLAYED' })
  } finally {
    q.close()
  }
}

self.addEventListener('sync', ((event: SyncEvent) => {
  if (event.tag === SYNC_TAG) event.waitUntil(replayQueue())
}) as EventListener)

// The page asks a waiting worker to take over after the user accepts the update.
self.addEventListener('message', (event) => {
  if ((event.data as { type?: string } | undefined)?.type === 'SKIP_WAITING') void self.skipWaiting()
})
