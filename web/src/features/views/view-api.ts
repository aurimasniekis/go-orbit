import { api } from '@/lib/api/client'
import type { LabelKey, View, ViewInput } from '@/lib/api/types'
import { etagFor } from '@/features/items/api'

/** Typed calls for views, filters and label keys used by the views feature (docs/contracts/core-api.md "View"). */

export interface FilterCheck {
  ok: boolean
  message?: string
  /** Offset of the problem in UTF-16 code units. */
  position?: number
}

export function validateFilter(filter: string, signal?: AbortSignal): Promise<FilterCheck> {
  return api<FilterCheck>('/filters/validate', { method: 'POST', body: { filter }, signal })
}

export function getView(idOrSlug: string, signal?: AbortSignal): Promise<View> {
  return api<View>(`/views/${encodeURIComponent(idOrSlug)}`, { signal })
}

export function createView(input: ViewInput): Promise<View> {
  return api<View>('/views', { method: 'POST', body: input })
}

/** putView replaces a view; `ifMatch` is the ETag of the revision the change is based on, or `*`. */
export function putView(id: string, input: ViewInput, ifMatch: string): Promise<View> {
  return api<View>(`/views/${encodeURIComponent(id)}`, { method: 'PUT', body: input, ifMatch })
}

/** orderViews places custom views in this order (positions 1..n; shared views for the caller only) and returns every view. */
export function orderViews(ids: string[]): Promise<View[]> {
  return api<{ items: View[] }>('/views/order', { method: 'PUT', body: { ids } }).then((r) => r.items)
}

/** resetViewPreferences drops the caller's own layout, grouping, sort, fields and options of a built-in view. */
export function resetViewPreferences(id: string): Promise<View> {
  return api<View>(`/views/${encodeURIComponent(id)}/preferences`, { method: 'DELETE' })
}

export function deleteView(id: string, revision?: number): Promise<void> {
  return api<void>(`/views/${encodeURIComponent(id)}`, { method: 'DELETE', ifMatch: revision ? etagFor(revision) : undefined })
}

export function createLabelKey(input: Partial<Pick<LabelKey, 'key' | 'name' | 'type' | 'icon' | 'values'>>): Promise<LabelKey> {
  return api<LabelKey>('/label-keys', { method: 'POST', body: input })
}

/** toInput is the editable part of a view, as PUT /views/{id} takes it. */
export function toInput(v: View): ViewInput {
  return {
    name: v.name,
    slug: v.slug,
    icon: v.icon,
    description: v.description,
    filter: v.filter,
    layout: v.layout,
    group_by: v.group_by,
    sort: v.sort,
    visible_fields: [...v.visible_fields],
    options: { ...v.options },
    position: v.position,
    shared_with: [...v.shared_with],
  }
}

/** applyInput shows a view as it will be once `input` is saved (optimistic copy). */
export function applyInput(v: View, input: ViewInput): View {
  return {
    ...v,
    name: input.name,
    slug: input.slug || v.slug,
    icon: input.icon ?? v.icon,
    icon_style: input.icon_style ?? v.icon_style,
    description: input.description ?? v.description,
    filter: input.filter ?? v.filter,
    layout: (input.layout || 'list') as View['layout'],
    group_by: input.group_by ?? v.group_by,
    sort: input.sort ?? v.sort,
    visible_fields: input.visible_fields ?? v.visible_fields,
    options: input.options ?? v.options,
    position: input.position ?? v.position,
    shared_with: input.shared_with ?? v.shared_with,
  }
}

/** uniqueSlug derives a free slug from a name ("Groceries" → "groceries", then "groceries-2"). */
export function uniqueSlug(name: string, taken: Iterable<string>): string {
  const used = new Set(taken)
  let base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56)
  if (!base) base = 'view'
  if (['inbox', 'today', 'upcoming', 'anytime'].includes(base)) base = `${base}-view`
  if (!used.has(base)) return base
  for (let i = 2; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`
}
