import type { QueryClient } from '@tanstack/react-query'
import { applyPatch, findCachedItem, patchItemInCaches, removeItemFromLists } from '@/features/items/cache'
import { NEXT_UNKNOWN } from '@/features/items/repeat'
import type { components } from '@/lib/api/schema.gen'
import type { CreateItemInput, Item, PatchItemInput } from '@/lib/api/types'
import type { QueuedRequest, QueueKind } from './queue'

/**
 * Which writes the offline queue takes, and what it answers in their place
 * so optimistic UI built on the response (features/items/mutations.ts) stays
 * applied. Only plain item changes qualify; anything else (deletes,
 * reminders edits, uploads, settings) still fails offline with its message.
 */

type Reminder = components['schemas']['Reminder']

const ITEM = /^\/items\/(itm_[0-9A-Za-z]{1,64})(?:\/(complete|reopen|triage|snooze))?$/

/** PATCH fields that can be replayed later as they are. */
const SIMPLE_FIELDS = new Set([
  'title',
  'body_md',
  'kind',
  'status',
  'triaged',
  'due_at',
  'start_at',
  'end_at',
  'all_day',
  'labels',
  'set_labels',
  'unset_labels',
  'tags',
  'add_tags',
  'remove_tags',
  'mentions',
  'place',
  'repeat',
  'visibility',
  'sort_key',
])

export interface Classified {
  kind: QueueKind
  itemId?: string
}

/** classify returns the queue kind of a write, or null when it must not be queued. */
export function classify(method: string, path: string, body: unknown, optIn: boolean): Classified | null {
  if (method === 'POST' && path === '/items') return optIn ? { kind: 'create' } : null
  const m = ITEM.exec(path)
  if (!m) return null
  const itemId = m[1]!
  const action = m[2]
  if (method === 'POST' && action === 'complete') return { kind: 'complete', itemId }
  if (method === 'POST' && action === 'reopen') return { kind: 'reopen', itemId }
  if (method === 'POST' && action === 'triage') return { kind: 'triage', itemId }
  if (method === 'POST' && action === 'snooze') return { kind: 'snooze', itemId }
  if (method === 'PATCH' && !action) {
    if (!body || typeof body !== 'object') return null
    const keys = Object.keys(body)
    if (!keys.length || !keys.every((k) => SIMPLE_FIELDS.has(k))) return null
    const status = (body as PatchItemInput).status
    return { kind: status && status !== 'done' && keys.length === 1 ? 'reopen' : 'update', itemId }
  }
  return null
}

const PREFIX = 'itm_offline_'

/** offlineId is the stand-in id of a queued create. */
export function offlineId(key: string): string {
  return `${PREFIX}${key.replace(/[^0-9A-Za-z]/g, '').slice(0, 24)}`
}

/** isPendingItem tells a stand-in for an item waiting to sync from a real one. */
export function isPendingItem(item: Pick<Item, 'id'>): boolean {
  return item.id.startsWith(PREFIX)
}

/** pendingItem builds the stand-in Item for a queued create (lists show it until the queue replays). */
export function pendingItem(req: Pick<QueuedRequest, 'body' | 'key'>, createdAt: Date, ownerId = ''): Item {
  const b = (req.body ?? {}) as CreateItemInput
  const iso = createdAt.toISOString()
  return {
    id: offlineId(req.key),
    owner_id: ownerId,
    title: b.title ?? '',
    body_md: b.body_md ?? '',
    kind: b.kind || 'task',
    status: b.status ?? 'open',
    labels: b.labels ?? {},
    tags: b.tags ?? [],
    mentions: b.mentions ?? [],
    due_at: b.due_at ?? null,
    start_at: b.start_at ?? null,
    end_at: b.end_at ?? null,
    all_day: b.all_day ?? false,
    place: b.place ?? null,
    source: 'user',
    source_meta: b.source_meta ?? {},
    // The server triages what the user writes at once (only assistants and bots fill the Inbox).
    triaged_at: iso,
    completed_at: null,
    visibility: b.visibility ?? 'private',
    sort_key: '',
    attachments: [],
    reminders: [],
    calendar: null,
    links: [],
    trashed_at: null,
    repeat: b.repeat ?? null,
    previous_item_id: null,
    next_item_id: null,
    next_due_at: b.repeat ? NEXT_UNKNOWN : null,
    created_at: iso,
    updated_at: iso,
    revision: 0,
  } as Item
}

const QUEUED = Symbol.for('orbit.offline.queued')

/** isQueued tells a stand-in response (the write is waiting in the offline queue) from a server answer. */
export function isQueued(v: unknown): boolean {
  return !!v && typeof v === 'object' && (v as Record<symbol, unknown>)[QUEUED] === true
}

function mark<T extends object>(v: T): T {
  Object.defineProperty(v, QUEUED, { value: true, enumerable: false })
  return v
}

