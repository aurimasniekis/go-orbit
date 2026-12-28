/**
 * The offline write queue: writes that could not reach the server are kept
 * in IndexedDB and replayed in order once Orbit is reachable again.
 *
 * Shared by the page (lib/offline/index.ts) and the service worker (Background
 * Sync, src/sw.ts), so this file must not touch window or document. Contexts
 * hear about each other's changes over a BroadcastChannel, and a Web Lock
 * keeps two of them from replaying at the same time.
 *
 * Replay outcomes per entry:
 *  - 2xx                      applied, removed
 *  - network error            kept, replay stops (order is preserved)
 *  - 408 / 425 / 429 / 5xx    kept, replay stops, the caller retries later
 *  - 401                      kept, replay stops (signed out; same user replays later)
 *  - 403 csrf / origin        token refreshed once and retried, then dropped
 *  - 412 / other 4xx          dropped with a notice (412 after an earlier
 *                             attempt is checked first: it may have applied)
 *
 * Later entries of the same item follow an applied one to the server's
 * revision, unless the item also changed elsewhere; after a 412 they are
 * refused too.
 *
 * A finish that an earlier attempt may have delivered is not sent again when
 * the item already shows it: the server counts every finish as a change.
 *
 * "May have applied": a lost answer, a 5xx or a replay cut short can all follow
 * a saved change, so every entry but a create counts its attempt before it is
 * sent. While the item cannot be read to find out, the entry waits. Entries
 * stored by 0.5.0 did not count, so each of them may have applied.
 *
 * Creates carry their `key` as `Idempotency-Key`, so replaying one that already
 * reached the server answers 200 with the same item (core-api.md); a 409
 * `idempotency_key_reused` means its item was created and deleted since, and
 * the entry is dropped quietly.
 */
import { parseProblem } from '../api/problem'
import { DB_NAME, openDB, req, tx } from './idb'

export type QueueKind = 'create' | 'complete' | 'reopen' | 'triage' | 'snooze' | 'update'

export interface QueuedRequest {
  method: string
  /** Path under /api/v1, e.g. `/items/itm_…/complete`. */
  path: string
  body?: unknown
  ifMatch?: string
  kind: QueueKind
  itemId?: string
  /** The item title, for messages about this change. */
  title?: string
  /** Client-generated id (a create sends it as its Idempotency-Key). */
  key: string
  /** The revision the optimistic copy claimed after this change ("r<n>" ETags of later entries are rewritten). */
  localRevision?: number
  /** A previous attempt may have reached the server (the connection failed mid-request). */
  ambiguous?: boolean
  /** The user the change belongs to; other users' entries are never sent. */
  userId?: string
}

export interface QueueEntry extends QueuedRequest {
  seq: number
  createdAt: number
  attempts: number
  /** Set by versions that count attempts before sending; without it `attempts: 0` does not mean never sent (0.5.0). */
  counted?: boolean
}

export interface Notice {
  id?: number
  reason: 'conflict' | 'rejected'
  kind: QueueKind
  title?: string
  itemId?: string
  message: string
  createdAt: number
}

export type FlushOutcome = 'drained' | 'offline' | 'retry' | 'signed-out' | 'busy'

export interface FlushResult {
  outcome: FlushOutcome
  applied: number
  dropped: number
  remaining: number
}

export interface QueueState {
  entries: QueueEntry[]
  flushing: boolean
  lastOutcome?: FlushOutcome
}

export interface SessionInfo {
  csrf: string
  userId?: string
}

export interface QueueOptions {
  dbName?: string
  /** Origin the API lives on (default: the current context's). */
  origin?: string
  fetch?: typeof fetch
  /** Current CSRF token and user; `force` asks for a fresh one. null: signed out. Throws when unreachable. */
  session: (force: boolean) => Promise<SessionInfo | null>
  /** Called with the server's answer for every applied entry. */
  onApplied?: (e: QueueEntry, body: unknown) => void
  now?: () => number
  /** Cross-context notifications (default true where BroadcastChannel exists). */
  broadcast?: boolean
}

const API = '/api/v1'
const LOCK = 'orbit-offline-flush'

type Listener = (s: QueueState) => void

interface Response0 {
  status: number
  body: unknown
}

