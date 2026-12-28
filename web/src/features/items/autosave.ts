import { ApiError } from '@/lib/api/client'
import type { Item, PatchItemInput } from '@/lib/api/types'
import { etagFor } from './api'
import { mergePatches } from './cache'

export type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'conflict' | 'error'

/** Told that the change it was queued with is saved; `later` holds the edits made since and not yet sent. */
export type SavedListener = (item: Item, later: PatchItemInput | null) => void

export interface SaveQueueDeps {
  /** Sends one PATCH. `ifMatch` is the ETag the change is based on (or the server's current one when overwriting). */
  send: (patch: PatchItemInput, ifMatch: string) => Promise<Item>
  /** Revision of the newest server copy the editor holds. Captured as the base when an edit starts. */
  revision: () => number
  onState: (state: SaveState) => void
  onSaved: (item: Item) => void
  /** 412: the item changed elsewhere since the edit started. The edits are kept until overwrite() or discard(). */
  onConflict?: (error: ApiError) => void
  /** Any other failure. The edits that were sent are dropped and the caller rolls the caches back; later ones are still sent. */
  onError?: (error: unknown, patch: PatchItemInput) => void
  /** Debounce for typed edits in ms (default 600). */
  delay?: number
}

export interface SaveQueue {
  /** queue adds a change; `immediate` sends without the debounce (selects, toggles). */
  queue: (patch: PatchItemInput, opts?: { immediate?: boolean; onSaved?: SavedListener }) => void
  /** flush sends whatever is pending now and resolves when the queue is idle. */
  flush: () => Promise<void>
  /**
   * run takes a turn for a change made outside the queue (Undo, Skip): pending
   * edits go first, and later ones wait and build on the item it returns.
   */
  run: (action: () => Promise<Item | undefined>) => Promise<void>
  /** overwrite re-sends the conflicting edits against the server's current revision. */
  overwrite: () => Promise<void>
  /** discard drops pending and conflicting edits (after the caller reloads the item). */
  discard: () => void
  /** The edits not yet confirmed by the server, merged; null when there are none. */
  unsaved: () => PatchItemInput | null
  state: () => SaveState
  /** dispose sends what is pending (the editor is closing). */
  dispose: () => Promise<void>
}

/**
 * createSaveQueue serialises an editor's autosaves for one item: typed edits
 * are debounced and merged, only one PATCH is in flight at a time, each is
 * sent with If-Match of the revision the edit started from, and a 412 stops
 * the queue in a `conflict` state until the user reloads or overwrites.
 */
export function createSaveQueue(deps: SaveQueueDeps): SaveQueue {
  const delay = deps.delay ?? 600
  let pending: PatchItemInput | null = null
  let inflight: { patch: PatchItemInput | null; done: Promise<void> } | null = null
  let conflict: { patch: PatchItemInput; currentEtag?: string; listeners: SavedListener[] } | null = null
  /** Listeners of the pending edits. */
  let waiting: SavedListener[] = []
  let base: number | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let state: SaveState = 'idle'

  const setState = (s: SaveState) => {
    if (s === state) return
    state = s
    deps.onState(s)
  }

  function queue(patch: PatchItemInput, opts: { immediate?: boolean; onSaved?: SavedListener } = {}) {
    if (conflict) {
      conflict = { ...conflict, patch: mergePatches(conflict.patch, patch) }
      if (opts.onSaved) conflict.listeners.push(opts.onSaved)
      return
    }
    if (opts.onSaved) waiting.push(opts.onSaved)
    pending = pending ? mergePatches(pending, patch) : patch
    if (base === null) base = deps.revision()
    setState('pending')
    clearTimeout(timer)
    timer = setTimeout(() => void flush(), opts.immediate ? 0 : delay)
  }

  async function sendOne(patch: PatchItemInput, ifMatch: string, listeners: SavedListener[]) {
    setState('saving')
    try {
      const item = await deps.send(patch, ifMatch)
      base = item.revision
      deps.onSaved(item)
      if (!pending) {
        base = null
        setState('saved')
      } else {
        setState('pending')
      }
      for (const l of listeners) l(item, pending)
    } catch (e) {
      if (e instanceof ApiError && e.status === 412) {
        const cur = (e.details as { current_etag?: string } | undefined)?.current_etag
        conflict = { patch: pending ? mergePatches(patch, pending) : patch, currentEtag: cur, listeners: [...listeners, ...waiting] }
        pending = null
        waiting = []
        clearTimeout(timer)
        setState('conflict')
        deps.onConflict?.(e)
      } else {
        // The server is unchanged, so edits made meanwhile keep their base.
        if (!pending) base = null
        setState('error')
        deps.onError?.(e, patch)
      }
    }
  }

  async function flush(): Promise<void> {
    clearTimeout(timer)
    while (inflight) await inflight.done
    if (conflict || !pending) return
    const patch = pending
    pending = null
    const listeners = waiting
    waiting = []
    const done = sendOne(patch, etagFor(base ?? deps.revision()), listeners)
    inflight = { patch, done }
    try {
      await done
    } finally {
      inflight = null
    }
    if (pending && !conflict) return flush()
  }

  async function run(action: () => Promise<Item | undefined>) {
    await flush()
    while (inflight) await inflight.done
    const from = deps.revision()
    const done = action().then((item) => {
      if (!item) return
      // The action sends no If-Match. Later edits move to what it returned only if its writes were the only
      // ones; otherwise they keep their base, so the next PATCH raises the conflict. One write, or two when
      // Undo goes back to in progress.
      const writes = item.status === 'in_progress' ? 2 : 1
      base = !pending ? null : item.revision - from <= writes ? item.revision : base
      // The same for a waiting conflict: "Keep mine" overwrites what the action left.
      const theirs = conflict?.currentEtag
      if (conflict && theirs && item.revision - Number(theirs.slice(2, -1)) <= writes) conflict.currentEtag = etagFor(item.revision)
      deps.onSaved(item)
    })
    inflight = { patch: null, done }
    try {
      await done
    } finally {
      inflight = null
    }
    if (pending && !conflict) return flush()
  }

  async function overwrite() {
    if (!conflict) return
    const { patch, currentEtag, listeners } = conflict
    conflict = null
    base = null
    const done = sendOne(patch, currentEtag ?? '*', listeners)
    inflight = { patch, done }
    try {
      await done
    } finally {
      inflight = null
    }
    if (pending) return flush()
  }

  function discard() {
    clearTimeout(timer)
    conflict = null
    pending = null
    waiting = []
    base = null
    setState('idle')
  }

  function unsaved(): PatchItemInput | null {
    let out: PatchItemInput | null = null
    for (const p of [inflight?.patch, conflict?.patch, pending]) if (p) out = out ? mergePatches(out, p) : p
    return out
  }

  return {
    queue,
    flush,
    run,
    overwrite,
    discard,
    unsaved,
    state: () => state,
    // The queue stays usable after dispose (React StrictMode re-runs effects).
    dispose: () => flush(),
  }
}
