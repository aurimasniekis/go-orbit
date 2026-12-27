import { groupItems, NONE_KEY, type ItemGroup } from '@/features/views/grouping'
import { keyName, labelValue, STATUS_META } from '@/features/items/labels'
import { isNote } from '@/features/items/notes'
import type { Item, ItemStatus, LabelKey, PatchItemInput } from '@/lib/api/types'
import type { BoardOptions } from '../../options'
import { evenKeys, increasing, keyBetween } from './fractional'

/**
 * Board columns and moves. Columns come from the view's group_by (a label
 * key's values in their defined order, including empty ones; status; due or
 * source, which are read-only) or from chosen tags. A move between columns
 * writes that column's value; a move inside a column writes sort_key, when
 * the view is sorted by it (manual order).
 */

export const TAG_NONE = 't:__none'

export type ColumnTarget =
  | { kind: 'label'; key: string; value: string | null }
  | { kind: 'status'; status: ItemStatus }
  | { kind: 'tag'; tag: string | null }

/** boardGroupBy: a board without grouping shows status columns. */
export function boardGroupBy(groupBy: string): string {
  return groupBy || 'status'
}

/** boardTags: the tag columns, the chosen ones or the most used (at most 8). */
export function boardTags(items: Item[], opts: BoardOptions): string[] {
  if (opts.tags.length) return opts.tags
  const counts = new Map<string, number>()
  for (const it of items) for (const t of it.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([t]) => t)
}

/** boardColumns builds the columns, empty ones included unless hide_empty. */
export function boardColumns(items: Item[], groupBy: string, opts: BoardOptions, labelKeys: Map<string, LabelKey>, now: Date): ItemGroup[] {
  let cols: ItemGroup[]
  if (opts.source === 'tags') {
    const tags = boardTags(items, opts)
    const by = new Map<string, Item[]>(tags.map((t) => [t, []]))
    const none: Item[] = []
    for (const it of items) {
      const t = tags.find((x) => it.tags.includes(x))
      if (t) by.get(t)!.push(it)
      else none.push(it)
    }
    cols = tags.map((t) => ({ key: `t:${t}`, name: `#${t}`, tone: 'neutral' as const, items: by.get(t)! }))
    cols.push({ key: TAG_NONE, name: 'No tag', tone: 'neutral', items: none })
  } else {
    const g = boardGroupBy(groupBy)
    const groups = groupItems(items, g, labelKeys, now)
    if (g.startsWith('labels.')) {
      const key = g.slice(7)
      const def = labelKeys.get(key)
      const have = new Map(groups.map((x) => [x.key, x]))
      const known = (def?.values ?? []).map((v) => ({ key: `v:${v.value}`, ...labelValue(def, v.value), items: [] as Item[] }))
      cols = [...known.map((k) => have.get(k.key) ?? k), ...groups.filter((x) => !known.some((k) => k.key === x.key) && x.key !== NONE_KEY)]
      cols.push(have.get(NONE_KEY) ?? { key: NONE_KEY, name: `No ${keyName(key, def).toLowerCase()}`, tone: 'neutral', items: [] })
    } else if (g === 'status') {
      const have = new Map(groups.map((x) => [x.key, x]))
      const order: ItemStatus[] = ['open', 'in_progress', 'done']
      cols = order.map((s) => have.get(s) ?? { key: s, ...STATUS_META[s], items: [] })
      if (have.has('archived')) cols.push(have.get('archived')!)
    } else {
      cols = groups
    }
  }
  return opts.hide_empty ? cols.filter((c) => c.items.length > 0) : cols
}

/** columnTarget says what moving a card into a column writes; null for read-only columns. */
export function columnTarget(columnKey: string, groupBy: string, opts: Pick<BoardOptions, 'source'>): ColumnTarget | null {
  if (opts.source === 'tags') return { kind: 'tag', tag: columnKey === TAG_NONE ? null : columnKey.slice(2) }
  const g = boardGroupBy(groupBy)
  if (g.startsWith('labels.')) return { kind: 'label', key: g.slice(7), value: columnKey === NONE_KEY ? null : columnKey.slice(2) }
  if (g === 'status') return { kind: 'status', status: columnKey as ItemStatus }
  return null
}

