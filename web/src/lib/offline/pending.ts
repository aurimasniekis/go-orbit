import type { QueryClient } from '@tanstack/react-query'
import { listParams, type ItemPages } from '@/features/items/cache'
import { fromExpr, type Condition } from '@/features/views/filter/builder'
import { qk } from '@/lib/api/queries'
import type { Item, View } from '@/lib/api/types'
import { pendingItem } from './items'
import type { QueueEntry, QueuedRequest } from './queue'

/**
 * Items created while offline are shown in the lists they would land in
 * before they sync, with a quiet "Waiting to sync" mark (ItemChips). The
 * rules are best-effort and only ever add: the smart views by their obvious
 * rules, and custom views whose filter is a simple builder filter. Once the
 * queue replays, the lists refetch and the server's item replaces the
 * stand-in (the create is no longer pending, so it is not put back).
 * Loaded on demand (lib/offline/index.ts) only while creates are waiting.
 */

const open = (it: Item) => it.status !== 'done' && it.status !== 'archived'
const ms = (v: string | null) => (v ? Date.parse(v) : NaN)

function dayStart(now: Date, add: number): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + add).getTime()
}

/** matchesSmartView applies the seeded smart views' filters (migrations: create_views) to one item. */
export function matchesSmartView(slug: string, it: Item, now: Date): boolean | undefined {
  const t = dayStart(now, 1)
  const today = dayStart(now, 0)
  // A note is in Today on its own day only; a task stays until it is done.
  const onDay = (v: number) => v < t && (it.kind !== 'note' || v >= today)
  const due = ms(it.due_at)
  const start = ms(it.start_at)
  switch (slug) {
    case 'inbox':
      return it.triaged_at === null && open(it)
    case 'today':
      return open(it) && (onDay(due) || onDay(start))
    case 'upcoming':
      return open(it) && (due >= t || start >= t)
    case 'anytime':
      return open(it) && it.kind !== 'note' && !it.due_at && !it.start_at && it.triaged_at !== null
  }
  return undefined
}

function values(v: Condition['value']): string[] {
  return Array.isArray(v) ? v : v === undefined ? [] : [String(v)]
}

/** condition evaluates one builder condition; undefined when it is not one of the simple kinds handled here. */
function condition(c: Condition, it: Item): boolean | undefined {
  const vs = values(c.value)
  const field = (): string | null | undefined => {
    if (c.field === 'status') return it.status
    if (c.field === 'kind') return it.kind
    if (c.field.startsWith('labels.')) return it.labels[c.field.slice(7)]
    return undefined
  }
  if (c.field === 'tags' || c.field === 'mentions') {
    const set = c.field === 'tags' ? it.tags : it.mentions
    if (c.op === 'has') return set.includes(vs[0] ?? '')
    if (c.op === 'has_not') return !set.includes(vs[0] ?? '')
    return undefined
  }
  if (c.field === 'inbox') return c.op === 'yes' ? it.triaged_at === null : c.op === 'no' ? it.triaged_at !== null : undefined
  if (c.field === 'due_at' || c.field === 'start_at') {
    if (c.op === 'set') return !!it[c.field]
    if (c.op === 'not_set') return !it[c.field]
    return undefined
  }
  if (c.field !== 'status' && c.field !== 'kind' && !c.field.startsWith('labels.')) return undefined
  const v = field()
  switch (c.op) {
    case 'is':
      return v === vs[0]
    case 'is_not':
      // `!(labels.x == "v")`: also true without the label.
      return v !== vs[0]
    case 'is_other':
      // `labels.x != "v"`: the label must be set (core-api.md "Filter language").
      return v != null && v !== vs[0]
    case 'any_of':
      return v != null && vs.includes(v)
    case 'none_of':
      return v == null || !vs.includes(v)
    case 'set':
      return v != null
    case 'not_set':
      return v == null
  }
  return undefined
}

/** matchesFilter evaluates a custom view's filter when it is a simple builder filter; undefined otherwise. */
export function matchesFilter(filter: string, it: Item): boolean | undefined {
  if (!filter.trim()) return true
  const r = fromExpr(filter)
  if (!r.ok) return undefined
  const results = r.model.conditions.map((c) => condition(c, it))
  if (results.some((x) => x === undefined)) return undefined
  return r.model.match === 'all' ? results.every(Boolean) : results.some(Boolean)
}

/** belongsIn decides whether a stand-in goes into the list a query key describes (false when unsure). */
export function belongsIn(params: Record<string, unknown>, it: Item, views: View[] | null | undefined, now: Date): boolean {
  // Search, near-me and ad-hoc filtered lists (the agent inbox) are left alone.
  if (params.q || params.near || params.filter || typeof params.view !== 'string') return false
  const smart = matchesSmartView(params.view, it, now)
  if (smart !== undefined) return smart
  const view = views?.find((v) => v.slug === params.view || v.id === params.view)
  if (!view) return false
  return matchesFilter(view.filter, it) === true
}

/**
 * showPendingCreates puts a stand-in for each queued create at the top of
 * every cached list it belongs in (once), so an item captured offline is
 * where the user expects it.
 */
export function showPendingCreates(qc: QueryClient, pending: readonly QueuedRequest[], now: Date = new Date()): void {
  const creates = pending.filter((p) => p.kind === 'create')
  if (!creates.length) return
  const views = qc.getQueryData<View[] | null>(qk.views)
  const items = creates.map((p) => pendingItem(p, new Date((p as Partial<QueueEntry>).createdAt ?? now.getTime())))
  for (const q of qc.getQueryCache().findAll({ queryKey: qk.itemLists })) {
    const params = listParams(q.queryKey)
    const add = items.filter((it) => belongsIn(params, it, views, now))
    if (!add.length) continue
    qc.setQueryData<ItemPages>(q.queryKey, (data) => {
      if (!data || !Array.isArray(data.pages) || data.pages.length === 0) return data
      const have = new Set(data.pages.flatMap((p) => p.items.map((x) => x.id)))
      const fresh = add.filter((it) => !have.has(it.id))
      if (!fresh.length) return data
      const [first, ...rest] = data.pages
      return { ...data, pages: [{ ...first!, items: [...fresh, ...first!.items] }, ...rest] }
    })
  }
}