export class OfflineQueue {
  private readonly o: QueueOptions
  private readonly name: string
  private state: QueueState = { entries: [], flushing: false }
  private listeners = new Set<Listener>()
  private chain: Promise<unknown> = Promise.resolve()
  private flushing: Promise<FlushResult> | null = null
  /** Entries being written right now, so synchronous checks already see them. */
  private writing: QueuedRequest[] = []
  private channel: BroadcastChannel | null = null
  readonly ready: Promise<void>

  constructor(o: QueueOptions) {
    this.o = o
    this.name = o.dbName ?? DB_NAME
    if (o.broadcast !== false && typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(`${this.name}:queue`)
      this.channel.onmessage = () => void this.refresh()
      ;(this.channel as unknown as { unref?: () => void }).unref?.()
    }
    this.ready = this.refresh()
  }

  private now() {
    return this.o.now?.() ?? Date.now()
  }

  getState(): QueueState {
    return this.state
  }

  /** count is the number of queued writes, including ones still being written. */
  count(): number {
    return this.state.entries.length + this.writing.length
  }

  /** hasPendingFor tells whether a write for this item is waiting (later writes must queue behind it). */
  hasPendingFor(itemId: string): boolean {
    return this.state.entries.some((e) => e.itemId === itemId) || this.writing.some((e) => e.itemId === itemId)
  }

