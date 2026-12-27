import * as React from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { storeServerItem } from '@/features/items/cache'
import { plainRepeatMessage } from '@/features/items/repeat'
import { csrfToken, setOfflineHandler, type OfflineRequest } from '@/lib/api/client'
import { sessionQuery, type SessionInfo as Session } from '@/lib/session'
import { classify, isItem, isPendingItem, isQueued, overlay, prepare, randomKey } from './items'
import { clearPersisted, restore, sessionUser, startPersisting } from './persist'
import { OfflineQueue, type FlushResult, type Notice, type QueueState } from './queue'

export { isPendingItem, isQueued, randomKey }
export type { FlushResult, QueueState }

/**
 * The offline layer for the page:
 *  - the write queue (queue.ts) behind lib/api/client.ts: item changes made
 *    offline, or that fail to reach the server, are queued and answered with
 *    the optimistic copy; they replay in order on `online`, on start, when
 *    the app comes back to the foreground, through Background Sync where the
 *    browser has it, and from "Retry now";
 *  - the persisted query cache (persist.ts), restored before the first render.
 */

export const SYNC_TAG = 'orbit-offline-queue'
const BACKOFF_MS = [5_000, 15_000, 30_000, 60_000, 120_000]

let queue: OfflineQueue | null = null
let client: QueryClient | null = null
let retryTimer: ReturnType<typeof setTimeout> | undefined
let retries = 0
let applyingOverlay = false

const listeners = new Set<() => void>()
let snapshot: { pending: number; flushing: boolean } = { pending: 0, flushing: false }

function emit() {
  const next = { pending: queue?.count() ?? 0, flushing: queue?.getState().flushing ?? false }
  if (next.pending === snapshot.pending && next.flushing === snapshot.flushing) return
  snapshot = next
  listeners.forEach((l) => l())
}

/** getQueue returns the page's queue (after startOffline). */
export function getQueue(): OfflineQueue | null {
  return queue
}

async function sessionFor(force: boolean) {
  const qc = client!
  let s = qc.getQueryData<Session>(['session'])
  if (force || !csrfToken() || !s) s = await qc.fetchQuery({ ...sessionQuery, staleTime: 0 })
  if (!s?.authenticated || s.limit) return null
  return { csrf: csrfToken(), userId: s.user?.id }
}

/** handle is the lib/api/client.ts hook: queue the write when it cannot (or must not yet) go out. */
function handle(r: OfflineRequest): Promise<unknown> | undefined {
  if (!queue || !client) return undefined
  const c = classify(r.method, r.path, r.body, r.optIn)
  if (!c) return undefined
  if (r.phase === 'before') {
    const waiting = c.itemId ? queue.hasPendingFor(c.itemId) : false
    if (navigator.onLine !== false && !waiting) return undefined
  }
  const p = prepare(client, c, r.method, r.path, r.body, r.ifMatch, new Date(), r.idempotencyKey)
  if (!p) return undefined
  // A failure while the browser says it is online may have reached the server.
  const ambiguous = r.phase === 'failed' && navigator.onLine !== false
  const userId = sessionUser(client)
  return queue.enqueue({ ...p.request, ambiguous, userId }).then(() => {
    if (c.kind === 'create') showPending()
    scheduleSync()
    if (navigator.onLine !== false) scheduleRetry()
    return p.response
  })
}

/** showPending puts stand-ins for items created offline into the lists they belong in (pending.ts, loaded on demand). */
function showPending() {
  const qc = client
  const pending = queue?.pending() ?? []
  if (!qc || !pending.some((p) => p.kind === 'create')) return
  void import('./pending').then((m) => {
    applyingOverlay = true
    try {
      m.showPendingCreates(qc, queue?.pending() ?? [])
    } finally {
      applyingOverlay = false
    }
  })
}

function scheduleSync() {
  if (!('serviceWorker' in navigator)) return
  void navigator.serviceWorker.getRegistration().then((reg) => {
    const sync = (reg as (ServiceWorkerRegistration & { sync?: { register: (tag: string) => Promise<void> } }) | undefined)?.sync
    return sync?.register(SYNC_TAG)
  }).catch(() => undefined)
}

function scheduleRetry() {
  if (retryTimer) return
  const delay = BACKOFF_MS[Math.min(retries, BACKOFF_MS.length - 1)]!
  retries++
  retryTimer = setTimeout(() => {
    retryTimer = undefined
    void flushNow()
  }, delay)
}

