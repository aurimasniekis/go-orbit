import * as React from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { Store, useSelector } from '@tanstack/react-store'
import { toast } from 'sonner'
import { announce } from '@/lib/announce'
import { API_PREFIX, ApiError, csrfToken, errorMessage } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import type { Item, ItemStatus, PatchItemInput } from '@/lib/api/types'
import { completeItem, deleteItem, etagFor, reopenItem, triageItem, updateItem } from './api'
import { applyPatch, findCachedItem, patchItemInCaches, removeItemFromLists, restoreItem, snapshotItem, storeServerItem } from './cache'

/** How long Undo is offered before a delete is sent. */
export const DELETE_UNDO_MS = 5000

/**
 * Items deleted in this tab whose DELETE has not been sent yet (the undo
 * window). Lists hide them even if a refetch brings them back meanwhile.
 */
export const pendingDeletes = new Store<ReadonlySet<string>>(new Set<string>())

export function usePendingDeletes(): ReadonlySet<string> {
  return useSelector(pendingDeletes, (s) => s)
}

function setPending(id: string, on: boolean) {
  pendingDeletes.setState((s) => {
    const n = new Set(s)
    if (on) n.add(id)
    else n.delete(id)
    return n
  })
}

interface PendingDelete {
  timer: ReturnType<typeof setTimeout>
  etag: string
}
const scheduled = new Map<string, PendingDelete>()

/** flushPendingDeletes sends every delete still in its undo window (the page is going away). */
export function flushPendingDeletes() {
  for (const [id, p] of scheduled) {
    clearTimeout(p.timer)
    const headers: Record<string, string> = { 'If-Match': p.etag }
    const csrf = csrfToken()
    if (csrf) headers['X-CSRF-Token'] = csrf
    void fetch(`${API_PREFIX}/items/${encodeURIComponent(id)}`, { method: 'DELETE', headers, credentials: 'same-origin', keepalive: true }).catch(() => {})
  }
  scheduled.clear()
}

let pagehideInstalled = false
function installPagehide() {
  if (pagehideInstalled || typeof window === 'undefined') return
  window.addEventListener('pagehide', flushPendingDeletes)
  pagehideInstalled = true
}

/** invalidateAfterWrite refreshes lists (membership may change) and view counts. */
export function invalidateAfterWrite(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: qk.itemLists })
  void qc.invalidateQueries({ queryKey: qk.views })
}

export function isConflict(e: unknown): e is ApiError {
  return e instanceof ApiError && e.status === 412
}

function report(qc: QueryClient, id: string, e: unknown) {
  if (isConflict(e)) {
    announce('This item changed elsewhere. Showing the latest version.', 'info')
    void qc.invalidateQueries({ queryKey: qk.item(id) })
    return
  }
  announce(errorMessage(e), 'error')
}

export interface ItemActions {
  toggleDone: (item: Item) => Promise<void>
  complete: (item: Item) => Promise<void>
  reopen: (item: Item, status?: ItemStatus) => Promise<void>
  triage: (item: Item) => Promise<void>
  untriage: (item: Item) => Promise<void>
  update: (item: Item, patch: PatchItemInput) => Promise<void>
  remove: (item: Item, opts?: { onRemoved?: () => void }) => void
}

/**
 * createItemActions builds the item quick actions on a query client: each
 * applies its change to every cache at once, sends the request, stores the
 * server's copy, and on failure rolls only that item back. Complete and
 * delete offer Undo; delete waits out the undo window before it is sent.
 */
