import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema.gen'
import type { Item, Page } from '@/lib/api/types'

type S = components['schemas']
export type Delivery = S['Delivery']
export type DeliveryDetail = S['DeliveryDetail']
export type DeliveryAttempt = S['DeliveryAttempt']

// Delivery bodies can hold any item's content: these keys carry ids only, never request bodies.
export const deliveryKeys = {
  all: ['webhook-deliveries'] as const,
  list: (person: string, status: string) => ['webhook-deliveries', 'list', person, status] as const,
  recent: (person: string) => ['webhook-deliveries', 'recent', person] as const,
  one: (id: string) => ['webhook-deliveries', 'one', id] as const,
  itemTitle: (id: string) => ['webhook-deliveries', 'item-title', id] as const,
}

export const PAGE_SIZE = 25

/** deliveriesQuery pages through the delivery log, newest first. `person` is an id or handle. */
export function deliveriesQuery(person: string, status: 'pending' | 'retrying' | 'sending' | 'delivered' | 'dead' | undefined) {
  return infiniteQueryOptions({
    queryKey: deliveryKeys.list(person, status ?? ''),
    queryFn: ({ signal, pageParam }) => api<Page<Delivery>>('/webhook-deliveries', { signal, query: { person, status, limit: PAGE_SIZE, cursor: pageParam || undefined } }),
    initialPageParam: '',
    getNextPageParam: (last) => last.next_cursor || undefined,
    retry: false,
  })
}

/** recentDeliveriesQuery is the short list on a bot's detail sheet. */
export const recentDeliveriesQuery = (personId: string) =>
  queryOptions({
    queryKey: deliveryKeys.recent(personId),
    queryFn: ({ signal }) => api<Page<Delivery>>('/webhook-deliveries', { signal, query: { person: personId, limit: 5 } }),
    retry: false,
  })

export const deliveryQuery = (id: string) =>
  queryOptions({
    queryKey: deliveryKeys.one(id),
    queryFn: ({ signal }) => api<DeliveryDetail>(`/webhook-deliveries/${encodeURIComponent(id)}`, { signal }),
    retry: false,
  })

/** itemTitleQuery looks up an item's title for rows that carry only its id (Pulse event rows; deliveries have `item_title`). */
export const itemTitleQuery = (id: string) =>
  queryOptions({
    queryKey: deliveryKeys.itemTitle(id),
    queryFn: async ({ signal }) => {
      const it = await api<Item>(`/items/${encodeURIComponent(id)}`, { signal })
      return it.title
    },
    staleTime: 5 * 60_000,
    retry: false,
  })

export function redeliver(id: string) {
  return api<Delivery>(`/webhook-deliveries/${encodeURIComponent(id)}/redeliver`, { method: 'POST' })
}
