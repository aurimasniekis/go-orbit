import type { Item } from '@/lib/api/types'

/**
 * Timeline (agenda) placement: items on a day rail by their date, in the
 * browser's timezone (or a given one). A multi-day span (start_at → end_at on
 * a later day) starts on its first day, continues as a bar through the days
 * between and ends on its last. Items without the date go to "No date".
 */

export type DateField = 'auto' | 'start_at' | 'due_at'

export type EntryKind = 'point' | 'start' | 'middle' | 'end'

export interface TimelineEntry {
  item: Item
  kind: EntryKind
  /** The instant this entry stands for on its day (start, end, or the day itself for middles). */
  at: number
  /** "14:00", or "" for all-day entries and span middles. */
  time: string
  /** Day number within a span (1-based) and the span's length in days. */
  day?: number
  days?: number
}

export interface TimelineDay {
  /** YYYY-MM-DD in the timezone. */
  key: string
  entries: TimelineEntry[]
}

export interface TimelineResult {
  days: TimelineDay[]
  undated: Item[]
}

/** The longest span drawn day by day; longer spans show their first and last days only. */
export const MAX_SPAN_DAYS = 62

const fmtCache = new Map<string, { day: Intl.DateTimeFormat; time: Intl.DateTimeFormat }>()
function fmts(timeZone: string | undefined) {
  const k = timeZone ?? ''
  let f = fmtCache.get(k)
  if (!f) {
    f = {
      day: new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }),
      time: new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
    }
    fmtCache.set(k, f)
  }
  return f
}

/** dayKey is the calendar day of an instant in the timezone, as YYYY-MM-DD. */
export function dayKey(d: Date | number, timeZone?: string): string {
  const parts = fmts(timeZone).day.formatToParts(d)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function timeOfDay(d: Date | number, timeZone?: string): string {
  return fmts(timeZone).time.format(d)
}

/** addDays moves a YYYY-MM-DD key by n calendar days. */
export function addDays(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number)
  const t = new Date(Date.UTC(y!, m! - 1, d! + n, 12))
  return t.toISOString().slice(0, 10)
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000)
}

/** itemDate picks the instant an item is placed by. */
export function itemDate(item: Item, field: DateField): string | null {
  if (field === 'start_at') return item.start_at
  if (field === 'due_at') return item.due_at
  return item.start_at ?? item.due_at
}

export function timelineDays(items: Item[], opts: { field: DateField; timeZone?: string; now?: Date }): TimelineResult {
  const tz = opts.timeZone
  const byDay = new Map<string, TimelineEntry[]>()
  const undated: Item[] = []
  const put = (key: string, e: TimelineEntry) => {
    const l = byDay.get(key)
    if (l) l.push(e)
    else byDay.set(key, [e])
  }
  for (const item of items) {
    const iso = itemDate(item, opts.field)
    if (!iso) {
      undated.push(item)
      continue
    }
    const at = Date.parse(iso)
    if (!Number.isFinite(at)) {
      undated.push(item)
      continue
    }
    const startKey = dayKey(at, tz)
    const usesStart = iso === item.start_at
    const end = usesStart && item.end_at ? Date.parse(item.end_at) : NaN
    // An all-day span ending at midnight ends the day before.
    const endKey = Number.isFinite(end) && end > at ? dayKey(item.all_day ? end - 1 : end, tz) : startKey
    const span = daysBetween(startKey, endKey)
    const time = item.all_day ? '' : timeOfDay(at, tz)
    if (span <= 0) {
      put(startKey, { item, kind: 'point', at, time })
      continue
    }
    const days = span + 1
    put(startKey, { item, kind: 'start', at, time, day: 1, days })
    const mids = Math.min(span - 1, MAX_SPAN_DAYS)
    for (let i = 1; i <= mids; i++) {
      const k = addDays(startKey, i)
      put(k, { item, kind: 'middle', at: Date.parse(`${k}T00:00:00Z`), time: '', day: i + 1, days })
    }
    put(endKey, { item, kind: 'end', at: end, time: item.all_day ? '' : timeOfDay(end, tz), day: days, days })
  }

  // Today is always on the rail when it falls inside the range, so "Now" has a place.
  if (opts.now && byDay.size) {
    const today = dayKey(opts.now, tz)
    const keys = [...byDay.keys()].sort()
    if (keys[0]! <= today && today <= keys[keys.length - 1]! && !byDay.has(today)) byDay.set(today, [])
  }

  const rank: Record<EntryKind, number> = { middle: 0, end: 1, start: 2, point: 2 }
  const days = [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, entries]) => ({
      key,
      entries: entries.sort((a, b) => {
        // Bars carrying over from earlier days first, then all-day, then by time.
        const r = rank[a.kind] - rank[b.kind]
        if (r) return r
        const ad = a.time === '' ? 0 : 1
        const bd = b.time === '' ? 0 : 1
        return ad - bd || a.at - b.at || a.item.title.localeCompare(b.item.title)
      }),
    }))
  return { days, undated }
}

/** navOrder is the keyboard order: each item once, at its first entry, then the undated ones. */
export function navOrder(r: TimelineResult): Item[] {
  const seen = new Set<string>()
  const out: Item[] = []
  for (const d of r.days)
    for (const e of d.entries) {
      if (e.kind === 'middle' || e.kind === 'end' || seen.has(e.item.id)) continue
      seen.add(e.item.id)
      out.push(e.item)
    }
  return [...out, ...r.undated]
}

const dayLabelFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
const dayLabelYearFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/** dayLabel: "Sat 12 Dec" (with the year when it is not the current one). */
export function dayLabel(key: string, todayKey: string): string {
  const d = new Date(`${key}T12:00:00Z`)
  return (key.slice(0, 4) === todayKey.slice(0, 4) ? dayLabelFmt : dayLabelYearFmt).format(d).replace(',', '')
}

/** relativeDay: "Today", "Tomorrow", "Yesterday", or "". */
export function relativeDay(key: string, todayKey: string): string {
  const n = daysBetween(todayKey, key)
  return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : ''
}
