import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query'
import { qk } from '@/lib/api/queries'
import type { Item, Page, PatchItemInput } from '@/lib/api/types'
import { isFinished } from './notes'
import { NEXT_UNKNOWN, newRule } from './repeat'

/**
 * Item cache helpers. Item lists are infinite queries under qk.itemLists
 * (`['items', 'list', params]`), single items live under qk.item(id). Every
 * optimistic change goes through these so a list row and the inspector never
 * disagree.
 */

export type ItemPages = InfiniteData<Page<Item>, string | undefined>

/** applyPatch returns the item as the server would after `patch` (docs/contracts/core-api.md "update-item"). */
export function applyPatch(item: Item, patch: PatchItemInput, now: Date = new Date()): Item {
  const next: Item = { ...item }
  const iso = now.toISOString()
  if (patch.title !== undefined) next.title = patch.title
  if (patch.body_md !== undefined) next.body_md = patch.body_md
  if (patch.all_day !== undefined) next.all_day = patch.all_day
  if (patch.visibility !== undefined) next.visibility = patch.visibility
  if (patch.sort_key !== undefined) next.sort_key = patch.sort_key
  if (patch.source_meta !== undefined) next.source_meta = patch.source_meta
  if (patch.due_at !== undefined) next.due_at = patch.due_at
  if (patch.start_at !== undefined) next.start_at = patch.start_at
  if (patch.end_at !== undefined) next.end_at = patch.end_at
  if (patch.place !== undefined) next.place = patch.place
  if (patch.repeat !== undefined) next.repeat = patch.repeat && newRule(patch.repeat)
  if (patch.status !== undefined && patch.status !== item.status) {
    next.status = patch.status
    next.completed_at = patch.status === 'done' ? iso : null
  }
  if (patch.kind !== undefined) {
    next.kind = patch.kind
    // A task that is in progress or done becomes an open note.
    if (patch.status === undefined && patch.kind === 'note' && (item.status === 'done' || item.status === 'in_progress')) {
      next.status = 'open'
      next.completed_at = null
    }
  }
  if (patch.triaged !== undefined) next.triaged_at = patch.triaged ? (item.triaged_at ?? iso) : null

  let labels = patch.labels !== undefined ? { ...patch.labels } : { ...item.labels }
  if (patch.set_labels) labels = { ...labels, ...patch.set_labels }
  for (const k of patch.unset_labels ?? []) delete labels[k]
  next.labels = labels

  let tags = patch.tags !== undefined ? [...patch.tags] : [...item.tags]
  for (const t of patch.add_tags ?? []) if (!tags.includes(t)) tags.push(t)
  if (patch.remove_tags?.length) tags = tags.filter((t) => !patch.remove_tags!.includes(t))
  next.tags = tags

  if (patch.mentions !== undefined) next.mentions = [...patch.mentions]
  // A finished item that becomes a note stops repeating.
  if (patch.kind === 'note' && isFinished(item)) next.repeat = null
  const moved = [patch.repeat, patch.due_at, patch.start_at, patch.end_at, patch.all_day].some((v) => v !== undefined)
  if (next.repeat && (moved || (isFinished(item) && !isFinished(next)))) next.next_due_at = NEXT_UNKNOWN
  return next
}

/** mergePatches combines two pending changes into one request (the later wins per field). */
export function mergePatches(a: PatchItemInput, b: PatchItemInput): PatchItemInput {
  const out: PatchItemInput = { ...a, ...b }
  // A pending "done" or "in progress" does not survive turning into a note.
  if (b.kind === 'note' && b.status === undefined && (a.status === 'done' || a.status === 'in_progress')) delete out.status
  if (a.set_labels || b.set_labels) {
    out.set_labels = { ...a.set_labels, ...b.set_labels }
    for (const k of b.unset_labels ?? []) delete out.set_labels[k]
    if (Object.keys(out.set_labels).length === 0) delete out.set_labels
  }
  if (a.unset_labels || b.unset_labels) {
    const set = new Set([...(a.unset_labels ?? []).filter((k) => !(b.set_labels && k in b.set_labels)), ...(b.unset_labels ?? [])])
    out.unset_labels = [...set]
    if (out.unset_labels.length === 0) delete out.unset_labels
  }
  return out
}

