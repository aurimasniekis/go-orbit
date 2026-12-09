import { keyName } from '@/features/items/labels'
import type { Item, LabelKey } from '@/lib/api/types'
import type { OptionsPatch, TableOptions } from '../../options'

/**
 * Table columns come from the view's visible_fields (in order): `title` is
 * always first and pinned, `labels` expands to the label keys most rows
 * use (commonLabelKeys), `labels.<key>` is one key (any other key is a
 * switch away in Edit view → Fields). Column order and widths the user sets are kept
 * in the view's options (options.table.order / .sizing).
 */

export const TITLE = 'title'
export const ACTIONS = 'actions'

/** Fields a table column can show, besides labels.<key>. */
export const TABLE_FIELDS = ['status', 'tags', 'due_at', 'start_at', 'end_at', 'place', 'source', 'created_at', 'updated_at', 'attachments', 'mentions'] as const

const FIELD_NAMES: Record<string, string> = {
  title: 'Item',
  status: 'Status',
  tags: 'Tags',
  due_at: 'Due',
  start_at: 'Starts',
  end_at: 'Ends',
  place: 'Place',
  source: 'Source',
  created_at: 'Created',
  updated_at: 'Updated',
  completed_at: 'Completed',
  attachments: 'Files',
  mentions: 'Mentions',
  labels: 'Labels',
}

/** fieldName is the display name of a field or label key ("Due", "Urgency"). */
export function fieldName(id: string, labelKeys: Map<string, LabelKey>): string {
  if (id.startsWith('labels.')) {
    const k = id.slice(7)
    return keyName(k, labelKeys.get(k))
  }
  return FIELD_NAMES[id] ?? id
}

/** Share of the loaded rows a label key needs to get a column from `labels`, and the most such columns. */
export const COMMON_SHARE = 0.2
export const COMMON_MAX = 6

/**
 * commonLabelKeys picks the label keys worth a column: used by at least
 * `share` of the items, the most used first (ties in label-key order), at
 * most `max`, returned in label-key order. A view over everything then shows a
 * handful of well-filled columns instead of one per key in use.
 */
export function commonLabelKeys(items: Item[], labelKeys: Map<string, LabelKey>, share = COMMON_SHARE, max = COMMON_MAX): string[] {
  if (items.length === 0) return []
  const counts = new Map<string, number>()
  for (const it of items) for (const k of Object.keys(it.labels)) counts.set(k, (counts.get(k) ?? 0) + 1)
  const min = Math.max(1, Math.ceil(items.length * share))
  const pos = (k: string) => labelKeys.get(k)?.position ?? 1e9
  const byKeyOrder = (a: string, b: string) => pos(a) - pos(b) || a.localeCompare(b)
  return [...counts]
    .filter(([, n]) => n >= min)
    .sort(([a, x], [b, y]) => y - x || byKeyOrder(a, b))
    .slice(0, max)
    .map(([k]) => k)
    .sort(byKeyOrder)
}

/** tableColumnIds resolves the view's visible fields to column ids (title first). */
export function tableColumnIds(visibleFields: string[], labelKeys: Map<string, LabelKey>, items: Item[]): string[] {
  const fields = visibleFields.length ? visibleFields : ['status', 'labels', 'tags', 'due_at', 'source', 'created_at']
  const out: string[] = [TITLE]
  const add = (id: string) => {
    if (!out.includes(id)) out.push(id)
  }
  for (const f of fields) {
    if (f === 'labels') {
      for (const k of commonLabelKeys(items, labelKeys, COMMON_SHARE, visibleFields.length ? COMMON_MAX : 4)) add(`labels.${k}`)
    } else if (f.startsWith('labels.') || (TABLE_FIELDS as readonly string[]).includes(f)) add(f)
  }
  return out
}

/** orderColumns applies a saved order: saved columns first in their order, new ones after in default order; title stays first. */
export function orderColumns(ids: string[], saved: string[]): string[] {
  const rest = ids.filter((id) => id !== TITLE)
  const known = saved.filter((id) => rest.includes(id))
  return [TITLE, ...known, ...rest.filter((id) => !known.includes(id))]
}

/** moveColumn moves `active` to where `over` is; title cannot move or be passed. */
export function moveColumn(order: string[], active: string, over: string): string[] {
  if (active === TITLE || over === TITLE || active === over) return order
  const from = order.indexOf(active)
  const to = order.indexOf(over)
  if (from < 0 || to < 0) return order
  const next = order.slice()
  next.splice(from, 1)
  next.splice(to, 0, active)
  return next
}

/** pruneSizing keeps widths for existing columns only. */
export function pruneSizing(sizing: Record<string, number>, ids: string[]): Record<string, number> {
  return Object.fromEntries(Object.entries(sizing).filter(([k]) => ids.includes(k)))
}

/** tablePatch is the options change that stores column order and widths. */
export function tablePatch(order: string[], sizing: Record<string, number>, ids: string[]): OptionsPatch {
  return { table: { order: order.filter((id) => id !== TITLE && ids.includes(id)), sizing: pruneSizing(sizing, ids) } }
}

/** sameTableState compares what would be stored, to skip writes that change nothing. */
export function sameTableState(a: Pick<TableOptions, 'order' | 'sizing'>, b: Pick<TableOptions, 'order' | 'sizing'>): boolean {
  return JSON.stringify(a.order) === JSON.stringify(b.order) && JSON.stringify(Object.entries(a.sizing).sort()) === JSON.stringify(Object.entries(b.sizing).sort())
}

/** defaultWidth per column kind (px). */
export function defaultWidth(id: string, labelKeys: Map<string, LabelKey>): number {
  if (id === TITLE) return 340
  if (id === ACTIONS) return 48
  if (id.startsWith('labels.')) {
    const t = labelKeys.get(id.slice(7))?.type
    return t === 'number' || t === 'duration' ? 110 : t === 'date' ? 140 : 150
  }
  switch (id) {
    case 'status':
      return 140
    case 'tags':
      return 180
    case 'place':
      return 180
    case 'source':
      return 130
    case 'attachments':
      return 90
    default:
      return 136
  }
}

/** sortable: a column the API can sort a view by (so the sort can be saved). */
export function serverSortable(id: string): boolean {
  return ['title', 'due_at', 'start_at', 'created_at', 'updated_at'].includes(id) || id.startsWith('labels.')
}
