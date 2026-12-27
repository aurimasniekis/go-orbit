import * as React from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { Store, useSelector } from '@tanstack/react-store'
import { toast } from 'sonner'
import { announce } from '@/lib/announce'
import { ApiError, errorMessage } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import type { Item, ItemStatus, PatchItemInput } from '@/lib/api/types'
import { trashKeys } from '@/features/trash/keys'
import { completeItem, deleteItem, etagFor, reopenItem, skipItem, triageItem, untrashItem, updateItem } from './api'
import { isFinished, isNote, NOTE_NO_DONE } from './notes'
import { formatNext, isLiveRepeat, NOTE_NO_REPEAT, plainError } from './repeat'
import { isQueued } from '@/lib/offline/items'
import { applyPatch, findCachedItem, patchItemInCaches, removeItemFromLists, restoreItem, snapshotItem, storeServerItem } from './cache'

/** How long the Undo toast stays after an item is moved to the trash. */
export const DELETE_UNDO_MS = 8000

/**
 * Items being deleted in this tab whose DELETE has not finished yet. Lists
 * hide them even if a refetch brings them back meanwhile.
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

/** invalidateAfterWrite refreshes lists (membership may change) and view counts. */
export function invalidateAfterWrite(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: qk.itemLists })
  void qc.invalidateQueries({ queryKey: qk.views })
  void qc.invalidateQueries({ queryKey: trashKeys.all })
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
  announce(plainError(e), 'error')
}

/** Through makes a change in the turn of an editor's save queue. */
export type Through = (action: () => Promise<Item | undefined>) => Promise<unknown>

export interface ItemActions {
  toggleDone: (item: Item) => Promise<void>
  complete: (item: Item) => Promise<void>
  reopen: (item: Item, status?: ItemStatus) => Promise<void>
  triage: (item: Item) => Promise<void>
  untriage: (item: Item) => Promise<void>
  update: (item: Item, patch: PatchItemInput) => Promise<void>
  /**
   * statusSaved says what a status change the item panel saved through its own
   * queue did to a repeating item. Undo goes `through` that queue.
   */
  statusSaved: (before: Item, res: Item, through?: Through) => void
  /** skip moves a repeating item on without doing it, and offers Undo. */
  skip: (item: Item, through?: Through) => Promise<Item | undefined>
  /** stopRepeating clears the rule; the item stays. */
  stopRepeating: (item: Item) => Promise<void>
  /** remove moves the item to the trash and offers Undo (restore). */
  remove: (item: Item, opts?: { onRemoved?: () => void }) => void
  /** restore takes an item out of the trash. */
  restore: (item: Item, opts?: { quiet?: boolean }) => Promise<Item | undefined>
}

/**
 * createItemActions builds the item quick actions on a query client: each
 * applies its change to every cache at once, sends the request, stores the
 * server's copy, and on failure rolls only that item back. Complete offers
 * Undo; delete moves the item to the trash at once and its Undo restores it.
 */
