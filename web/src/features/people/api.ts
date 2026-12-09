import { queryOptions } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema.gen'
import type { Item, MentionCount, Page } from '@/lib/api/types'

type S = components['schemas']
export type Person = S['Person']
export type PersonInput = S['PersonInput']
export type PersonPatch = S['PersonPatch']
export type OwnPersonPatch = S['OwnPersonPatch']
export type PersonWithSecret = S['PersonWithSecret']
export type PersonColor = Person['color']
export type WebhookTest = S['WebhookTest']
export type WebhookPreview = S['WebhookPreview']
export type FilterCheck = S['ValidateOutBody']

export const peopleKeys = {
  all: ['people'] as const,
  list: ['people', 'list'] as const,
  mentions: ['people', 'mentions'] as const,
  sampleItems: ['people', 'sample-items'] as const,
  preview: (id: string, itemId: string) => ['people', 'preview', id, itemId] as const,
}

export const peopleQuery = queryOptions({
  queryKey: peopleKeys.list,
  queryFn: ({ signal }) => api<{ items: Person[] }>('/people', { signal }).then((r) => r.items),
})

/** Mention counts per handle; `person_id` ties an entry to a person. */
export const mentionCountsQuery = queryOptions({
  queryKey: peopleKeys.mentions,
  queryFn: ({ signal }) => api<{ items: MentionCount[] }>('/mentions', { signal }).then((r) => r.items),
})

/** sampleItemsQuery feeds the "preview with an item" picker: the newest items. */
export const sampleItemsQuery = queryOptions({
  queryKey: peopleKeys.sampleItems,
  queryFn: ({ signal }) => api<Page<Item>>('/items', { signal, query: { limit: 20, sort: 'updated_at:desc' } }).then((r) => r.items),
  staleTime: 60_000,
})

const rev = (p: Pick<Person, 'revision'>) => `"r${p.revision}"`
const pid = (id: string) => encodeURIComponent(id)

// The calls below return secrets (create, rotate) or send them (headers).
// They are plain functions, not cached queries, so nothing secret lands in a
// cache key or in the query cache.
export const createPerson = (input: PersonInput) => api<PersonWithSecret>('/people', { method: 'POST', body: input })
export const updatePerson = (p: Person, patch: PersonPatch) => api<Person>(`/people/${pid(p.id)}`, { method: 'PATCH', body: patch, ifMatch: rev(p) })
export const updateMyPerson = (p: Person, patch: OwnPersonPatch) => api<Person>('/people/me', { method: 'PATCH', body: patch, ifMatch: rev(p) })
export const deletePerson = (p: Person) => api<void>(`/people/${pid(p.id)}`, { method: 'DELETE', ifMatch: rev(p) })
export const rotateSecret = (p: Person) => api<PersonWithSecret>(`/people/${pid(p.id)}/rotate-secret`, { method: 'POST' })
export const testPerson = (p: Person) => api<WebhookTest>(`/people/${pid(p.id)}/test`, { method: 'POST', body: {} })
export const previewPayload = (p: Person, itemId?: string) => api<WebhookPreview>(`/people/${pid(p.id)}/preview`, { query: { item_id: itemId } })
export const validateFilter = (filter: string, signal?: AbortSignal) => api<FilterCheck>('/filters/validate', { method: 'POST', body: { filter }, signal })

/** hostOf shows only the host of a webhook URL (what a read-only viewer should see). */
export function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url.replace(/^https?:\/\//, '').split('/')[0] ?? url
  }
}