  /** pending lists the waiting writes (oldest first), including ones still being written. */
  pending(): QueuedRequest[] {
    return [...this.state.entries, ...this.writing]
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  private set(patch: Partial<QueueState>) {
    this.state = { ...this.state, ...patch }
    for (const l of this.listeners) l(this.state)
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(fn, fn)
    this.chain = p.catch(() => undefined)
    return p
  }

  private changed() {
    this.channel?.postMessage('changed')
  }

  /** refresh reloads the entries from IndexedDB (another context changed them). */
  async refresh(): Promise<void> {
    const entries = await this.serial(() => this.readAll())
    this.set({ entries })
  }

  private readAll(): Promise<QueueEntry[]> {
    return tx(this.name, 'queue', 'readonly', (t) => req(t.objectStore('queue').getAll() as IDBRequest<QueueEntry[]>)).then((l) => l.sort((a, b) => a.seq - b.seq))
  }

  /** enqueue stores a write at the end of the queue. */
  enqueue(r: QueuedRequest): Promise<QueueEntry> {
    const pending = { ...r }
    this.writing.push(pending)
    this.set({})
    return this.serial(async () => {
      try {
        const entry = { ...pending, createdAt: this.now(), attempts: 0, counted: true } as Omit<QueueEntry, 'seq'>
        const seq = await tx(this.name, 'queue', 'readwrite', (t) => req(t.objectStore('queue').add(entry) as IDBRequest<IDBValidKey>))
        const saved: QueueEntry = { ...entry, seq: Number(seq) }
        this.writing = this.writing.filter((x) => x !== pending)
        this.set({ entries: [...this.state.entries, saved] })
        this.changed()
        return saved
      } catch (e) {
        this.writing = this.writing.filter((x) => x !== pending)
        this.set({})
        throw e
      }
    })
  }

  /** clear removes every queued write (or only other users' when `keepUser` is given). */
  clear(keepUser?: string): Promise<void> {
    return this.serial(async () => {
      await tx(this.name, 'queue', 'readwrite', async (t) => {
        const s = t.objectStore('queue')
        if (keepUser === undefined) {
          s.clear()
          return
        }
        const all = await req(s.getAll() as IDBRequest<QueueEntry[]>)
        for (const e of all) if (e.userId && e.userId !== keepUser) s.delete(e.seq)
      })
      this.set({ entries: await this.readAll() })
      this.changed()
    })
  }

  /** takeNotices returns and removes the messages about dropped writes. */
  takeNotices(): Promise<Notice[]> {
    return tx(this.name, 'notices', 'readwrite', async (t) => {
      const s = t.objectStore('notices')
      const all = await req(s.getAll() as IDBRequest<Notice[]>)
      s.clear()
      return all
    })
  }

  /**
   * flush replays the queue in order. Only one replay runs per context; a
   * Web Lock skips it when another tab or the service worker is replaying.
   */
  flush(): Promise<FlushResult> {
    if (this.flushing) return this.flushing
    const run = async (): Promise<FlushResult> => {
      this.set({ flushing: true })
      try {
        await this.chain
        const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks
        let r: FlushResult
        if (locks?.request) {
          r = await locks.request(LOCK, { ifAvailable: true }, async (lock: Lock | null) => (lock ? this.replay() : { outcome: 'busy' as const, applied: 0, dropped: 0, remaining: this.count() }))
        } else {
          r = await this.replay()
        }
        this.set({ lastOutcome: r.outcome })
        return r
      } finally {
        this.flushing = null
        this.set({ flushing: false })
      }
    }
    this.flushing = run()
    return this.flushing
  }

  private async replay(): Promise<FlushResult> {
    let applied = 0
    let dropped = 0
    const done = async (outcome: FlushOutcome): Promise<FlushResult> => {
      const entries = await this.serial(() => this.readAll())
      this.set({ entries })
      if (applied || dropped) this.changed()
      return { outcome, applied, dropped, remaining: entries.length }
    }
    let entries = await this.serial(() => this.readAll())
    if (!entries.length) return done('drained')
    let session: SessionInfo | null
    try {
      session = await this.o.session(false)
    } catch {
      return done('offline')
    }
    if (!session) return done('signed-out')
    let refreshed = false

    while (entries.length) {
      const e = entries[0]!
      if (e.userId && session.userId && e.userId !== session.userId) {
        // Another user's change never goes out under this session (and is not shown to them).
        await this.remove(e.seq)
        entries = await this.serial(() => this.readAll())
        continue
      }
      if (e.kind === 'complete' && e.itemId && e.localRevision !== undefined && mayHaveBeenSent(e)) {
        // The server counts every finish as a change, also of a done item, so one it already has must not go out
        // again: the later edits would look like they were made before a change from elsewhere.
        const cur = await this.readItem(e.itemId, session.csrf)
        if (cur.wait) return done(cur.wait)
        if (cur.item?.status === 'done' && cur.item.revision <= e.localRevision) {
          await this.applied(e, cur.item, false)
          applied++
          entries = await this.serial(() => this.readAll())
          continue
        }
      }
      // Stored before sending: the next replay must know about this attempt even if the app closes during it.
      // A create needs no check, its Idempotency-Key makes a resend safe.
      if (e.kind !== 'create') await this.update(e.seq, { attempts: e.attempts + 1 })
      let res = await this.send(e, session.csrf)
      if (res.status === 403 && isCSRFError(res.body) && !refreshed) {
        refreshed = true
        try {
          session = await this.o.session(true)
        } catch {
          return done('offline')
        }
        if (!session) return done('signed-out')
        res = await this.send(e, session.csrf)
      }
      if (res.status === 0) {
        await this.update(e.seq, { attempts: e.attempts + 1, ambiguous: true })
        return done('offline')
      }
      if (res.status >= 200 && res.status < 300) {
        // With If-Match the server has checked that the item had not changed elsewhere.
        await this.applied(e, res.body, e.ifMatch !== undefined)
        applied++
        entries = await this.serial(() => this.readAll())
        continue
      }
      if (res.status === 401) return done('signed-out')
      if (isTemporary(res.status)) {
        await this.update(e.seq, { attempts: e.attempts + 1 })
        return done('retry')
      }
      if (res.status === 409 && e.kind === 'create' && parseProblem(res.body).code === 'idempotency_key_reused') {
        // The create was applied by an earlier attempt and the item deleted since: nothing to report.
        await this.remove(e.seq)
        dropped++
        entries = await this.serial(() => this.readAll())
        continue
      }
      if (res.status === 412 && mayHaveBeenSent(e) && e.itemId && e.kind !== 'create') {
        // An earlier attempt may have been applied although its answer was not a success.
        const cur = await this.readItem(e.itemId, session.csrf)
        if (cur.wait) return done(cur.wait)
        if (cur.item && changeHolds(e, cur.item)) {
          await this.applied(e, cur.item, false)
          applied++
          entries = await this.serial(() => this.readAll())
          continue
        }
      }
      await this.drop(e, res)
      dropped++
      entries = await this.serial(() => this.readAll())
    }
    return done('drained')
  }

  /**
   * readItem fetches the server's copy, to tell whether it already has a change.
   * `wait`: no answer for now, keep the entry. Neither field: it cannot be read.
   */
  private async readItem(id: string, csrf: string): Promise<{ wait?: FlushOutcome; item?: ItemLike & { revision: number } }> {
    const res = await this.request('GET', `/items/${encodeURIComponent(id)}`, undefined, csrf)
    if (res.status === 0) return { wait: 'offline' }
    if (res.status === 401) return { wait: 'signed-out' }
    if (isTemporary(res.status)) return { wait: 'retry' }
    if (res.status !== 200) return {}
    const item = res.body as (ItemLike & { revision: number }) | undefined
    // A 200 cut off after its headers says nothing about the item.
    if (typeof item?.revision !== 'number') return { wait: 'retry' }
    return { item }
  }

  private send(e: QueueEntry, csrf: string): Promise<Response0> {
    return this.request(e.method, e.path, e.body, csrf, e.ifMatch, e.kind === 'create' ? e.key : undefined)
  }

  private async request(method: string, path: string, body: unknown, csrf: string, ifMatch?: string, idempotencyKey?: string): Promise<Response0> {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (method !== 'GET' && csrf) headers['X-CSRF-Token'] = csrf
    if (ifMatch) headers['If-Match'] = ifMatch
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey
    const f = this.o.fetch ?? globalThis.fetch.bind(globalThis)
    const origin = this.o.origin ?? (globalThis as { location?: { origin: string } }).location?.origin ?? ''
    let res: Response
    try {
      res = await f(origin + API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin' })
    } catch {
      return { status: 0, body: undefined }
    }
    let data: unknown
    try {
      const text = res.status === 204 ? '' : await res.text()
      data = text ? JSON.parse(text) : undefined
    } catch {
      data = undefined
    }
    return { status: res.status, body: data }
  }

  /** applied removes a sent entry; `checked` says the server compared its If-Match. */
  private async applied(e: QueueEntry, body: unknown, checked: boolean) {
    const rev = (body as { revision?: unknown } | undefined)?.revision
    await this.serial(() =>
      tx(this.name, 'queue', 'readwrite', async (t) => {
        const s = t.objectStore('queue')
        s.delete(e.seq)
        // Later changes to the same item were based on the optimistic copy: point them at the server's revision.
        // Without that check (a finish, an Undo) a revision beyond the optimistic one means the item also changed
        // elsewhere: they keep their old If-Match and are refused.
        if (e.itemId && e.localRevision !== undefined && typeof rev === 'number' && (checked || rev <= e.localRevision)) {
          const from = `"r${e.localRevision}"`
          const all = await req(s.getAll() as IDBRequest<QueueEntry[]>)
          for (const x of all) {
            if (x.seq > e.seq && x.itemId === e.itemId && x.ifMatch === from) s.put({ ...x, ifMatch: `"r${rev}"` })
          }
        }
      }),
    )
    this.o.onApplied?.(e, body)
  }

  private async drop(e: QueueEntry, res: Response0) {
    const notice: Notice = {
      reason: res.status === 412 || res.status === 409 ? 'conflict' : 'rejected',
      kind: e.kind,
      title: e.title,
      itemId: e.itemId,
      message: parseProblem(res.body).detail ?? `HTTP ${res.status}`,
      createdAt: this.now(),
    }
    await this.serial(() =>
      tx(this.name, ['queue', 'notices'], 'readwrite', async (t) => {
        const s = t.objectStore('queue')
        s.delete(e.seq)
        t.objectStore('notices').add(notice)
        if (!e.itemId || e.localRevision === undefined) return
        // Later edits of the item were made on the copy with this change, whose revision the server may reach
        // some other way. They go back to the revision this one was based on: all of them after a 412, so
        // they are refused too, and otherwise those that directly follow it.
        const before = e.ifMatch ?? `"r${e.localRevision - 1}"`
        const all = await req(s.getAll() as IDBRequest<QueueEntry[]>)
        for (const x of all) {
          if (x.seq <= e.seq || x.itemId !== e.itemId || !x.ifMatch) continue
          if (res.status === 412 || x.ifMatch === `"r${e.localRevision}"`) s.put({ ...x, ifMatch: before })
        }
      }),
    )
  }

  private remove(seq: number) {
    return this.serial(() =>
      tx(this.name, 'queue', 'readwrite', (t) => {
        t.objectStore('queue').delete(seq)
      }),
    )
  }

  private update(seq: number, patch: Partial<QueueEntry>) {
    return this.serial(() =>
      tx(this.name, 'queue', 'readwrite', async (t) => {
        const s = t.objectStore('queue')
        const cur = await req(s.get(seq) as IDBRequest<QueueEntry | undefined>)
        if (cur) s.put({ ...cur, ...patch })
      }),
    )
  }

  /** close stops listening to other contexts (tests). */
  close() {
    this.channel?.close()
    this.channel = null
  }
}

/** Statuses that keep the entry for a later replay. */
function isTemporary(status: number) {
  return status === 408 || status === 425 || status === 429 || status >= 500
}

function mayHaveBeenSent(e: QueueEntry) {
  return e.ambiguous || e.attempts > 0 || !e.counted
}

function isCSRFError(body: unknown): boolean {
  const code = parseProblem(body).code
  return code === 'csrf_invalid' || code === 'origin_mismatch'
}

/** openQueueDB makes sure the database exists (the service worker opens it lazily). */
export function openQueueDB(name: string = DB_NAME) {
  return openDB(name)
}

type ItemLike = Record<string, unknown> & { status?: string; triaged_at?: string | null; labels?: Record<string, string>; tags?: string[]; mentions?: string[] }

const sameTime = (a: unknown, b: unknown) => (a == null && b == null) || (typeof a === 'string' && typeof b === 'string' && Date.parse(a) === Date.parse(b))
const sameSet = (a: unknown, b: unknown) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x) => b.includes(x))
const sameJSON = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