export function createItemActions(qc: QueryClient, opts: { undoMs?: number } = {}): ItemActions {
  const undoMs = opts.undoMs ?? DELETE_UNDO_MS
  const latest = (item: Item) => findCachedItem(qc, item.id) ?? item

  async function optimistic(id: string, change: () => void, call: () => Promise<Item>, explain?: (e: unknown) => string | undefined): Promise<Item | undefined> {
    await qc.cancelQueries({ queryKey: qk.items })
    const snap = snapshotItem(qc, id)
    change()
    try {
      const res = await call()
      storeServerItem(qc, res)
      return res
    } catch (e) {
      restoreItem(qc, snap)
      const why = explain?.(e)
      if (why) announce(why, 'error')
      else report(qc, id, e)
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
    const before = latest(item)
    const res = await optimistic(
      item.id,
      () => patchItemInCaches(qc, item.id, (it) => applyPatch(it, { status: isNote(it) ? 'open' : status })),
      async () => {
        const res = await reopenItem(item.id)
        // Turned into a note since: it has no earlier status to go back to.
        if (status === 'open' || res.status === status || isNote(res)) return res
        return updateItem(item.id, { status }, etagFor(res.revision))
      },
    )
    if (res) reopened(before, res)
    return res
  }

  /** reopened tells when reopening ended the repeat, because the next one could not be taken back. */
  function reopened(before: Item, res: Item) {
    if (!isQueued(res) && before.repeat && !res.repeat) {
      announce('Reopened. The next one had already changed, so this one no longer repeats.', 'info')
    }
  }

  /** finished tells that an item was done or skipped, what comes next for a repeating one, and offers Undo. */
  function finished(what: 'Completed' | 'Skipped', before: Item, res: Item, through?: Through) {
    const previous = before.status === 'done' || before.status === 'archived' ? 'open' : before.status
    let title: string = what
    let description = res.title
    if (before.repeat) {
      // Offline, the server has not worked out the next one yet.
      if (isQueued(res)) description = `${res.title} · the next one appears when this syncs`
      else if (res.next_item_id && res.next_due_at) title = `${what} · next ${formatNext(res.next_due_at, res.all_day)}`
      else title = `${what} · that was the last one`
    }
    toast(title, { description, action: undoStatus(res, previous, through) })
  }

  function undoStatus(res: Item, previous: ItemStatus, through?: Through) {
    return { label: 'Undo', onClick: () => void (through ? through(() => reopen(res, previous)) : reopen(res, previous)) }
  }

  /** archived tells that archiving ended a series, and offers Undo. */
  function archived(before: Item, res: Item, through?: Through) {
    toast('Archived · it will not repeat', { description: res.title, action: undoStatus(res, before.status, through) })
  }

  function statusSaved(before: Item, res: Item, through?: Through) {
    if (isLiveRepeat(before) && res.status === 'done') finished('Completed', before, res, through)
    else if (isLiveRepeat(before) && res.status === 'archived') archived(before, res, through)
    else if (isFinished(before) && !isFinished(res)) reopened(before, res)
  }

  async function complete(item: Item) {
    const before = latest(item)
    // Every shortcut, swipe and menu ends here: a note is never completed.
    if (isNote(before)) {
      announce(NOTE_NO_DONE, 'info')
      return
    }
    const res = await optimistic(
      item.id,
      () => patchItemInCaches(qc, item.id, (it) => applyPatch(it, { status: 'done' })),
      () => completeItem(item.id),
    )
    if (res) finished('Completed', before, res)
  }

  async function skip(item: Item, through?: Through) {
    const before = latest(item)
    const res = await optimistic(
      item.id,
      () => patchItemInCaches(qc, item.id, (it) => applyPatch(it, { status: 'archived' })),
      () => skipItem(item.id),
      // Skipping is not queued offline: say so instead of "could not be reached".
      (e) => (e instanceof ApiError && e.status === 0 ? 'Skipping needs a connection.' : undefined),
    )
    if (res) finished('Skipped', before, res, through)
    return res
  }

  async function stopRepeating(item: Item) {
    const cur = latest(item)
    const res = await optimistic(
      item.id,
      () => patchItemInCaches(qc, item.id, (it) => applyPatch(it, { repeat: null })),
      () => updateItem(item.id, { repeat: null }, etagFor(cur.revision)),
    )
    if (res) announce('Stopped repeating', 'success')
  }

  async function update(item: Item, patch: PatchItemInput) {
    const cur = latest(item)
    // The server refuses it; say why and offer the step that comes first.
    if (patch.kind === 'note' && isLiveRepeat(cur) && patch.repeat !== null) {
      toast.warning(NOTE_NO_REPEAT, { action: { label: 'Stop repeating', onClick: () => void stopRepeating(cur) } })
      return
    }
    const res = await optimistic(
      item.id,
      () => patchItemInCaches(qc, item.id, (it) => applyPatch(it, patch)),
      () => updateItem(item.id, patch, etagFor(cur.revision)),
    )
    if (!res || !isLiveRepeat(cur)) return
    // A board column, a table cell or the aisle checkbox also finish a series' item.
    if (patch.status === 'done') finished('Completed', cur, res)
    else if (patch.status === 'archived') archived(cur, res)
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

  async function restore(item: Item, o: { quiet?: boolean } = {}): Promise<Item | undefined> {
    try {
      const res = await untrashItem(item.id)
      storeServerItem(qc, res)
      if (!o.quiet) announce(`Restored “${res.title}”`, 'success')
      return res
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) announce('This item is not in the trash any more.', 'info')
      else if (e instanceof ApiError && e.status === 404) announce('This item can no longer be restored.', 'error')
      else announce(errorMessage(e), 'error')
      return undefined
    } finally {
      invalidateAfterWrite(qc)
      void qc.invalidateQueries({ queryKey: qk.item(item.id), exact: true })
    }
  }

  function remove(item: Item, o: { onRemoved?: () => void } = {}) {
    const cur = latest(item)
    const snap = snapshotItem(qc, item.id)
    setPending(item.id, true)
    removeItemFromLists(qc, item.id)
    o.onRemoved?.()
    void (async () => {
      try {
        await deleteItem(item.id, etagFor(cur.revision))
        qc.removeQueries({ queryKey: qk.item(item.id), exact: true })
        toast('Moved to trash', {
          description: isLiveRepeat(cur) ? `${cur.title} · its repeat ends with it` : cur.title,
          duration: undoMs,
          action: { label: 'Undo', onClick: () => void restore(cur, { quiet: true }) },
        })
      } catch (e) {
        // Already gone or already in the trash (deleted elsewhere): nothing to undo here.
        if (!(e instanceof ApiError && (e.status === 404 || e.status === 409))) {
          restoreItem(qc, snap)
          if (isConflict(e)) announce(`“${cur.title}” changed elsewhere, so it was not deleted.`, 'info')
          else announce(errorMessage(e), 'error')
        }
      } finally {
        setPending(item.id, false)
        invalidateAfterWrite(qc)
      }
    })()
  }

  return {
    toggleDone: (item) => {
      const cur = latest(item)
      return cur.status === 'done' && !isNote(cur) ? reopen(item).then(() => {}) : complete(item)
    },
    complete,
    reopen: (item, status) => reopen(item, status).then(() => {}),
    triage,
    untriage,
    update,
    statusSaved,
    skip,
    stopRepeating,
    remove,
    restore,
  }
}

/** useItemActions returns the shared item quick actions (complete, triage, delete, field edits). */
export function useItemActions(): ItemActions {
  const qc = useQueryClient()
  return React.useMemo(() => createItemActions(qc), [qc])
}
