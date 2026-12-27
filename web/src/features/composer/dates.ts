import { GB } from 'chrono-node/en'
import type { Range } from './parse/tokenize'

/**
 * Natural-language dates, browser only (decisions.md: server callers send
 * structured times). The composer reads date phrases on the first line, such
 * as "tomorrow 9am", "fri 14:00", "in 2 hours" or "12 nov", with chrono's
 * day-first English parser, always looking forward from now, in the user's
 * local timezone. The text itself never changes: a phrase only becomes the
 * item's due (or start) time, and a dismissed phrase stays dismissed.
 */

export type DateRole = 'due' | 'start'

export interface DatePhrase {
  /** UTF-16 offsets of the phrase in the text, end exclusive. */
  start: number
  end: number
  text: string
  /** Normalised phrase; dismissals are remembered by it. */
  key: string
  at: Date
  /** End of a range ("fri 14:00-15:00"). */
  endAt?: Date
  /** No time of day was given ("tomorrow", "12 nov"). */
  allDay: boolean
  /** A day was named, not only a time of day. */
  dayGiven?: boolean
  /** "from monday" and ranges start something; everything else is due. */
  role: DateRole
}

/** Words chrono reads as dates that are far more often plain words in a title. */
const BARE_WORDS = new Set(['now', 'sun', 'sat', 'wed', 'mar', 'may', 'jan'])
const INTRO = /\b(on|by|next|this|until|till|before|from|starting|due)\s+$/i
const START_INTRO = /\b(from|starting|starts|start|begins?)\s+$/i
/** Phrases that imply a time of day although chrono marks the hour as a guess. */
const IMPLIED_TIME = /\b(tonight|morning|afternoon|evening|noon|midnight)\b/i

export const dateKey = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ')

const overlaps = (a: Range, b: Range) => a.from < b.to && b.from < a.to

/**
 * findDatePhrases returns the date phrases on the first line of text, skipping
 * any that overlap `exclude` (tokens and code), relative to `ref`.
 */
export function findDatePhrases(text: string, ref: Date, exclude: Range[] = []): DatePhrase[] {
  const nl = text.indexOf('\n')
  const line = nl === -1 ? text : text.slice(0, nl)
  if (!line.trim()) return []
  const out: DatePhrase[] = []
  for (const r of GB.parse(line, ref, { forwardDate: true })) {
    const start = r.index
    const end = r.index + r.text.length
    if (exclude.some((x) => overlaps(x, { from: start, to: end }))) continue
    // Whole words only: "2026-11-12" inside "v2026-11-12x" is not a date.
    if (/[\p{L}\p{N}]/u.test(line[start - 1] ?? '') || /[\p{L}\p{N}]/u.test(line[end] ?? '')) continue
    const before = line.slice(0, start)
    const key = dateKey(r.text)
    if (BARE_WORDS.has(key) && !INTRO.test(before)) continue
    const allDay = !r.start.isCertain('hour') && !IMPLIED_TIME.test(r.text)
    const at = r.start.date()
    if (allDay) at.setHours(0, 0, 0, 0)
    const endAt = r.end?.date()
    const dayGiven = r.start.isCertain('day') || r.start.isCertain('weekday')
    out.push({ start, end, text: r.text, key, at, endAt, allDay, dayGiven, role: endAt || START_INTRO.test(before) ? 'start' : 'due' })
  }
  return out
}

/** activeDate is the first phrase the user has not dismissed. */
export function activeDate(phrases: DatePhrase[], dismissed: readonly string[]): DatePhrase | undefined {
  return phrases.find((p) => !dismissed.includes(p.key))
}

export interface ItemTimes {
  due_at?: string
  start_at?: string
  end_at?: string
  all_day?: boolean
}

/** itemTimes turns a phrase into create-item fields (RFC 3339 UTC). */
export function itemTimes(p: DatePhrase | undefined, role: DateRole = p?.role ?? 'due'): ItemTimes {
  if (!p) return {}
  const out: ItemTimes = {}
  if (role === 'start') {
    out.start_at = p.at.toISOString()
    if (p.endAt) out.end_at = p.endAt.toISOString()
  } else {
    out.due_at = p.at.toISOString()
  }
  if (p.allDay) out.all_day = true
  return out
}

const time = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short' })
const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const dayMonthYear = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

function startOfDay(d: Date) {
  const c = new Date(d)
  c.setHours(0, 0, 0, 0)
  return c
}

/**
 * formatWhen renders a date the way DESIGN.md "Wording" asks: "Today 14:00",
 * "Tomorrow", "Sat 9:00", "12 Nov"; 24-hour clock, the year only when it is
 * not the current one.
 */
export function formatWhen(at: Date, allDay: boolean, now: Date, endAt?: Date): string {
  const days = Math.round((startOfDay(at).getTime() - startOfDay(now).getTime()) / 86_400_000)
  let day: string
  if (days === 0) day = 'Today'
  else if (days === 1) day = 'Tomorrow'
  else if (days === -1) day = 'Yesterday'
  else if (days > 1 && days < 7) day = weekday.format(at)
  else day = (at.getFullYear() === now.getFullYear() ? dayMonth : dayMonthYear).format(at)
  if (allDay) return day
  let s = `${day} ${time(at)}`
  if (endAt) s += startOfDay(endAt).getTime() === startOfDay(at).getTime() ? `–${time(endAt)}` : ` – ${formatWhen(endAt, false, now)}`
  return s
}
