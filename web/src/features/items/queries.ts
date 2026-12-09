import { infiniteQueryOptions, keepPreviousData, queryOptions, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import type { Item, LabelKey } from '@/lib/api/types'
import { getItem, listItems, listLabelKeys, listLabelValues, listMentions, listTags, type ListParams } from './api'
import { findCachedItem } from './cache'

/** Items per page. Views group in the browser, so pages are large and fetched until the list ends. */
export const PAGE_SIZE = 200

/** listKeyParams drops empty parameters so equal lists share one cache entry. */
export function listKeyParams(p: ListParams): Record<string, string | number> {
  const out: Record<string, string | number> = {}
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && v !== '') out[k] = v
  return out
}

export function itemListQuery(params: ListParams) {
  const key = listKeyParams(params)
  return infiniteQueryOptions({
    queryKey: qk.itemList(key),
    queryFn: ({ pageParam, signal }) => listItems({ limit: PAGE_SIZE, ...key, cursor: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_cursor || undefined,
  })
}

/** useItemList lists items by view or filter (cursor pagination). */
export function useItemList(params: ListParams, enabled = true) {
  return useInfiniteQuery({ ...itemListQuery(params), enabled })
}

export function itemQuery(id: string) {
  return queryOptions({
    queryKey: qk.item(id),
    queryFn: ({ signal }) => getItem(id, signal),
    retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
  })
}

/** useItem loads one item, starting from any copy already in a list so the inspector opens instantly. */
export function useItem(id: string | undefined) {
  const qc = useQueryClient()
  return useQuery({
    ...itemQuery(id ?? ''),
    enabled: !!id,
    initialData: () => (id ? findCachedItem(qc, id) : undefined),
    // A list copy is complete (attachments included) but may be old: show it, then refetch.
    initialDataUpdatedAt: 0,
  })
}

export const labelKeysQuery = queryOptions({
  queryKey: qk.labelKeys,
  queryFn: ({ signal }) => listLabelKeys(signal),
  staleTime: 60_000,
})

/** useLabelKeys returns label keys by key, for display names, value colours and editors. */
export function useLabelKeys(): { list: LabelKey[]; byKey: Map<string, LabelKey>; isPending: boolean } {
  const q = useQuery(labelKeysQuery)
  const list = q.data ?? EMPTY_KEYS
  return { list, byKey: keyMap(list), isPending: q.isPending }
}

const EMPTY_KEYS: LabelKey[] = []
const keyMaps = new WeakMap<LabelKey[], Map<string, LabelKey>>()
function keyMap(list: LabelKey[]): Map<string, LabelKey> {
  let m = keyMaps.get(list)
  if (!m) {
    m = new Map(list.map((k) => [k.key, k]))
    keyMaps.set(list, m)
  }
  return m
}

export function labelValuesQuery(key: string) {
  return queryOptions({ queryKey: qk.labelValues(key), queryFn: ({ signal }) => listLabelValues(key, signal), staleTime: 30_000 })
}

export function tagsQuery(prefix: string) {
  return queryOptions({ queryKey: qk.tags(prefix), queryFn: ({ signal }) => listTags(prefix, signal), staleTime: 30_000, placeholderData: keepPreviousData })
}

export function mentionsQuery(prefix: string) {
  return queryOptions({ queryKey: qk.mentions(prefix), queryFn: ({ signal }) => listMentions(prefix, signal), staleTime: 30_000, placeholderData: keepPreviousData })
}

/** flattenPages joins the pages of an item list. */
export function flattenPages(pages: { items: Item[] }[] | undefined): Item[] {
  if (!pages) return []
  return pages.length === 1 ? pages[0]!.items : pages.flatMap((p) => p.items)
}