/** canDrag: the board's columns can be written (label, status or tag columns). */
export function canDrag(groupBy: string, opts: Pick<BoardOptions, 'source'>): boolean {
  return columnTarget(opts.source === 'tags' ? TAG_NONE : '', groupBy, opts) !== null
}

/** canEnter: a note cannot go to the columns that mean progress or done. */
export function canEnter(item: Pick<Item, 'kind'>, to: ColumnTarget | null): boolean {
  return !(isNote(item) && to?.kind === 'status' && (to.status === 'done' || to.status === 'in_progress'))
}

/** targetPatch is the change that puts an item into a column. */
export function targetPatch(item: Item, from: ColumnTarget | null, to: ColumnTarget): PatchItemInput {
  switch (to.kind) {
    case 'label':
      return to.value === null ? { unset_labels: [to.key] } : { set_labels: { [to.key]: to.value } }
    case 'status':
      return { status: to.status }
    case 'tag': {
      const patch: PatchItemInput = {}
      const old = from?.kind === 'tag' ? from.tag : null
      if (old && item.tags.includes(old) && old !== to.tag) patch.remove_tags = [old]
      if (to.tag && !item.tags.includes(to.tag)) patch.add_tags = [to.tag]
      return patch
    }
  }
}

export interface MovePlan {
  item: Item
  patch: PatchItemInput
}

export interface MoveInput {
  item: Item
  fromKey: string
  toKey: string
  groupBy: string
  opts: Pick<BoardOptions, 'source'>
  /** Items of the target column in display order, without the moved item. */
  toItems: Item[]
  /** Drop position in toItems. */
  index: number
  /** The view is sorted by sort_key ascending: positions are saved. */
  manual: boolean
}

/**
 * planMove lists the PATCHes a drop needs: the moved item's column value and,
 * in a manually ordered view, its sort_key between the new neighbours. When
 * the neighbours have no usable keys, the whole target column is re-keyed
 * (only items whose key changes are written).
 */
export function planMove(m: MoveInput): MovePlan[] {
  const sameColumn = m.fromKey === m.toKey
  const to = columnTarget(m.toKey, m.groupBy, m.opts)
  if (!sameColumn && !canEnter(m.item, to)) return []
  const patch: PatchItemInput = !sameColumn && to ? targetPatch(m.item, columnTarget(m.fromKey, m.groupBy, m.opts), to) : {}
  const plans: MovePlan[] = []
  if (m.manual) {
    const index = Math.max(0, Math.min(m.index, m.toItems.length))
    const prev = m.toItems[index - 1]
    const next = m.toItems[index]
    const keys = m.toItems.map((x) => x.sort_key)
    if (increasing(keys)) {
      const k = keyBetween(prev?.sort_key ?? null, next?.sort_key ?? null)
      if (k !== m.item.sort_key) patch.sort_key = k
    } else {
      const order = [...m.toItems.slice(0, index), m.item, ...m.toItems.slice(index)]
      const fresh = evenKeys(order.length)
      order.forEach((it, i) => {
        if (it.id === m.item.id) {
          if (fresh[i] !== it.sort_key) patch.sort_key = fresh[i]
        } else if (fresh[i] !== it.sort_key) plans.push({ item: it, patch: { sort_key: fresh[i] } })
      })
    }
  }
  if (Object.keys(patch).length === 0 && plans.length === 0) return []
  return Object.keys(patch).length ? [{ item: m.item, patch }, ...plans] : plans
}

/** addPrefill is the composer text "+ Add" starts with in a column ("urgency=high ", "#garden "). */
export function addPrefill(target: ColumnTarget | null, base: { labels: Record<string, string>; tags: string[] }): string | null {
  const labels = { ...base.labels }
  const tags = [...base.tags]
  if (target?.kind === 'label') {
    if (target.value === null) delete labels[target.key]
    else labels[target.key] = target.value
  }
  if (target?.kind === 'tag' && target.tag && !tags.includes(target.tag)) tags.push(target.tag)
  // Status cannot be typed; a new item starts open.
  if (target?.kind === 'status' && target.status !== 'open') return null
  const quoteV = (v: string) => (/[\s"]/.test(v) ? `"${v.replace(/"/g, '')}"` : v)
  const parts = [...Object.entries(labels).map(([k, v]) => `${k}=${quoteV(v)}`), ...tags.map((t) => `#${t}`)]
  return parts.length ? parts.join(' ') + ' ' : ''
}
