import type { ChipTone } from '@/components/ui/chip'
import { dueBucket, type DueBucket } from '@/features/items/dates'
import { keyName, labelValue, SOURCE_META, SOURCE_ORDER, STATUS_META, STATUS_ORDER } from '@/features/items/labels'
import type { Item, LabelKey, View } from '@/lib/api/types'

/**
 * Client-side grouping (decisions.md: the server filters and sorts, the
 * browser groups). Items keep the server's order inside each group; groups
 * follow the label key's value order, the status/source order, or the due
 * buckets.
 */

export interface ItemGroup {
  /** Stable id for collapse state and React keys. */
  key: string
  /** Display name; empty for the single ungrouped group. */
  name: string
  tone: ChipTone
  items: Item[]
}

export const NONE_KEY = '__none'

const DUE_META: Record<DueBucket, { name: string; tone: ChipTone }> = {
  overdue: { name: 'Overdue', tone: 'urgent' },
  today: { name: 'Today', tone: 'time' },
  week: { name: 'This week', tone: 'primary' },
  later: { name: 'Later', tone: 'neutral' },
  none: { name: 'No date', tone: 'neutral' },
}
const DUE_ORDER: DueBucket[] = ['overdue', 'today', 'week', 'later', 'none']

/** groupLabel names the grouping for screen readers and headers: "Urgency", "Status", "Due". */
export function groupByName(groupBy: string, labelKeys: Map<string, LabelKey>): string {
  if (groupBy === 'status') return 'Status'
  if (groupBy === 'source') return 'Source'
  if (groupBy === 'due') return 'Due'
  if (groupBy.startsWith('labels.')) {
    const k = groupBy.slice(7)
    return keyName(k, labelKeys.get(k))
  }
  return ''
}

function bucket<K extends string>(items: Item[], keyOf: (it: Item) => K): Map<K, Item[]> {
  const m = new Map<K, Item[]>()
  for (const it of items) {
    const k = keyOf(it)
    const list = m.get(k)
    if (list) list.push(it)
    else m.set(k, [it])
  }
  return m
}

export function groupItems(items: Item[], groupBy: string, labelKeys: Map<string, LabelKey>, now: Date = new Date()): ItemGroup[] {
  if (groupBy === 'status') {
    const m = bucket(items, (it) => it.status)
    return STATUS_ORDER.filter((s) => m.has(s)).map((s) => ({ key: s, ...STATUS_META[s], items: m.get(s)! }))
  }
  if (groupBy === 'source') {
    const m = bucket(items, (it) => it.source)
    return SOURCE_ORDER.filter((s) => m.has(s)).map((s) => ({ key: s, ...SOURCE_META[s], items: m.get(s)! }))
  }
  if (groupBy === 'due') {
    const m = bucket(items, (it) => dueBucket(it.due_at ?? it.start_at, { now, allDay: it.all_day, note: it.kind === 'note' }))
    return DUE_ORDER.filter((b) => m.has(b)).map((b) => ({ key: b, ...DUE_META[b], items: m.get(b)! }))
  }
  if (groupBy.startsWith('labels.')) {
    const key = groupBy.slice(7)
    const def = labelKeys.get(key)
    const m = bucket(items, (it) => it.labels[key] ?? NONE_KEY)
    const known = (def?.values ?? []).map((v) => v.value)
    const rest = [...m.keys()].filter((v) => v !== NONE_KEY && !known.includes(v))
    if (def?.type === 'number') rest.sort((a, b) => Number(a) - Number(b) || a.localeCompare(b))
    else rest.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }))
    const order = [...known.filter((v) => m.has(v)), ...rest]
    const groups: ItemGroup[] = order.map((v) => ({ key: `v:${v}`, ...labelValue(def, v), items: m.get(v)! }))
    const none = m.get(NONE_KEY)
    if (none) groups.push({ key: NONE_KEY, name: `No ${keyName(key, def).toLowerCase()}`, tone: 'neutral', items: none })
    return groups
  }
  return [{ key: 'all', name: '', tone: 'neutral', items }]
}

export type Row = { type: 'header'; group: ItemGroup; collapsed: boolean } | { type: 'item'; item: Item; group: string }

/** buildRows flattens groups for the virtual list: a header per named group, then its items unless collapsed. */
export function buildRows(groups: ItemGroup[], collapsed: ReadonlySet<string>): Row[] {
  const rows: Row[] = []
  const named = !(groups.length === 1 && groups[0]!.name === '')
  for (const g of groups) {
    const c = named && collapsed.has(g.key)
    if (named) rows.push({ type: 'header', group: g, collapsed: c })
    if (!c) for (const item of g.items) rows.push({ type: 'item', item, group: g.key })
  }
  return rows
}

/**
 * mergeLingering keeps rows that just left the list (completed here a moment
 * ago) at their old position for a short while, so the check animation is
 * seen before the row goes.
 */
export function mergeLingering(items: Item[], lingering: ReadonlyMap<string, { item: Item; index: number }>): Item[] {
  if (lingering.size === 0) return items
  const present = new Set(items.map((i) => i.id))
  const out = items.slice()
  const missing = [...lingering.values()].filter((l) => !present.has(l.item.id)).sort((a, b) => a.index - b.index)
  for (const l of missing) out.splice(Math.min(l.index, out.length), 0, l.item)
  return out
}

/**
 * Which item fields a list row shows (View.visible_fields; empty means all).
 * DESIGN.md "Item row": the view chooses the label values; the source chip
 * and the first-image thumbnail are part of every row. Tags follow `tags`.
 */
export interface ChipFields {
  /** true: every label; a set: only these keys. */
  labels: true | ReadonlySet<string>
  tags: boolean
  source: boolean
  attachments: boolean
}

export function chipFields(view: Pick<View, 'visible_fields'> | undefined): ChipFields {
  const f = view?.visible_fields ?? []
  if (f.length === 0) return { labels: true, tags: true, source: true, attachments: true }
  const keys = new Set(f.filter((x) => x.startsWith('labels.')).map((x) => x.slice(7)))
  return { labels: f.includes('labels') ? true : keys, tags: f.includes('tags'), source: true, attachments: true }
}
