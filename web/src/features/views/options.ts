import type { View } from '@/lib/api/types'

/**
 * View.options is free-form JSON on the server (≤ 8 KiB). These are the keys
 * the web UI reads and writes, with defaults; unknown keys are kept as they
 * are so other clients can store their own.
 *
 *   board:    { source: "group" | "tags", tags: string[], hide_empty: bool }
 *   gallery:  { size: "sm" | "md" | "lg" }
 *   timeline: { date_field: "auto" | "start_at" | "due_at", color_by: "" | "status" | "labels.<key>" }
 *   aisle:    { group_key: string, qty_key: string }
 *   table:    { density: "comfortable" | "compact", sizing: { [column]: px }, order: [column] }
 *   new_items: { kind: "task" | "note", text: string }   what the composer starts with in this view
 *   quick_filters: [{ kind: "label", key, value } | { kind: "tag", tag }]
 *   sort_more: ["field:dir", …]   tie-breakers after `sort` (the API sorts by one field)
 */

export interface BoardOptions {
  /** Columns come from the view's group_by, or from chosen tags. */
  source: 'group' | 'tags'
  tags: string[]
  hide_empty: boolean
}

export type CardSize = 'sm' | 'md' | 'lg'

export interface GalleryOptions {
  size: CardSize
}

export interface TimelineOptions {
  date_field: 'auto' | 'start_at' | 'due_at'
  color_by: string
}

export interface AisleOptions {
  group_key: string
  qty_key: string
}

export interface TableOptions {
  density: 'comfortable' | 'compact'
  sizing: Record<string, number>
  order: string[]
}

export interface NewItemOptions {
  kind: 'task' | 'note'
  /** Composer starting text, e.g. "#links", so new items match the view's filter. */
  text: string
}

export type QuickFilter = { kind: 'label'; key: string; value: string } | { kind: 'tag'; tag: string }

export interface ViewOptions {
  board: BoardOptions
  gallery: GalleryOptions
  timeline: TimelineOptions
  aisle: AisleOptions
  table: TableOptions
  new_items: NewItemOptions
  quick_filters: QuickFilter[]
  sort_more: string[]
}

type Raw = Record<string, unknown>

const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {})
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const pick = <T extends string>(v: unknown, allowed: readonly T[], def: T): T => (allowed.includes(v as T) ? (v as T) : def)
const str = (v: unknown, def = ''): string => (typeof v === 'string' ? v : def)

export const LABEL_KEY = /^[a-z][a-z0-9_]{0,31}$/

/** readOptions reads a view's options with defaults. */
export function readOptions(raw: Raw | undefined | null, view?: Pick<View, 'group_by'>): ViewOptions {
  const o = obj(raw)
  const b = obj(o.board)
  const g = obj(o.gallery)
  const t = obj(o.timeline)
  const a = obj(o.aisle)
  const tb = obj(o.table)
  const n = obj(o.new_items)
  const groupKey = view?.group_by?.startsWith('labels.') ? view.group_by.slice(7) : ''
  const sizing: Record<string, number> = {}
  for (const [k, v] of Object.entries(obj(tb.sizing))) if (typeof v === 'number' && v >= 40 && v <= 1200) sizing[k] = Math.round(v)
  const quick: QuickFilter[] = []
  if (Array.isArray(o.quick_filters)) {
    for (const q of o.quick_filters) {
      const x = obj(q)
      if (x.kind === 'label' && typeof x.key === 'string' && LABEL_KEY.test(x.key) && typeof x.value === 'string') quick.push({ kind: 'label', key: x.key, value: x.value })
      else if (x.kind === 'tag' && typeof x.tag === 'string' && x.tag) quick.push({ kind: 'tag', tag: x.tag })
    }
  }
  return {
    board: { source: pick(b.source, ['group', 'tags'] as const, 'group'), tags: strs(b.tags), hide_empty: b.hide_empty === true },
    gallery: { size: pick(g.size, ['sm', 'md', 'lg'] as const, 'md') },
    timeline: { date_field: pick(t.date_field, ['auto', 'start_at', 'due_at'] as const, 'auto'), color_by: str(t.color_by) },
    aisle: { group_key: LABEL_KEY.test(str(a.group_key)) ? str(a.group_key) : groupKey || 'aisle', qty_key: LABEL_KEY.test(str(a.qty_key)) ? str(a.qty_key) : 'qty' },
    table: { density: pick(tb.density, ['comfortable', 'compact'] as const, 'comfortable'), sizing, order: strs(tb.order) },
    new_items: { kind: pick(n.kind, ['task', 'note'] as const, 'task'), text: str(n.text).replace(/\s+/g, ' ').slice(0, 200) },
    quick_filters: quick,
    sort_more: strs(o.sort_more).filter((s) => /^[a-z_]+(\.[a-z][a-z0-9_]*)?:(asc|desc)$/.test(s)),
  }
}

export type OptionsPatch = { [K in keyof ViewOptions]?: ViewOptions[K] extends unknown[] ? ViewOptions[K] : Partial<ViewOptions[K]> }

/** mergeOptions applies a patch to raw options, keeping keys it does not know. */
export function mergeOptions(raw: Raw | undefined | null, patch: OptionsPatch): Raw {
  const out: Raw = { ...obj(raw) }
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue
    out[k] = Array.isArray(v) ? v : { ...obj(out[k]), ...(v as Raw) }
  }
  return out
}
