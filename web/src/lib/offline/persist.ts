import { dehydrate, hydrate, type DehydratedState, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { DB_NAME, kvDelete, kvGet, kvSet } from './idb'

/**
 * Persists the last-seen item lists, views and label keys (plus a copy of
 * the session without its CSRF token) to IndexedDB, so Orbit opens with
 * them when there is no connection. The copy belongs to one user: it is
 * dropped on sign-out and when another user signs in.
 */

const KEY = 'query-cache'
const VERSION = 1
export const MAX_AGE_MS = 7 * 24 * 3600_000
const PERSISTED = new Set(['items', 'views', 'view-folders', 'label-keys', 'session'])
export const THUMBS_CACHE = 'orbit-thumbs'

interface Persisted {
  v: number
  userId: string
  savedAt: number
  state: DehydratedState
}

interface SessionLike {
  authenticated?: boolean
  limit?: string
  user?: { id?: string }
  csrf_token?: string
  session_id?: string
}

export function isPersisted(key: QueryKey): boolean {
  return typeof key[0] === 'string' && PERSISTED.has(key[0])
}

export function sessionUser(qc: QueryClient): string | undefined {
  const s = qc.getQueryData<SessionLike>(['session'])
  return s?.authenticated && !s.limit ? s.user?.id : undefined
}

/**
 * snapshot dehydrates the persisted queries; undefined when nobody is signed in.
 * A query whose refetch failed still has its last good data and is stored as
 * successful: the server being unreachable must not drop it from the copy.
 */
export function snapshot(qc: QueryClient, now: number = Date.now()): Persisted | undefined {
  const userId = sessionUser(qc)
  if (!userId) return undefined
  const state = dehydrate(qc, { shouldDehydrateQuery: (q) => q.state.data !== undefined && isPersisted(q.queryKey) })
  state.mutations = []
  for (const q of state.queries) {
    delete (q as { meta?: unknown }).meta
    if (q.state.status === 'error') q.state = { ...q.state, status: 'success', error: null, fetchFailureCount: 0, fetchFailureReason: null }
    if (q.queryKey[0] === 'session') {
      // The CSRF token and session id stay in memory only.
      const { csrf_token: _c, session_id: _s, ...rest } = q.state.data as SessionLike
      q.state = { ...q.state, data: rest }
    }
  }
  // JSON round trip: plain data only (structured clone rejects functions; non-enumerable ETags are dropped).
  return { v: VERSION, userId, savedAt: now, state: JSON.parse(JSON.stringify(state)) as DehydratedState }
}

export async function save(qc: QueryClient, dbName: string = DB_NAME): Promise<void> {
  const snap = snapshot(qc)
  if (snap) await kvSet(KEY, snap, dbName)
}

export async function clearPersisted(dbName: string = DB_NAME): Promise<void> {
  await kvDelete(KEY, dbName).catch(() => undefined)
  if (typeof caches !== 'undefined') await caches.delete(THUMBS_CACHE).catch(() => false)
}

/**
 * restore hydrates the persisted copy. With `userId` (the session was
 * fetched first) only that user's copy is used, without the stored session;
 * without it (no connection) the stored session comes back too, so the app
 * opens signed in to read what it last saw.
 *
 * Restored lists are marked stale: the copy is written a moment after a
 * change, so a quick reload can bring back one from before the last write.
 * They show at once and are fetched again when there is a connection.
 */
export async function restore(qc: QueryClient, opts: { userId?: string; now?: number; dbName?: string } = {}): Promise<boolean> {
  const dbName = opts.dbName ?? DB_NAME
  let p: Persisted | undefined
  try {
    p = await kvGet<Persisted>(KEY, dbName)
  } catch {
    return false
  }
  if (!p) return false
  const now = opts.now ?? Date.now()
  if (p.v !== VERSION || now - p.savedAt > MAX_AGE_MS || (opts.userId !== undefined && opts.userId !== p.userId)) {
    await clearPersisted(dbName)
    return false
  }
  const state: DehydratedState = opts.userId ? { ...p.state, queries: p.state.queries.filter((q) => q.queryKey[0] !== 'session') } : p.state
  hydrate(qc, state)
  void qc.invalidateQueries({ predicate: (q) => isPersisted(q.queryKey) && q.queryKey[0] !== 'session' })
  return true
}

/**
 * startPersisting saves the cache a moment after it changes and when the
 * page is hidden, and drops the copy when the session ends or changes user.
 */
export function startPersisting(qc: QueryClient, opts: { delayMs?: number; dbName?: string; onUserChange?: (userId: string | undefined) => void } = {}): () => void {
  const delay = opts.delayMs ?? 1000
  let timer: ReturnType<typeof setTimeout> | undefined
  let user = sessionUser(qc)
  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    void save(qc, opts.dbName).catch(() => undefined)
  }
  const unsub = qc.getQueryCache().subscribe((e) => {
    if (e.query.queryKey[0] === 'session' && (e.type === 'updated' || e.type === 'removed')) {
      const next = sessionUser(qc)
      if (next !== user) {
        const prev = user
        user = next
        clearTimeout(timer)
        timer = undefined
        if (prev !== undefined) void clearPersisted(opts.dbName)
        opts.onUserChange?.(next)
        if (!next) return
      }
    }
    if (!isPersisted(e.query.queryKey) || !user) return
    if (e.type !== 'updated' && e.type !== 'added' && e.type !== 'removed') return
    if (!timer) timer = setTimeout(flush, delay)
  })
  const onHide = () => {
    if (document.visibilityState === 'hidden' && timer) flush()
  }
  document.addEventListener('visibilitychange', onHide)
  window.addEventListener('pagehide', flush)
  return () => {
    unsub()
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', onHide)
    window.removeEventListener('pagehide', flush)
  }
}
