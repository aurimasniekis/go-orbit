import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { announce } from '@/lib/announce'
import { ApiError, errorMessage } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import type { Item, PatchItemInput } from '@/lib/api/types'
import { getItem, updateItem } from '../api'
import { createSaveQueue, type SavedListener, type SaveState } from '../autosave'
import { applyPatch, patchItemInCaches, storeServerItem } from '../cache'
import { invalidateAfterWrite } from '../mutations'
import { plainError } from '../repeat'
import { useItem } from '../queries'

export interface ItemEditor {
  /** The item as shown: the server copy with unsaved edits applied. */
  item: Item | undefined
  /** The last server copy (for the conflict banner). */
  server: Item | undefined
  status: 'loading' | 'ready' | 'missing' | 'error'
  error: unknown
  save: SaveState
  conflict: boolean
  /** edit applies a change at once (every cache) and autosaves it; typed text is debounced. */
  edit: (patch: PatchItemInput, opts?: { immediate?: boolean; onSaved?: SavedListener }) => void
  flush: () => Promise<void>
  /** run makes a change outside the save queue in its turn (Undo, Skip). */
  run: (action: () => Promise<Item | undefined>) => Promise<void>
  /** Conflict: drop my edits and load the server's version. */
  reload: () => Promise<void>
  /** Conflict: send my edits over the server's version. */
  overwrite: () => Promise<void>
  /** True while the user's edits are not yet confirmed (drafts must not be replaced). */
  dirty: () => boolean
}

/**
 * useItemEditor binds the inspector to one item: loads it (from list caches
 * first), applies edits optimistically to every cache, and autosaves through
 * a save queue with If-Match. A 412 keeps the edits and raises `conflict`;
 * any other failure rolls the item back to the last server copy.
 */
export function useItemEditor(id: string): ItemEditor {
  const qc = useQueryClient()
  const q = useItem(id)
  const server = q.data
  const [save, setSave] = React.useState<SaveState>('idle')
  const [conflict, setConflict] = React.useState(false)
  const [, rerender] = React.useReducer((x: number) => x + 1, 0)

  const serverRef = React.useRef<Item | undefined>(server)
  const lastGood = React.useRef<Item | undefined>(server)
  React.useEffect(() => {
    serverRef.current = server
  }, [server])

  const queue = React.useMemo(
    () =>
      createSaveQueue({
        send: (patch, ifMatch) => updateItem(id, patch, ifMatch),
        revision: () => serverRef.current?.revision ?? 0,
        onState: (s) => {
          setSave(s)
          rerender()
        },
        onSaved: (item) => {
          lastGood.current = item
          serverRef.current = item
          storeServerItem(qc, item)
          invalidateAfterWrite(qc)
        },
        onConflict: () => setConflict(true),
        onError: (e) => {
          const good = lastGood.current
          if (good) {
            patchItemInCaches(qc, id, () => good)
            qc.setQueryData(qk.item(id), good)
          }
          if (e instanceof ApiError && e.status === 404) void qc.invalidateQueries({ queryKey: qk.item(id) })
          announce(`Not saved: ${plainError(e)}`, 'error')
        },
      }),
    [id, qc],
  )

  // Remember the newest confirmed copy while nothing is pending (rollback target).
  React.useEffect(() => {
    if (server && !queue.unsaved()) lastGood.current = server
  }, [server, queue])

  // Closing the inspector, switching items or leaving the page sends what is pending.
  React.useEffect(() => {
    const hide = () => {
      if (document.visibilityState === 'hidden') void queue.flush()
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', hide)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', hide)
      void queue.dispose()
    }
  }, [queue])

  const edit = React.useCallback(
    (patch: PatchItemInput, opts?: { immediate?: boolean; onSaved?: SavedListener }) => {
      patchItemInCaches(qc, id, (it) => applyPatch(it, patch))
      queue.queue(patch, opts)
      rerender()
    },
    [id, qc, queue],
  )

  const reload = React.useCallback(async () => {
    queue.discard()
    setConflict(false)
    try {
      const fresh = await getItem(id)
      lastGood.current = fresh
      serverRef.current = fresh
      patchItemInCaches(qc, id, () => fresh)
      qc.setQueryData(qk.item(id), fresh)
    } catch (e) {
      announce(errorMessage(e), 'error')
      void qc.invalidateQueries({ queryKey: qk.item(id) })
    }
    rerender()
  }, [id, qc, queue])

  const overwrite = React.useCallback(async () => {
    setConflict(false)
    await queue.overwrite()
  }, [queue])

  const unsaved = queue.unsaved()
  const item = server && unsaved ? applyPatch(server, unsaved) : server
  const missing = q.error instanceof ApiError && q.error.status === 404
  return {
    item,
    server,
    status: server ? 'ready' : missing ? 'missing' : q.isError ? 'error' : 'loading',
    error: q.error,
    save,
    conflict,
    edit,
    flush: queue.flush,
    run: queue.run,
    reload,
    overwrite,
    dirty: () => queue.unsaved() !== null,
  }
}