export function createItemActions(qc: QueryClient, opts: { undoMs?: number } = {}): ItemActions {
  const undoMs = opts.undoMs ?? DELETE_UNDO_MS
  const latest = (item: Item) => findCachedItem(qc, item.id) ?? item

  async function optimistic(id: string, change: () => void, call: () => Promise<Item>): Promise<Item | undefined> {
    await qc.cancelQueries({ queryKey: qk.items })
    const snap = snapshotItem(qc, id)
    change()
    try {
      const res = await call()
      storeServerItem(qc, res)
      return res
    } catch (e) {
      restoreItem(qc, snap)
      report(qc, id, e)
      return undefined
    } finally {
      invalidateAfterWrite(qc)
    }
  }

  /**
   * reopen sends reopen-item (done or archived → open; it re-arms reminders
   * that have not fired). An item that was in progress before it was
   * completed goes back to in progress with a follow-up change on the
   * reopened revision.
   */
  async function reopen(item: Item, status: ItemStatus = 'open') {
    await optimistic(
      item.id,
      () => patchItemInCaches(qc, item.id, (it) => applyPatch(it, { status })),
      async () => {
        const res = await reopenItem(item.id)
        if (status === 'open' || res.status === status) return res
        return updateItem(item.id, { status }, etagFor(res.revision))
      },
    )
  }

  async function complete(item: Item) {
    const before = latest(item)
    const res = await optimistic(
      item.id,
      () => patchItemInCaches(qc, item.id, (it) => applyPatch(it, { status: 'done' })),
      () => completeItem(item.id),
    )
    if (!res) return
    const previous = before.status === 'done' ? 'open' : before.status
    toast('Completed', {
      description: res.title,
      action: {
        label: 'Undo',
        onClick: () => void reopen(res, previous),
      },
    })
  }

  async function update(item: Item, patch: PatchItemInput) {
    const cur = latest(item)
    await optimistic(
      item.id,
      () => patchItemInCaches(qc, item.id, (it) => applyPatch(it, patch)),
      () => updateItem(item.id, patch, etagFor(cur.revision)),
    )
  }

  async function triage(item: Item) {
    await optimistic(
      item.id,
      () => {
        patchItemInCaches(qc, item.id, (it) => applyPatch(it, { triaged: true }))
        removeItemFromLists(qc, item.id, (p) => p.view === 'inbox')
      },
      () => triageItem(item.id),
    )
  }

  async function untriage(item: Item) {
    const cur = latest(item)
    await optimistic(
      item.id,
      () => patchItemInCaches(qc, item.id, (it) => applyPatch(it, { triaged: false })),
      () => updateItem(item.id, { triaged: false }, etagFor(cur.revision)),
    )
  }

  function remove(item: Item, o: { onRemoved?: () => void } = {}) {
    installPagehide()
    const cur = latest(item)
    const snap = snapshotItem(qc, item.id)
    setPending(item.id, true)
    removeItemFromLists(qc, item.id)
    o.onRemoved?.()
    const etag = etagFor(cur.revision)

    const commit = async () => {
      scheduled.delete(item.id)
      try {
        await deleteItem(item.id, etag)
        qc.removeQueries({ queryKey: qk.item(item.id), exact: true })
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 404)) {
          restoreItem(qc, snap)
          if (isConflict(e)) announce(`“${cur.title}” changed elsewhere, so it was not deleted.`, 'info')
          else announce(errorMessage(e), 'error')
        }
      } finally {
        setPending(item.id, false)
        invalidateAfterWrite(qc)
      }
    }
    const timer = setTimeout(() => void commit(), undoMs)
    scheduled.set(item.id, { timer, etag })
    toast('Deleted', {
      description: cur.title,
      duration: undoMs,
      action: {
        label: 'Undo',
        onClick: () => {
          const p = scheduled.get(item.id)
          if (!p) return
          clearTimeout(p.timer)
          scheduled.delete(item.id)
          restoreItem(qc, snap)
          setPending(item.id, false)
        },
      },
    })
  }

  return {
    toggleDone: (item) => (latest(item).status === 'done' ? reopen(item) : complete(item)),
    complete,
    reopen: (item, status) => reopen(item, status),
    triage,
    untriage,
    update,
    remove,
  }
}

/** useItemActions returns the shared item quick actions (complete, triage, delete, field edits). */
export function useItemActions(): ItemActions {
  const qc = useQueryClient()
  return React.useMemo(() => createItemActions(qc), [qc])
}