function isItemPages(d: unknown): d is ItemPages {
  return !!d && typeof d === 'object' && Array.isArray((d as ItemPages).pages)
}

/** listParams reads the parameters back out of a list query key. */
export function listParams(key: QueryKey): Record<string, unknown> {
  return (key[2] as Record<string, unknown> | undefined) ?? {}
}

/** findCachedItem returns the freshest copy of an item from any cache (single item first). */
export function findCachedItem(qc: QueryClient, id: string): Item | undefined {
  const one = qc.getQueryData<Item>(qk.item(id))
  let best = one
  for (const [, data] of qc.getQueriesData<ItemPages>({ queryKey: qk.itemLists })) {
    if (!isItemPages(data)) continue
    for (const p of data.pages) {
      const it = p.items.find((x) => x.id === id)
      if (it && (!best || it.revision > best.revision)) best = it
    }
  }
  return best
}

/** patchItemInCaches rewrites one item in every list and its single-item cache. */
export function patchItemInCaches(qc: QueryClient, id: string, fn: (it: Item) => Item): void {
  qc.setQueriesData<ItemPages>({ queryKey: qk.itemLists }, (data) => {
    if (!isItemPages(data)) return data
    let changed = false
    const pages = data.pages.map((p) => {
      const i = p.items.findIndex((x) => x.id === id)
      if (i < 0) return p
      changed = true
      const items = p.items.slice()
      items[i] = fn(items[i]!)
      return { ...p, items }
    })
    return changed ? { ...data, pages } : data
  })
  const one = qc.getQueryData<Item>(qk.item(id))
  if (one) qc.setQueryData<Item>(qk.item(id), fn(one))
}

/**
 * storeServerItem writes the server's copy everywhere it is cached, unless a
 * cache already holds a newer revision (responses can arrive out of order).
 */
export function storeServerItem(qc: QueryClient, item: Item): void {
  patchItemInCaches(qc, item.id, (cur) => (cur.revision > item.revision ? cur : item))
  const one = qc.getQueryData<Item>(qk.item(item.id))
  if (!one || one.revision <= item.revision) qc.setQueryData(qk.item(item.id), item)
}

/** removeItemFromLists drops an item from the lists `where` selects (default: all). */
export function removeItemFromLists(qc: QueryClient, id: string, where: (params: Record<string, unknown>) => boolean = () => true): void {
  for (const q of qc.getQueryCache().findAll({ queryKey: qk.itemLists })) {
    if (!where(listParams(q.queryKey))) continue
    qc.setQueryData<ItemPages>(q.queryKey, (data) => {
      if (!isItemPages(data)) return data
      return { ...data, pages: data.pages.map((p) => (p.items.some((x) => x.id === id) ? { ...p, items: p.items.filter((x) => x.id !== id) } : p)) }
    })
  }
}

/** ItemSnapshot remembers where an item sat in each cache so one item can be rolled back without touching the others. */
export interface ItemSnapshot {
  id: string
  one: Item | undefined
  lists: { key: QueryKey; page: number; index: number; item: Item }[]
}

export function snapshotItem(qc: QueryClient, id: string): ItemSnapshot {
  const lists: ItemSnapshot['lists'] = []
  for (const [key, data] of qc.getQueriesData<ItemPages>({ queryKey: qk.itemLists })) {
    if (!isItemPages(data)) continue
    data.pages.forEach((p, page) => {
      const index = p.items.findIndex((x) => x.id === id)
      if (index >= 0) lists.push({ key, page, index, item: p.items[index]! })
    })
  }
  return { id, one: qc.getQueryData<Item>(qk.item(id)), lists }
}

/** restoreItem puts the snapshot's copy back, re-inserting it where it was removed. */
export function restoreItem(qc: QueryClient, snap: ItemSnapshot): void {
  for (const s of snap.lists) {
    qc.setQueryData<ItemPages>(s.key, (data) => {
      if (!isItemPages(data)) return data
      const pages = data.pages.map((p, pi) => {
        const items = p.items.filter((x) => x.id !== snap.id)
        if (pi === s.page) items.splice(Math.min(s.index, items.length), 0, s.item)
        return { ...p, items }
      })
      return { ...data, pages }
    })
  }
  if (snap.one) qc.setQueryData(qk.item(snap.id), snap.one)
}