/** randomKey makes a client id for a queued write (a create's is its Idempotency-Key). */
export function randomKey(): string {
  const c = globalThis.crypto
  if (c?.randomUUID) return c.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

function durationMs(d: string): number {
  let ms = 0
  for (const [, n, u] of d.matchAll(/(\d+)([wdhm])/g)) ms += Number(n) * { w: 604_800_000, d: 86_400_000, h: 3_600_000, m: 60_000 }[u as 'w' | 'd' | 'h' | 'm']
  return ms
}

export interface Prepared {
  request: QueuedRequest
  response: unknown
}

/**
 * prepare builds the queue entry and the stand-in response for a write, or
 * returns undefined when it cannot (an item change for an item that is not
 * in any cache has nothing to answer with).
 */
export function prepare(
  qc: QueryClient,
  c: Classified,
  method: string,
  path: string,
  body: unknown,
  ifMatch: string | undefined,
  now: Date = new Date(),
  idempotencyKey?: string,
): Prepared | undefined {
  const iso = now.toISOString()
  if (c.kind === 'create') {
    const input = (body ?? {}) as { title?: string }
    // The create's Idempotency-Key (one per user intent): replays send it again, so the server makes one item.
    const key = idempotencyKey || randomKey()
    const response = mark(pendingItem({ body: input, key }, now))
    return { request: { method, path, body: input, kind: 'create', title: input.title, key }, response }
  }
  const cur = findCachedItem(qc, c.itemId!)
  if (!cur) return undefined
  // The panel finishes with a PATCH and If-Match. Replayed as "complete", as lists do, a repeating item's
  // finish is not refused because the item changed elsewhere meanwhile.
  if (c.kind === 'update' && cur.repeat && isOnlyDone(body)) {
    return prepare(qc, { kind: 'complete', itemId: c.itemId }, 'POST', `${path}/complete`, undefined, undefined, now)
  }
  const key = randomKey()
  const base = { method, path, body, ifMatch, kind: c.kind, itemId: c.itemId, title: cur.title, key }
  if (c.kind === 'snooze') {
    const b = (body ?? {}) as { until?: string; duration?: string }
    const until = b.until ?? new Date(now.getTime() + durationMs(b.duration ?? '1h')).toISOString()
    // The inspector already shows its optimistic copy; answer with it so nothing jumps.
    const shown = [...(cur.reminders ?? [])].filter((r) => r.state === 'snoozed').sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0]
    const response: Reminder = shown
      ? { ...shown }
      : {
          id: `rem_pending_offline_${key.slice(0, 8)}`,
          item_id: cur.id,
          at: until,
          offset: '',
          anchor: '',
          channels: [],
          fire_at: until,
          snoozed_until: until,
          fired_at: null,
          next_fire_at: until,
          state: 'snoozed',
          created_at: iso,
          updated_at: iso,
          revision: 1,
        }
    return { request: base, response: mark(response) }
  }
  const patch = patchFor(c.kind, body)
  const localRevision = cur.revision + 1
  const next: Item = { ...applyPatch(cur, patch, now), revision: localRevision, updated_at: iso }
  return { request: { ...base, localRevision }, response: mark(next) }
}

function isOnlyDone(body: unknown): boolean {
  const patch = (body ?? {}) as PatchItemInput
  return patch.status === 'done' && Object.keys(patch).length === 1
}

function patchFor(kind: QueueKind, body: unknown): PatchItemInput {
  if (kind === 'complete') return { status: 'done' }
  // POST /items/{id}/reopen has no body (entries queued by older versions are PATCHes with one).
  if (kind === 'reopen' && body === undefined) return { status: 'open' }
  if (kind === 'triage') return { triaged: true }
  return (body ?? {}) as PatchItemInput
}

/**
 * overlay re-applies waiting changes on top of what the server sent, so a
 * refetch before the queue replays does not undo them on screen.
 */
export function overlay(qc: QueryClient, pending: readonly QueuedRequest[], now: Date = new Date()): void {
  const byItem = new Map<string, QueuedRequest[]>()
  for (const p of pending) {
    if (!p.itemId || p.kind === 'snooze' || p.kind === 'create') continue
    byItem.set(p.itemId, [...(byItem.get(p.itemId) ?? []), p])
  }
  for (const [id, list] of byItem) {
    const top = Math.max(...list.map((p) => p.localRevision ?? 0))
    patchItemInCaches(qc, id, (it) => {
      let next = it
      for (const p of list) next = applyPatch(next, patchFor(p.kind, p.body), now)
      return { ...next, revision: Math.max(it.revision, top) }
    })
    if (list.some((p) => p.kind === 'triage')) removeItemFromLists(qc, id, (params) => params.view === 'inbox')
  }
}

export function isItem(v: unknown): v is Item {
  return !!v && typeof v === 'object' && typeof (v as Item).id === 'string' && (v as Item).id.startsWith('itm_') && typeof (v as Item).revision === 'number'
}
