/**
 * Web push payload handling shared by the service worker (src/sw.ts) and its
 * tests. No DOM or worker globals here.
 *
 * Payload (docs/contracts/notifications.md "Web push"):
 *   { notification_id, kind, title, body, item_id, url: "/?item=itm_…",
 *     tag: "item:itm_…", actions: [{ action, title }], badge_count }
 */

export interface PushPayload {
  notification_id?: string
  kind?: string
  title?: string
  body?: string
  item_id?: string
  url?: string
  tag?: string
  actions?: { action: string; title: string }[]
  badge_count?: number
}

export interface NotificationData {
  url: string
  notification_id?: string
  item_id?: string
  actions: string[]
}

export interface NotificationPlan {
  title: string
  options: {
    body: string
    tag?: string
    icon: string
    badge: string
    data: NotificationData
    actions?: { action: string; title: string }[]
    renotify?: boolean
    timestamp: number
  }
  /** Set the app badge to this count (0 clears it); undefined leaves it alone. */
  badge?: number
}

/** Actions the act-on-notification operation accepts. */
export const KNOWN_ACTIONS = ['done', 'snooze_1h', 'tomorrow'] as const

/** parsePayload reads the push message; text that is not JSON becomes the body. */
export function parsePayload(text: string | undefined | null): PushPayload {
  if (!text) return {}
  try {
    const v = JSON.parse(text) as unknown
    return v && typeof v === 'object' ? (v as PushPayload) : { body: String(v) }
  } catch {
    return { body: text }
  }
}

/** safePath keeps a notification link on this origin; anything else opens Today. */
export function safePath(url: string | undefined, origin: string): string {
  if (!url) return '/'
  try {
    const u = new URL(url, origin)
    if (u.origin !== origin) return '/'
    return u.pathname + u.search + u.hash
  } catch {
    return '/'
  }
}

/** planNotification turns a payload into showNotification arguments. `maxActions` is Notification.maxActions (0 where buttons are unsupported). */
export function planNotification(p: PushPayload, origin: string, maxActions: number, now: number = Date.now()): NotificationPlan {
  const actions = (p.actions ?? []).filter((a) => a && typeof a.action === 'string' && (KNOWN_ACTIONS as readonly string[]).includes(a.action) && typeof a.title === 'string')
  const tag = typeof p.tag === 'string' && p.tag ? p.tag : p.notification_id ? `orbit:${p.notification_id}` : undefined
  const plan: NotificationPlan = {
    title: (typeof p.title === 'string' && p.title.trim()) || 'Orbit',
    options: {
      body: typeof p.body === 'string' ? p.body : '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: safePath(p.url, origin), notification_id: p.notification_id, item_id: p.item_id, actions: actions.map((a) => a.action) },
      timestamp: now,
    },
  }
  if (tag) {
    plan.options.tag = tag
    // A reminder that fires again (snoozed) should alert again, not update silently.
    plan.options.renotify = true
  }
  if (maxActions > 0 && actions.length) plan.options.actions = actions.slice(0, maxActions)
  if (typeof p.badge_count === 'number' && Number.isFinite(p.badge_count) && p.badge_count >= 0) plan.badge = Math.floor(p.badge_count)
  return plan
}

/** actionPath is the act-on-notification path for a tapped button, or undefined when it cannot be called. */
export function actionPath(data: Partial<NotificationData> | undefined, action: string): string | undefined {
  if (!action || !data?.notification_id || !(KNOWN_ACTIONS as readonly string[]).includes(action)) return undefined
  if (!/^ntf_[0-9A-Za-z]{1,64}$/.test(data.notification_id)) return undefined
  return `/notifications/${encodeURIComponent(data.notification_id)}/actions/${action}`
}

/** urlBase64ToBytes decodes a VAPID public key for PushManager.subscribe. */
export function urlBase64ToBytes(s: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (s.length % 4)) % 4)
  const b64 = (s + pad).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(b64)
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

/** sameKey compares a subscription's applicationServerKey with the server's VAPID key. */
export function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false
  const x = new Uint8Array(a)
  return x.length === b.length && x.every((v, i) => v === b[i])
}