/** flushNow replays the queue now (online event, start, "Retry now"). */
export async function flushNow(): Promise<FlushResult | undefined> {
  if (!queue) return undefined
  clearTimeout(retryTimer)
  retryTimer = undefined
  const before = queue.count()
  const r = await queue.flush()
  await showNotices()
  if (r.applied || r.dropped) invalidateAll()
  if (r.outcome === 'drained') {
    retries = 0
    if (before > 0 && r.applied > 0) toast.success(r.applied === 1 ? 'Offline change synced.' : `${r.applied} offline changes synced.`)
  } else if ((r.outcome === 'retry' || r.outcome === 'offline') && r.remaining > 0 && navigator.onLine !== false) {
    scheduleRetry()
  }
  return r
}

function invalidateAll() {
  const qc = client
  if (!qc) return
  for (const key of [['items'], ['views'], ['label-keys'], ['tags'], ['mentions']]) void qc.invalidateQueries({ queryKey: key })
}

const KIND_TEXT: Record<string, string> = {
  create: 'was not created',
  complete: 'was not completed',
  reopen: 'was not reopened',
  triage: 'was not triaged',
  snooze: 'was not snoozed',
  update: 'was not updated',
}

/** noticeText is the toast for a queued change the server refused. */
export function noticeText(n: Pick<Notice, 'reason' | 'kind' | 'title' | 'message'>): string {
  const what = n.title ? `“${n.title}”` : 'An offline change'
  if (n.reason === 'conflict') return `${what} changed elsewhere, so your offline change was not applied.`
  return `${what} ${KIND_TEXT[n.kind] ?? 'was not saved'}: ${plainRepeatMessage(n.message) ?? n.message}`
}

async function showNotices() {
  if (!queue) return
  let notices: Notice[]
  try {
    notices = await queue.takeNotices()
  } catch {
    return
  }
  for (const n of notices) toast.error(noticeText(n), { duration: 12_000 })
  if (notices.length) invalidateAll()
}

function onApplied(_e: unknown, body: unknown) {
  if (client && isItem(body)) storeServerItem(client, body)
}

/**
 * startOffline restores the persisted cache and starts the queue. With a
 * connection it fetches the session first, so another user's copy is never
 * shown; without one it restores the stored session too. Resolves within
 * `timeoutMs` either way.
 */
export async function startOffline(qc: QueryClient, opts: { timeoutMs?: number } = {}): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  client = qc
  queue = new OfflineQueue({ session: sessionFor, onApplied })
  queue.subscribe(() => emit())
  setOfflineHandler(handle)

  const restored = (async () => {
    let userId: string | undefined
    if (navigator.onLine !== false) {
      try {
        const s = await qc.fetchQuery({ ...sessionQuery, staleTime: 0, retry: false })
        if (!s.authenticated || s.limit) {
          await clearPersisted()
          return
        }
        userId = s.user?.id
      } catch {
        userId = undefined
      }
    }
    await restore(qc, { userId })
  })().catch(() => undefined)
  await Promise.race([restored, new Promise((r) => setTimeout(r, opts.timeoutMs ?? 4000))])

  startPersisting(qc, {
    onUserChange: (userId) => {
      if (!userId) return
      // Someone else signed in: forget the previous user's lists and pending changes.
      for (const key of [['items'], ['views'], ['label-keys']]) qc.removeQueries({ queryKey: key })
      void queue?.clear(userId)
    },
  })

  // Re-apply waiting changes whenever item data arrives from the server.
  qc.getQueryCache().subscribe((e) => {
    if (applyingOverlay || e.type !== 'updated' || e.action.type !== 'success' || e.query.queryKey[0] !== 'items') return
    const pending = queue?.pending() ?? []
    if (!pending.length) return
    applyingOverlay = true
    try {
      overlay(qc, pending)
    } finally {
      applyingOverlay = false
    }
    showPending()
  })

  window.addEventListener('online', () => {
    retries = 0
    void flushNow()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && queue && queue.count() > 0 && navigator.onLine !== false) void flushNow()
  })
  void queue.ready
    .then(() => {
      emit()
      showPending()
      if (navigator.onLine !== false) void flushNow()
      else void showNotices()
    })
    .catch(() => undefined) // No IndexedDB (private mode): writes fail offline as before.
}

/** refreshFromWorker picks up what the service worker did (replayed the queue, ran a notification action). */
export async function refreshFromWorker(): Promise<void> {
  await queue?.refresh().catch(() => undefined)
  await showNotices()
  invalidateAll()
}

function subscribe(cb: () => void) {
  listeners.add(cb)
  return () => void listeners.delete(cb)
}

/** useOfflineQueue reports the writes waiting to sync, and replays them on demand. */
export function useOfflineQueue(): { pending: number; flushing: boolean; retry: () => void } {
  const s = React.useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  )
  return { pending: s.pending, flushing: s.flushing, retry: () => void flushNow() }
}
