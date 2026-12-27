import { api } from '@/lib/api/client'
import type { CreateItemInput, Item, LabelFacet, LabelKey, MentionCount, Page, PatchItemInput, TagCount } from '@/lib/api/types'

/**
 * Typed calls for the items slice (docs/contracts/core-api.md "Item",
 * "Attachment", "Label key"). Thin: no caching or optimistic logic here, see
 * queries.ts and mutations.ts.
 */

/** etagFor builds the strong ETag the server issues for a revision: "r<revision>". */
export function etagFor(revision: number): string {
  return `"r${revision}"`
}

export interface ListParams {
  /** View id or slug: applies its filter and (unless sort is given) its sort. */
  view?: string
  /** View folder id: items matching any view in it or below (not with view). */
  folder?: string
  filter?: string
  q?: string
  near?: string
  sort?: string
  limit?: number
}

export function listItems(params: ListParams & { cursor?: string }, signal?: AbortSignal): Promise<Page<Item>> {
  return api<Page<Item>>('/items', { query: { ...params }, signal })
}

export function getItem(id: string, signal?: AbortSignal): Promise<Item> {
  return api<Item>(`/items/${encodeURIComponent(id)}`, { signal })
}

export function createItem(input: CreateItemInput): Promise<Item> {
  return api<Item>('/items', { method: 'POST', body: input })
}

/** updateItem sends a partial change. `ifMatch` is the ETag the change is based on, or `*` to overwrite. */
export function updateItem(id: string, patch: PatchItemInput, ifMatch: string): Promise<Item> {
  return api<Item>(`/items/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch, ifMatch })
}

export function completeItem(id: string, ifMatch?: string): Promise<Item> {
  return api<Item>(`/items/${encodeURIComponent(id)}/complete`, { method: 'POST', ifMatch })
}

/** reopenItem moves a done or archived item back to open (an open or in-progress item is returned unchanged). */
export function reopenItem(id: string, ifMatch?: string): Promise<Item> {
  return api<Item>(`/items/${encodeURIComponent(id)}/reopen`, { method: 'POST', ifMatch })
}

/** skipItem archives a repeating item without doing it and creates the next one. */
export function skipItem(id: string, ifMatch?: string): Promise<Item> {
  return api<Item>(`/items/${encodeURIComponent(id)}/skip`, { method: 'POST', ifMatch })
}

export function triageItem(id: string, ifMatch?: string): Promise<Item> {
  return api<Item>(`/items/${encodeURIComponent(id)}/triage`, { method: 'POST', ifMatch })
}

export function deleteItem(id: string, ifMatch?: string): Promise<void> {
  return api<void>(`/items/${encodeURIComponent(id)}`, { method: 'DELETE', ifMatch })
}

/** untrashItem takes an item out of the trash (restore-item). Allowed for its owner and for whoever deleted it. */
export function untrashItem(id: string, ifMatch?: string): Promise<Item> {
  return api<Item>(`/items/${encodeURIComponent(id)}/restore`, { method: 'POST', ifMatch })
}

export function listLabelKeys(signal?: AbortSignal): Promise<LabelKey[]> {
  return api<{ items: LabelKey[] }>('/label-keys', { signal }).then((r) => r.items)
}

export function listLabelValues(key: string, signal?: AbortSignal): Promise<LabelFacet[]> {
  return api<{ items: LabelFacet[] }>(`/label-keys/${encodeURIComponent(key)}/values`, { signal }).then((r) => r.items)
}

export function listTags(prefix: string, signal?: AbortSignal): Promise<TagCount[]> {
  return api<{ items: TagCount[] }>('/tags', { query: { prefix }, signal }).then((r) => r.items)
}

export function listMentions(prefix: string, signal?: AbortSignal): Promise<MentionCount[]> {
  return api<{ items: MentionCount[] }>('/mentions', { query: { prefix }, signal }).then((r) => r.items)
}

export function deleteAttachment(id: string): Promise<void> {
  return api<void>(`/attachments/${encodeURIComponent(id)}`, { method: 'DELETE' })
}