type RuleLike = { every?: number; unit?: string; basis?: string; weekdays?: string[]; until?: string | null } | null | undefined

/** sameRepeat compares a sent repeat rule with the server's, which fills in the defaults. */
function sameRepeat(server: unknown, sent: unknown): boolean {
  const a = server as RuleLike
  const b = sent as RuleLike
  if (!a || !b) return !a && !b
  return a.every === b.every && a.unit === b.unit && a.basis === (b.basis ?? 'schedule') && sameSet(a.weekdays ?? [], b.weekdays ?? []) && (a.until ?? null) === (b.until ?? null)
}

/**
 * changeHolds tells whether the server's copy already shows a queued change
 * (used when an interrupted attempt may have been applied, then got 412).
 * Unknown fields count as not holding, so the change is reported instead.
 */
export function changeHolds(e: Pick<QueuedRequest, 'kind' | 'body'>, server: unknown): boolean {
  const it = server as ItemLike | undefined
  if (!it || typeof it !== 'object') return false
  if (e.kind === 'complete') return it.status === 'done'
  if (e.kind === 'triage') return it.triaged_at != null
  if (e.kind === 'reopen' && e.body === undefined) return it.status === 'open' || it.status === 'in_progress'
  if (e.kind !== 'update' && e.kind !== 'reopen') return false
  const p = (e.body ?? {}) as Record<string, unknown>
  for (const [k, v] of Object.entries(p)) {
    switch (k) {
      case 'title':
      case 'body_md':
      case 'kind':
      case 'status':
      case 'all_day':
      case 'visibility':
      case 'sort_key':
        if (it[k] !== v) return false
        break
      case 'due_at':
      case 'start_at':
      case 'end_at':
        if (!sameTime(it[k], v)) return false
        break
      case 'triaged':
        if ((it.triaged_at != null) !== v) return false
        break
      case 'repeat':
        if (!sameRepeat(it[k], v)) return false
        break
      case 'place':
      case 'labels':
        if (!sameJSON(it[k], v)) return false
        break
      case 'tags':
      case 'mentions':
        if (!sameSet(it[k], v)) return false
        break
      case 'set_labels':
        for (const [lk, lv] of Object.entries((v ?? {}) as Record<string, string>)) if (it.labels?.[lk] !== lv) return false
        break
      case 'unset_labels':
        for (const lk of (v ?? []) as string[]) if (it.labels && lk in it.labels) return false
        break
      case 'add_tags':
        for (const t of (v ?? []) as string[]) if (!it.tags?.includes(t)) return false
        break
      case 'remove_tags':
        for (const t of (v ?? []) as string[]) if (it.tags?.includes(t)) return false
        break
      default:
        return false
    }
  }
  return true
}
