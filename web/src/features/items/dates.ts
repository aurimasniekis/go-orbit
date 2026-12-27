/**
 * Date wording for items (DESIGN.md "Wording"): "Today 14:00", "Tomorrow",
 * "Sat 9:00", "12 Nov"; 24-hour clock, local time; relative phrases go in
 * tooltips.
 */

const DAY = 86_400_000
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short' })
const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const dayMonthYear = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const full = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' })
const fullDate = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

export function toDate(v: string | Date | null | undefined): Date | null {
  if (!v) return null
  const d = v instanceof Date ? v : new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

/** dayDiff is the number of calendar days from `now` to `d` in local time (0 today, 1 tomorrow, -1 yesterday). */
export function dayDiff(d: Date, now: Date): number {
  return Math.round((startOfDay(d).getTime() - startOfDay(now).getTime()) / DAY)
}

/** formatTime renders the 24-hour time without a leading zero: "9:00", "14:30". */
export function formatTime(d: Date): string {
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** formatDay names a calendar day: Today, Tomorrow, Yesterday, a weekday within the week, else "12 Nov" (with the year when it differs). */
export function formatDay(d: Date, now: Date = new Date()): string {
  const diff = dayDiff(d, now)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  if (diff > 1 && diff < 7) return weekday.format(d)
  if (diff < -1 && diff > -7) return weekday.format(d)
  return d.getFullYear() === now.getFullYear() ? dayMonth.format(d) : dayMonthYear.format(d)
}

/**
 * formatWhen is the short form of a date with its time: "Today 14:00",
 * "Tomorrow 9:00", "Sat 9:00", "12 Nov". All-day dates and dates more than a
 * week away drop the time.
 */
export function formatWhen(v: string | Date | null | undefined, opts: { now?: Date; allDay?: boolean } = {}): string {
  const d = toDate(v)
  if (!d) return ''
  const now = opts.now ?? new Date()
  const day = formatDay(d, now)
  const diff = Math.abs(dayDiff(d, now))
  if (opts.allDay || diff >= 7) return day
  return `${day} ${formatTime(d)}`
}

/**
 * formatRange renders a start–end span. On one day it is the day with both
 * times ("Today 14:00–15:30", "17 Dec 20:00–22:00": the start time is kept
 * even when the day is far away); across days, both ends in short form.
 */
export function formatRange(start: string | null | undefined, end: string | null | undefined, opts: { now?: Date; allDay?: boolean } = {}): string {
  const s = toDate(start)
  const e = toDate(end)
  if (!s) return ''
  if (!e) return formatWhen(s, opts)
  const now = opts.now ?? new Date()
  if (dayDiff(s, e) === 0) return opts.allDay ? formatDay(s, now) : `${formatDay(s, now)} ${formatTime(s)}–${formatTime(e)}`
  return `${formatWhen(s, opts)} – ${formatWhen(e, opts)}`
}

/** formatAge is a compact age for the row's time column: "now", "12m", "3h", "Yesterday", "Mon", "12 Nov". */
export function formatAge(v: string | Date | null | undefined, now: Date = new Date()): string {
  const d = toDate(v)
  if (!d) return ''
  const s = Math.round((now.getTime() - d.getTime()) / 1000)
  if (s < 0) return formatDay(d, now)
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (dayDiff(d, now) === 0) return `${Math.floor(s / 3600)}h`
  return formatDay(d, now)
}

/** formatFull is the unambiguous form for tooltips and details: "Sat, 14 Nov 2026, 9:00". */
export function formatFull(v: string | Date | null | undefined, opts: { allDay?: boolean } = {}): string {
  const d = toDate(v)
  if (!d) return ''
  return opts.allDay ? fullDate.format(d) : full.format(d)
}

/** formatRelative is the tooltip phrase: "in 3 hours", "yesterday", "2 weeks ago". */
export function formatRelative(v: string | Date | null | undefined, now: Date = new Date()): string {
  const d = toDate(v)
  if (!d) return ''
  const s = (d.getTime() - now.getTime()) / 1000
  const abs = Math.abs(s)
  if (abs < 45) return 'now'
  if (abs < 2700) return rtf.format(Math.round(s / 60), 'minute')
  if (abs < 64_800) return rtf.format(Math.round(s / 3600), 'hour')
  const days = dayDiff(d, now)
  if (Math.abs(days) < 7) return rtf.format(days, 'day')
  if (Math.abs(days) < 45) return rtf.format(Math.round(days / 7), 'week')
  if (Math.abs(days) < 365) return rtf.format(Math.round(days / 30), 'month')
  return rtf.format(Math.round(days / 365), 'year')
}

/** isOverdue: a timed due date before now, or an all-day due date before today. */
export function isOverdue(due: string | null | undefined, opts: { now?: Date; allDay?: boolean } = {}): boolean {
  const d = toDate(due)
  if (!d) return false
  const now = opts.now ?? new Date()
  return opts.allDay ? dayDiff(d, now) < 0 : d.getTime() < now.getTime()
}

export type DueBucket = 'overdue' | 'today' | 'week' | 'later' | 'none'

/** dueBucket sorts a date into the `due` grouping: overdue, today, the next seven days, later, or no date. */
export function dueBucket(v: string | null | undefined, opts: { now?: Date; allDay?: boolean; note?: boolean } = {}): DueBucket {
  const d = toDate(v)
  if (!d) return 'none'
  const now = opts.now ?? new Date()
  const diff = dayDiff(d, now)
  // A note is never overdue: a past one groups as "Later" with the rest that need nothing.
  if (diff < 0) return opts.note ? 'later' : 'overdue'
  if (diff === 0) return !opts.note && isOverdue(v, opts) ? 'overdue' : 'today'
  if (diff < 7) return 'week'
  return 'later'
}

/** toLocalInput renders a timestamp for <input type="datetime-local"> or, all-day, <input type="date">. */
export function toLocalInput(v: string | null | undefined, allDay = false): string {
  const d = toDate(v)
  if (!d) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
  return allDay ? date : `${date}T${p(d.getHours())}:${p(d.getMinutes())}`
}

/** fromLocalInput parses the value of a date or datetime-local input as local time and returns RFC 3339 UTC, or null. */
export function fromLocalInput(v: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(v.trim())
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), m[4] ? Number(m[4]) : 0, m[5] ? Number(m[5]) : 0)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}
