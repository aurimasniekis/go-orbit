import { newRule, WEEKDAYS, type RepeatBasis, type RepeatRule, type RepeatUnit, type Weekday } from '@/features/items/repeat'
import { dateKey, findDatePhrases, itemTimes, type DatePhrase, type DateRole, type ItemTimes } from './dates'
import type { Range } from './parse/tokenize'

/**
 * "every …" on the title line makes the item repeat: "every 7 days", "every
 * 2 weeks", "every month", "every mon and thu", with "after done" to count
 * from the moment it is finished. Read before the date reader, so "every mon"
 * is not taken for one Monday. Like a date, the words stay in the title and the
 * chip can be dismissed.
 */

export interface RepeatPhrase {
  /** UTF-16 offsets of the phrase in the text, end exclusive. */
  start: number
  end: number
  text: string
  /** Normalised phrase; dismissals and the chosen basis are remembered by it. */
  key: string
  every: number
  unit: RepeatUnit
  weekdays: Weekday[]
  /** "after done": count from the moment it is finished. */
  afterDone: boolean
}

const DAY_WORD = '(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)'
const SEPARATOR = '(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*)'
/** A time or day between "every 7 days" and "after done"; the date reader still reads it. */
const WHEN = `(?:(?:(?:until|till|on|next|at)\\s+)*(?:\\d{1,2}[:.]\\d{2}(?:\\s?[ap]m)?|\\d{1,2}\\s?[ap]m|today|tomorrow|${DAY_WORD}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\\s+\\d{4})?))`
const END = "(?![\\p{L}\\p{N}_'’-])"
/** Only at the start or after a space, bracket or comma, so a quoted "every day" stays a name; whole words only. */
const PHRASE = new RegExp(
  `(?<=^|[\\s(,])every\\s+(?:(?:(\\d{1,3})\\s+)?(hour|day|week|month|year)(s)?|(${DAY_WORD}(?:${SEPARATOR}${DAY_WORD})*))(\\s+after\\s+done)?${END}(?=((?:\\s+${WHEN})+\\s+after\\s+done${END})?)`,
  'giu',
)

const overlaps = (a: Range, b: Range) => a.from < b.to && b.from < a.to

/** findRepeatPhrases returns the repeat phrases on the first line, skipping any that overlap `exclude`. */
export function findRepeatPhrases(text: string, exclude: Range[] = []): RepeatPhrase[] {
  const nl = text.indexOf('\n')
  const line = nl === -1 ? text : text.slice(0, nl)
  const out: RepeatPhrase[] = []
  for (const m of line.matchAll(PHRASE)) {
    const [whole, number, word, plural, days, adjacent, later] = m
    const after = adjacent || later
    const start = m.index
    const end = start + whole.length
    if (exclude.some((x) => overlaps(x, { from: start, to: end }))) continue
    const phrase = { start, end, text: whole, key: dateKey(whole), afterDone: !!after }
    if (days) {
      // Weekdays belong to the schedule, so "after done" is ignored for them.
      const named = new Set(days.toLowerCase().match(/mon|tue|wed|thu|fri|sat|sun/g))
      out.push({ ...phrase, afterDone: false, every: 1, unit: 'week', weekdays: WEEKDAYS.filter((d) => named.has(d)) })
      continue
    }
    const every = number ? Number(number) : 1
    const unit = word!.toLowerCase() as RepeatUnit
    // "every days" is not a rule, and only "after done" can count hours.
    if (every < 1 || every > 366 || (plural && !number) || (unit === 'hour' && !after)) continue
    out.push({ ...phrase, every, unit, weekdays: [] })
  }
  return out
}

/** "until <date>": the date a repeating item ends on. */
export interface UntilPhrase {
  start: number
  end: number
  at: Date
}

/** A time of day at the end of an "until" phrase: "until friday at 9:00". */
const TIME_TAIL = /\s+(?:(?:at|@)\s+\d{1,2}|(?:(?:at|@)\s+)?(?:\d{1,2}[:.]\d{2}(?:\s?[ap]m)?|\d{1,2}\s?[ap]m|noon|midnight))$/i

/**
 * A first time and what joins it to a second one: "9:00 - 10:00", "9:00 to 10:00". A bare hour counts after a day
 * word, "at", or a date that ends in a number or a month ("31 dec 9", "31/12 9", "31 dec 2026 9"); in "dec 9" it is the day.
 */
const RANGE_JOIN =
  /(?:\d[:.]\d{2}(?:\s?[ap]m)?|\d\s?[ap]m|noon|midnight|(?:(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|satur|sun)(?:day)?|today|tomorrow|at|@|\d(?:st|nd|rd|th)?[.,]?|\d(?:st|nd|rd|th)?\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[.,]?))\s+\d{1,2})\s*(?:[-–—]|\s(?:to|till|until))\s*$/i

/**
 * findUntil reads the first "until" or "till" that a named day follows, on the
 * first line. With `leaveTime` a time after the day is not part of the phrase,
 * so the date reader gives it to the first date.
 */
