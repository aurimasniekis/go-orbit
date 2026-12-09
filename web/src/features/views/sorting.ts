import type { Item, LabelKey } from '@/lib/api/types'

/**
 * Client-side ordering. The API sorts by one field (`sort`); a view can add
 * tie-breakers (`options.sort_more`), and the table sorts by any column
 * without saving. Comparators mirror the server: enum labels by the key's
 * value order, numbers numerically, missing values last.
 */

export interface SortSpec {
  field: string
  desc: boolean
}

export const SORT_FIELDS = ['created_at', 'updated_at', 'due_at', 'start_at', 'title', 'sort_key'] as const

export function parseSort(s: string | undefined | null): SortSpec | null {
  if (!s) return null
  const [field, dir] = s.split(':')
  if (!field) return null
  return { field, desc: dir === 'desc' }
}

export function formatSort(s: SortSpec): string {
  return `${s.field}:${s.desc ? 'desc' : 'asc'}`
}

/** sortValue reads the comparable value of a field, or null when missing. */
export function sortValue(item: Item, field: string, labelKeys: Map<string, LabelKey>): string | number | null {
  if (field.startsWith('labels.')) {
    const key = field.slice(7)
    const v = item.labels[key]
    if (v === undefined) return null
    const def = labelKeys.get(key)
    if (def?.type === 'enum' && def.values.length) {
      const i = def.values.findIndex((x) => x.value === v)
      return i < 0 ? def.values.length : i
    }
    if (def?.type === 'number') {
      const n = Number(v)
      return Number.isFinite(n) ? n : null
    }
    if (def?.type === 'duration') return durationMinutes(v) ?? v.toLowerCase()
    return v.toLowerCase()
  }
  switch (field) {
    case 'title':
      return item.title.toLowerCase()
    case 'status':
      return ['open', 'in_progress', 'done', 'archived'].indexOf(item.status)
    case 'source':
      return item.source
    case 'tags':
      return item.tags[0] ?? null
    case 'place':
      return item.place?.name?.toLowerCase() ?? null
    case 'sort_key':
      return item.sort_key
    case 'created_at':
    case 'updated_at':
    case 'due_at':
    case 'start_at':
    case 'end_at':
    case 'completed_at': {
      const v = item[field]
      return v ? Date.parse(v) : null
    }
    default:
      return null
  }
}

/** compareItems orders two items by the specs in turn; missing values sort last either way. */
export function compareItems(a: Item, b: Item, specs: SortSpec[], labelKeys: Map<string, LabelKey>): number {
  for (const s of specs) {
    const x = sortValue(a, s.field, labelKeys)
    const y = sortValue(b, s.field, labelKeys)
    if (x === y) continue
    if (x === null) return 1
    if (y === null) return -1
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })
    if (c !== 0) return s.desc ? -c : c
  }
  return 0
}

/**
 * applyTieBreakers re-sorts the server's list only when the view has
 * tie-breakers; the primary sort is the server's, so equal primary values
 * keep the server's order unless a tie-breaker decides.
 */
export function applyTieBreakers(items: Item[], sort: string, more: string[], labelKeys: Map<string, LabelKey>): Item[] {
  if (!more.length) return items
  const specs = [parseSort(sort) ?? { field: 'created_at', desc: true }, ...more.map(parseSort).filter((s): s is SortSpec => !!s)]
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => compareItems(a.item, b.item, specs, labelKeys) || a.i - b.i)
    .map((x) => x.item)
}

/** durationMinutes reads "45m", "2h", "1h30m", "1.5h", "2d" as minutes. */
export function durationMinutes(v: string): number | null {
  const s = v.trim().toLowerCase().replace(/\s+/g, '')
  if (!s) return null
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s)
  const re = /(\d+(?:\.\d+)?)(d|h|m|min|mins)/g
  let total = 0
  let used = 0
  for (const m of s.matchAll(re)) {
    const n = Number(m[1])
    total += m[2] === 'd' ? n * 1440 : m[2] === 'h' ? n * 60 : n
    used += m[0].length
  }
  return used === s.length ? total : null
}
