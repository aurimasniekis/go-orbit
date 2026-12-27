import { ApiError, errorMessage } from '@/lib/api/client'
import type { Item } from '@/lib/api/types'
import { dayDiff, formatTime } from './dates'
import { isFinished } from './notes'

/**
 * Repeating items (core-api.md "Repeating items"). The server works out every
 * date; the web app only words the rule and shows `next_due_at`.
 */

export type RepeatRule = NonNullable<Item['repeat']>
export type RepeatUnit = RepeatRule['unit']
export type RepeatBasis = NonNullable<RepeatRule['basis']>
export type Weekday = NonNullable<RepeatRule['weekdays']>[number]

export const WEEKDAYS: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
export const WEEKDAY_NAMES: Record<Weekday, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' }

export const BASIS_NAMES: Record<RepeatBasis, string> = {
  schedule: 'The schedule',
  completion_date: 'The day I finish',
  completion_time: 'The moment I finish',
}

export const NOTE_NO_REPEAT = 'A repeating item cannot become a note. Stop repeating it first.'

/** `next_due_at` of a local copy whose rule or dates changed: only the server knows the next date. */
export const NEXT_UNKNOWN = ''

/** plainRepeatMessage words a server refusal that names API fields; undefined for any other message. */
export function plainRepeatMessage(message: string): string | undefined {
  if (message.includes('needs a due or start date')) return 'A repeating item needs a due or start date. Set one, or stop repeating it first.'
  if (message.includes('count from completion_time')) return 'An all-day item cannot count from the moment you finish. Change “Count from” first, or turn All day off.'
  return undefined
}

/** plainError is errorMessage with the repeat refusals worded for the web app. */
export function plainError(e: unknown): string {
  const fields = e instanceof ApiError ? (e.details as { fields?: { message: string }[] } | undefined)?.fields : undefined
  const raw = e instanceof ApiError ? [e.message, ...(fields ?? []).map((f) => f.message)].join(' ') : ''
  return plainRepeatMessage(raw) ?? errorMessage(e)
}

/** isLive: the one item of a series that can still be finished or skipped. */
export function isLiveRepeat(item: Pick<Item, 'repeat' | 'status' | 'trashed_at'>): boolean {
  return !!item.repeat && !isFinished(item) && !item.trashed_at
}

/** newRule fills every field, the way the server answers. */
export function newRule(r: Partial<RepeatRule> & Pick<RepeatRule, 'every' | 'unit'>): RepeatRule {
  const basis = r.unit === 'hour' ? 'completion_time' : (r.basis ?? 'schedule')
  const weekdays = r.unit === 'week' && basis === 'schedule' ? WEEKDAYS.filter((d) => r.weekdays?.includes(d)) : []
  return { every: r.every, unit: r.unit, basis, weekdays, until: r.until ?? null }
}

const EVERY_ONE: Record<RepeatUnit, string> = { hour: 'every hour', day: 'every day', week: 'every week', month: 'every month', year: 'every year' }

/** describeRule words a rule: "every 2 weeks on Mon, Fri", "every 7 days after you finish". */
export function describeRule(r: RepeatRule): string {
  let s = r.every === 1 ? EVERY_ONE[r.unit] : `every ${r.every} ${r.unit}s`
  if (r.weekdays?.length) s += ` on ${r.weekdays.map((d) => WEEKDAY_NAMES[d]).join(', ')}`
  if (r.basis === 'completion_time') s += ' after you finish'
  else if (r.basis === 'completion_date') s += ' after the day you finish'
  if (r.until) s += `, until ${r.until}`
  return s
}

const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short' })
const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })

/** formatNext names the next date in full enough to act on: "Tomorrow 9:00", "Sat 9 Jan 16:50". */
export function formatNext(iso: string, allDay: boolean, now: Date = new Date()): string {
  const d = new Date(iso)
  const diff = dayDiff(d, now)
  let day = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : `${weekday.format(d)} ${dayMonth.format(d)}`
  if (diff !== 0 && diff !== 1 && d.getFullYear() !== now.getFullYear()) day += ` ${d.getFullYear()}`
  return allDay ? day : `${day} ${formatTime(d)}`
}

/** nextText is the line under the Repeat setting of a live item. */
export function nextText(item: Pick<Item, 'repeat' | 'next_due_at' | 'all_day'>, now: Date = new Date()): string {
  const r = item.repeat
  if (!r) return ''
  if (r.basis !== 'schedule') {
    const n = `${r.every} ${r.unit}${r.every === 1 ? '' : 's'}`
    return r.basis === 'completion_time' ? `Next: ${n} after you finish` : `Next: ${n} after the day you finish`
  }
  if (item.next_due_at === NEXT_UNKNOWN) return 'The next date appears when this is saved'
  return item.next_due_at ? `Next: ${formatNext(item.next_due_at, item.all_day, now)}` : 'This is the last one'
}
