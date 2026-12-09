import { ApiError } from '@/lib/api/client'
import type { Item, PatchItemInput } from '@/lib/api/types'
import { etagFor } from './api'
import { mergePatches } from './cache'

export type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'conflict' | 'error'

export interface SaveQueueDeps {
  /** Sends one PATCH. `ifMatch` is the ETag the change is based on (or the server's current one when overwriting). */
  send: (patch: PatchItemInput, ifMatch: string) => Promise<Item>
  /** Revision of the newest server copy the editor holds. Captured as the base when an edit starts. */
  revision: () => number
  onState: (state: SaveState) => void
  onSaved: (item: Item) => void
  /** 412: the item changed elsewhere since the edit started. The edits are kept until overwrite() or discard(). */
  onConflict?: (error: ApiError) => void
  /** Any other failure. The edits are dropped; the caller rolls the caches back. */
  onError?: (error: unknown, patch: PatchItemInput) => void
  /** Debounce for typed edits in ms (default 600). */
  delay?: number
}

export interface SaveQueue {
  /** queue adds a change; `immediate` sends without the debounce (selects, toggles). */
  queue: (patch: PatchItemInput, opts?: { immediate?: boolean }) => void
  /** flush sends whatever is pending now and resolves when the queue is idle. */
  flush: () => Promise<void>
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
  let inflight: { patch: PatchItemInput; done: Promise<void> } | null = null
  let conflict: { patch: PatchItemInput; currentEtag?: string } | null = null
  let base: number | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let state: SaveState = 'idle'

  const setState = (s: SaveState) => {
    if (s === state) return
    state = s
    deps.onState(s)
  }

  function queue(patch: PatchItemInput, opts: { immediate?: boolean } = {}) {
    if (conflict) {
      conflict = { ...conflict, patch: mergePatches(conflict.patch, patch) }
      return
    }
    pending = pending ? mergePatches(pending, patch) : patch
    if (base === null) base = deps.revision()
    setState('pending')
    clearTimeout(timer)
    timer = setTimeout(() => void flush(), opts.immediate ? 0 : delay)
  }

  async function sendOne(patch: PatchItemInput, ifMatch: string) {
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
    } catch (e) {
      if (e instanceof ApiError && e.status === 412) {
        const cur = (e.details as { current_etag?: string } | undefined)?.current_etag
        conflict = { patch: pending ? mergePatches(patch, pending) : patch, currentEtag: cur }
        pending = null
        clearTimeout(timer)
        setState('conflict')
        deps.onConflict?.(e)
      } else {
        base = null
        pending = null
        clearTimeout(timer)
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
    const done = sendOne(patch, etagFor(base ?? deps.revision()))
    inflight = { patch, done }
    try {
      await done
    } finally {
      inflight = null
    }
    if (pending && !conflict) return flush()
  }

  async function overwrite() {
    if (!conflict) return
    const { patch, currentEtag } = conflict
    conflict = null
    base = null
    const done = sendOne(patch, currentEtag ?? '*')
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
    overwrite,
    discard,
    unsaved,
    state: () => state,
    // The queue stays usable after dispose (React StrictMode re-runs effects).
    dispose: () => flush(),
  }
}