export function findUntil(text: string, ref: Date, exclude: Range[] = [], leaveTime = false): UntilPhrase | undefined {
  const nl = text.indexOf('\n')
  const line = nl === -1 ? text : text.slice(0, nl)
  for (const m of line.matchAll(/(?<=^|[\s(,])(?:until|till)\s+/giu)) {
    const start = m.index
    if (exclude.some((x) => overlaps(x, { from: start, to: start + m[0].length }))) continue
    // Read from "until" on, so a time before it stays with the first date.
    // Stop at blanked words ("until 9 dec every week"): the date reader trips over the run of spaces.
    const rest = line.slice(start + m[0].length).split(/\s{2,}/)[0]
    const found = findDatePhrases(' '.repeat(start) + m[0] + rest, ref, exclude)[0]
    if (!found?.dayGiven || found.start > start + m[0].length) continue
    let { end } = found
    if (leaveTime) {
      // Cut only when a day is left without the time, and never the end of a range.
      const day = found.text.replace(TIME_TAIL, '')
      if (!RANGE_JOIN.test(day) && findDatePhrases(day, ref)[0]?.dayGiven) end = found.start + day.length
    }
    return { start, end, at: found.at }
  }
  return undefined
}

/** maskPhrases blanks the phrases, keeping every offset, so the date reader does not read inside them. */
export function maskPhrases(text: string, phrases: { start: number; end: number }[]): string {
  return phrases.reduceRight((t, p) => t.slice(0, p.start) + ' '.repeat(p.end - p.start) + t.slice(p.end), text)
}

export interface RepeatPlan {
  rule: RepeatRule
  /** The dates the item is created with: from the date phrase, or the first slot. */
  times: ItemTimes
  /** The first date, to show on the chip when no date phrase does. */
  at: Date
  allDay: boolean
  /** The bases the chip cycles through. */
  bases: RepeatBasis[]
}

const addMonths = (d: Date, n: number) => {
  const out = new Date(d)
  out.setDate(1)
  out.setMonth(out.getMonth() + n)
  const last = new Date(out.getFullYear(), out.getMonth() + 1, 0).getDate()
  out.setDate(Math.min(d.getDate(), last))
  return out
}

function addInterval(d: Date, every: number, unit: RepeatUnit): Date {
  if (unit === 'hour') return new Date(d.getTime() + every * 3_600_000)
  if (unit === 'month') return addMonths(d, every)
  if (unit === 'year') return addMonths(d, every * 12)
  const out = new Date(d)
  out.setDate(out.getDate() + every * (unit === 'week' ? 7 : 1))
  return out
}

const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** onWeekday moves a date forward to the first of the days, keeping its time of day. */
function onWeekday(d: Date, days: Weekday[]): Date {
  const out = new Date(d)
  // WEEKDAYS starts on Monday, getDay() on Sunday.
  while (!days.includes(WEEKDAYS[(out.getDay() + 6) % 7]!)) out.setDate(out.getDate() + 1)
  return out
}

/**
 * planRepeat turns a phrase and the date phrase beside it into the rule and the
 * first dates. Without a date the first slot is today (all day), except after
 * "after done", which starts one interval from now.
 */
export function planRepeat(p: RepeatPhrase, date: DatePhrase | undefined, role: DateRole | undefined, chosen: RepeatBasis | undefined, now: Date, until?: Date): RepeatPlan {
  // Hours cannot be all day.
  const allDayDate = !!date?.allDay && p.unit !== 'hour'
  const bases: RepeatBasis[] = p.unit === 'hour' ? ['completion_time'] : p.weekdays.length ? ['schedule'] : allDayDate ? ['schedule', 'completion_date'] : ['schedule', 'completion_date', 'completion_time']
  let basis: RepeatBasis = chosen ?? (p.afterDone ? 'completion_time' : 'schedule')
  if (!bases.includes(basis)) basis = basis === 'completion_time' && bases.includes('completion_date') ? 'completion_date' : bases[0]!
  const rule = newRule({ every: p.every, unit: p.unit, basis, weekdays: p.weekdays, until: until ? localDate(until) : null })

  let phrase = date
  if (!phrase) {
    const timed = basis === 'completion_time'
    let at = timed ? addInterval(now, p.every, p.unit) : new Date(now.getFullYear(), now.getMonth(), now.getDate())
    if (p.weekdays.length) at = onWeekday(at, p.weekdays)
    phrase = { start: 0, end: 0, text: '', key: '', at, allDay: !timed, role: 'due' }
  } else {
    if (p.unit === 'hour') phrase = { ...phrase, allDay: false }
    // "every mon 9:00" names a time only: the day is the pattern's.
    if (p.weekdays.length && !phrase.dayGiven) {
      const at = onWeekday(phrase.at, p.weekdays)
      const moved = at.getTime() - phrase.at.getTime()
      phrase = { ...phrase, at, endAt: phrase.endAt && new Date(phrase.endAt.getTime() + moved) }
    }
  }
  return { rule, times: itemTimes(phrase, role ?? phrase.role), at: phrase.at, allDay: phrase.allDay, bases }
}
