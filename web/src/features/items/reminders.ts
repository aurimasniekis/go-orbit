import type { ChipTone } from '@/components/ui/chip'
import { api } from '@/lib/api/client'
import type { CreateItemInput, Item } from '@/lib/api/types'
import { etagFor } from './api'
import { formatDay, formatTime, toDate } from './dates'

/**
 * Reminders on items (docs/contracts/notifications.md "Reminder"): the typed
 * calls, the plain-words description of a reminder, the add presets and the
 * snooze choices. Pure helpers take `now` so they are testable; the
 * optimistic cache logic is in reminder-actions.ts.
 */

export type Reminder = Item['reminders'][number]
export type ReminderInput = NonNullable<CreateItemInput['reminders']>[number]
export type ReminderState = Reminder['state']
export type ReminderAnchor = 'due_at' | 'start_at'

export interface ReminderPatchInput {
  at?: string
  offset?: string
  anchor?: ReminderAnchor
  channels?: string[]
}

/** Snooze body: an absolute time or a duration such as "1h". */
export interface SnoozeBody {
  until?: string
  duration?: string
}

export interface NotificationPrefs {
  telegram: boolean
  web_push: boolean
  /** New reminders include the pulse channel by default. */
  pulse?: boolean
  revision: number
}

// ---- API ------------------------------------------------------------------

export function listReminders(itemId: string, signal?: AbortSignal): Promise<Reminder[]> {
  return api<{ items: Reminder[] }>(`/items/${encodeURIComponent(itemId)}/reminders`, { signal }).then((r) => r.items)
}

export function createReminder(itemId: string, input: ReminderInput): Promise<Reminder> {
  return api<Reminder>(`/items/${encodeURIComponent(itemId)}/reminders`, { method: 'POST', body: input })
}

/** updateReminder needs If-Match (the contract requires it). */
export function updateReminder(r: Reminder, patch: ReminderPatchInput): Promise<Reminder> {
  return api<Reminder>(`/reminders/${encodeURIComponent(r.id)}`, { method: 'PATCH', body: patch, ifMatch: etagFor(r.revision) })
}

export function deleteReminder(r: Reminder): Promise<void> {
  return api<void>(`/reminders/${encodeURIComponent(r.id)}`, { method: 'DELETE', ifMatch: etagFor(r.revision) })
}

export function snoozeReminder(r: Reminder, body: SnoozeBody): Promise<Reminder> {
  return api<Reminder>(`/reminders/${encodeURIComponent(r.id)}/snooze`, { method: 'POST', body, ifMatch: etagFor(r.revision) })
}

/** snoozeItem snoozes the most recently fired reminder, or adds a one-off reminder when none fired. */
export function snoozeItemReminder(itemId: string, body: SnoozeBody): Promise<Reminder> {
  return api<Reminder>(`/items/${encodeURIComponent(itemId)}/snooze`, { method: 'POST', body })
}

export function getNotificationPrefs(signal?: AbortSignal): Promise<NotificationPrefs> {
  return api<NotificationPrefs>('/notifications/preferences', { signal })
}

// ---- Channels -------------------------------------------------------------

export const CHANNEL_IDS = ['telegram', 'web_push', 'pulse'] as const
export type ChannelId = (typeof CHANNEL_IDS)[number]

export const CHANNEL_NAMES: Record<ChannelId, string> = { telegram: 'Telegram', web_push: 'Push', pulse: 'Pulse' }

/** channelNames lists a reminder's channels; the contract says empty means all three. */
export function channelNames(channels: readonly string[]): { id: ChannelId; name: string }[] {
  const ids = channels.length === 0 ? [...CHANNEL_IDS] : CHANNEL_IDS.filter((c) => channels.includes(c))
  return ids.map((id) => ({ id, name: CHANNEL_NAMES[id] }))
}

/**
 * defaultChannels follows the user's notification preferences: Telegram and
 * push when those channels are on, and Pulse when "Pulse" is on (it only
 * marks the reminder.fired event for automations; older servers without the
 * preference keep it on).
 */
export function defaultChannels(prefs: Pick<NotificationPrefs, 'telegram' | 'web_push' | 'pulse'> | undefined): ChannelId[] {
  if (!prefs) return [...CHANNEL_IDS]
  return CHANNEL_IDS.filter((c) => (c === 'pulse' ? prefs.pulse !== false : c === 'telegram' ? prefs.telegram : prefs.web_push))
}

// ---- Offsets and wording --------------------------------------------------

const OFFSET_RE = /^([+-]?)((?:\d+[wdhm])+)$/
const PART_RE = /(\d+)([wdhm])/g
const UNIT_MIN: Record<string, number> = { w: 10080, d: 1440, h: 60, m: 1 }

/** parseOffset reads "-15m", "-1h30m", "1w" into signed minutes; null when it is not an offset. */
export function parseOffset(s: string): number | null {
  const m = OFFSET_RE.exec(s.trim().toLowerCase().replace(/\s+/g, ''))
  if (!m) return null
  let total = 0
  for (const p of m[2]!.matchAll(PART_RE)) total += Number(p[1]) * UNIT_MIN[p[2]!]!
  return m[1] === '-' ? -total : total
}

/** minutesPhrase words a span: "15 min", "1 hour", "1 day", "1 hour 30 min". */
export function minutesPhrase(minutes: number): string {
  let left = Math.abs(Math.round(minutes))
  const parts: string[] = []
  const days = Math.floor(left / 1440)
  left -= days * 1440
  const hours = Math.floor(left / 60)
  left -= hours * 60
  if (days) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`)
  if (hours) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`)
  if (left || parts.length === 0) parts.push(`${left} min`)
  return parts.join(' ')
}

/** describeOffset: "15 min before due", "At due time", "1 hour after start". */
export function describeOffset(offset: string, anchor: string): string {
  const word = anchor === 'start_at' ? 'start' : 'due'
  const min = parseOffset(offset)
  if (min === null) return offset
  if (min === 0) return `At ${word} time`
  return `${minutesPhrase(min)} ${min < 0 ? 'before' : 'after'} ${word}`
}

/** formatReminderWhen always shows the time: "Today 17:45", "Sat 9:00", "12 Dec 9:00". */
export function formatReminderWhen(v: string | Date | null | undefined, now: Date = new Date()): string {
  const d = toDate(v)
  return d ? `${formatDay(d, now)} ${formatTime(d)}` : ''
}

export interface ReminderDescription {
  /** The offset in words, "" for an absolute reminder. */
  label: string
  /** When it fires (or fired), "" when unscheduled. */
  when: string
  state: ReminderState
  /** The state chip's text: "Scheduled", "Snoozed until Today 18:00", "Fired Today 09:00". */
  stateText: string
  tone: ChipTone
  /** "15 min before due · Today 17:45", or "Sat 9:00" for an absolute reminder. */
  summary: string
  /** A fired or pending reminder can be snoozed; a cancelled one cannot. */
  canSnooze: boolean
}

/** describeReminder puts a reminder in plain words (DESIGN.md "Wording"). */
export function describeReminder(r: Reminder, now: Date = new Date()): ReminderDescription {
  const label = r.offset ? describeOffset(r.offset, r.anchor || 'due_at') : ''
  const base = r.state === 'scheduled' ? (r.next_fire_at ?? r.fire_at ?? r.at) : (r.fire_at ?? r.at)
  const when = formatReminderWhen(base, now)
  let stateText: string
  let tone: ChipTone
  switch (r.state) {
    case 'snoozed':
      stateText = `Snoozed until ${formatReminderWhen(r.snoozed_until ?? r.next_fire_at, now)}`
      tone = 'primary'
      break
    case 'fired':
      stateText = r.fired_at ? `Fired ${formatReminderWhen(r.fired_at, now)}` : 'Fired'
      tone = 'location'
      break
    case 'cancelled':
      stateText = 'Cancelled'
      tone = 'neutral'
      break
    case 'unscheduled':
      stateText = 'Needs a time'
      tone = 'urgent'
      break
    default:
      stateText = 'Scheduled'
      tone = 'time'
  }
  const summary = label && when ? `${label} · ${when}` : label || when || 'No time set'
  return { label, when, state: r.state, stateText, tone, summary, canSnooze: r.state !== 'cancelled' }
}

// ---- Presets --------------------------------------------------------------

export interface ReminderPreset {
  id: 'at-time' | '5m' | '15m' | '1h' | '1d-9'
  label: string
  /** Offset in minutes (negative is before); the day-before preset is an absolute time instead. */
  minutes?: number
}

export const REMINDER_PRESETS: ReminderPreset[] = [
  { id: 'at-time', label: 'At time', minutes: 0 },
  { id: '5m', label: '5 min before', minutes: -5 },
  { id: '15m', label: '15 min before', minutes: -15 },
  { id: '1h', label: '1 hour before', minutes: -60 },
  { id: '1d-9', label: '1 day before, 9:00' },
]

/** anchorOf picks the item time offset reminders hang on: the due time, else the start time; null when neither is set. */
export function anchorOf(item: Pick<Item, 'due_at' | 'start_at'>, prefer?: ReminderAnchor): ReminderAnchor | null {
  if (prefer && item[prefer]) return prefer
  if (item.due_at) return 'due_at'
  if (item.start_at) return 'start_at'
  return null
}

/** formatOffset renders minutes as the API's offset: -15m, -1h, 0m (hours and days are folded in). */
export function formatOffset(minutes: number): string {
  const sign = minutes < 0 ? '-' : ''
  let left = Math.abs(minutes)
  if (left === 0) return '0m'
  let out = sign
  for (const [u, n] of [['d', 1440], ['h', 60], ['m', 1]] as const) {
    const q = Math.floor(left / n)
    if (q > 0) out += `${q}${u}`
    left -= q * n
  }
  return out
}

/**
 * presetInput turns a preset into the create-reminder body. Offsets stay
 * relative (they follow the item when its date moves); "1 day before, 9:00"
 * cannot be written as an offset, so it becomes an absolute time. Null when
 * the item has no time to hang the preset on.
 */
export function presetInput(preset: ReminderPreset, item: Pick<Item, 'due_at' | 'start_at'>, anchor: ReminderAnchor | null, channels: readonly string[]): ReminderInput | null {
  if (!anchor || !item[anchor]) return null
  if (preset.minutes !== undefined) return { offset: formatOffset(preset.minutes), anchor, channels: [...channels] }
  const t = toDate(item[anchor])!
  return { at: new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1, 9, 0).toISOString(), channels: [...channels] }
}

/** fireAtFor is when a new reminder would fire, for hints and the optimistic copy. */
export function fireAtFor(input: ReminderInput, item: Pick<Item, 'due_at' | 'start_at'>): string | null {
  if (input.at) return input.at
  const anchor = input.anchor === 'start_at' ? 'start_at' : 'due_at'
  const base = toDate(item[anchor])
  const min = parseOffset(input.offset ?? '')
  if (!base || min === null) return null
  return new Date(base.getTime() + min * 60_000).toISOString()
}

let tempSeq = 0
/** isTempReminder: an optimistic copy whose request has not answered yet. */
export function isTempReminder(r: Pick<Reminder, 'id'>): boolean {
  return r.id.startsWith('rem_pending_')
}

/** optimisticReminder builds the copy shown while create-reminder is in flight. */
export function optimisticReminder(item: Pick<Item, 'id' | 'due_at' | 'start_at'>, input: ReminderInput, now: Date = new Date()): Reminder {
  const fire = fireAtFor(input, item)
  const iso = now.toISOString()
  return {
    id: `rem_pending_${++tempSeq}`,
    item_id: item.id,
    at: input.at ?? null,
    offset: input.at ? '' : (input.offset ?? ''),
    anchor: input.at ? '' : (input.anchor ?? 'due_at'),
    channels: input.channels ?? [],
    fire_at: fire,
    snoozed_until: null,
    fired_at: null,
    next_fire_at: fire,
    state: fire ? 'scheduled' : 'unscheduled',
    created_at: iso,
    updated_at: iso,
    revision: 0,
  }
}

/** snoozedCopy is the reminder as the server leaves it after a snooze to `until`. */
export function snoozedCopy(r: Reminder, until: Date, now: Date = new Date()): Reminder {
  const iso = until.toISOString()
  return { ...r, state: 'snoozed', snoozed_until: iso, next_fire_at: iso, fired_at: null, updated_at: now.toISOString() }
}

/** nextReminder is the soonest reminder still to fire (the bell chip on rows and cards); none for finished items. */
export function nextReminder(item: Pick<Item, 'status' | 'reminders'>): { at: Date; reminder: Reminder } | null {
  if (item.status === 'done' || item.status === 'archived') return null
  let best: { at: Date; reminder: Reminder } | null = null
  for (const r of item.reminders ?? []) {
    if (r.state !== 'scheduled' && r.state !== 'snoozed') continue
    const at = toDate(r.next_fire_at)
    if (at && (!best || at < best.at)) best = { at, reminder: r }
  }
  return best
}

/**
 * snoozeTarget is the reminder the item menu's "Snooze…" acts on: the most
 * recently fired one, else the next one still to fire. Null when the item has
 * none (Snooze… then moves the due date instead).
 */
export function snoozeTarget(item: Pick<Item, 'reminders'>): Reminder | null {
  const list = (item.reminders ?? []).filter((r) => !isTempReminder(r))
  const fired = list.filter((r) => r.state === 'fired').sort((a, b) => (b.fired_at ?? '').localeCompare(a.fired_at ?? ''))[0]
  if (fired) return fired
  const pending = list.filter((r) => r.state === 'scheduled' || r.state === 'snoozed').sort((a, b) => (a.next_fire_at ?? '').localeCompare(b.next_fire_at ?? ''))[0]
  return pending ?? null
}

// ---- Snooze choices -------------------------------------------------------

export interface SnoozeChoice {
  id: '1h' | 'evening' | 'tomorrow'
  label: string
  at: Date
  /** Sent as a duration when set (immune to clock differences), else as an absolute time. */
  duration?: string
}

/** reminderSnoozeChoices: 1 hour, this evening (18:00, while it is still ahead), tomorrow 9:00. */
export function reminderSnoozeChoices(now: Date = new Date()): SnoozeChoice[] {
  const out: SnoozeChoice[] = [{ id: '1h', label: '1 hour', at: new Date(now.getTime() + 3600_000), duration: '1h' }]
  const evening = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 0)
  if (evening.getTime() - now.getTime() >= 30 * 60_000) out.push({ id: 'evening', label: 'This evening', at: evening })
  out.push({ id: 'tomorrow', label: 'Tomorrow 9:00', at: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0) })
  return out
}

export function snoozeBody(c: Pick<SnoozeChoice, 'at' | 'duration'>): SnoozeBody {
  return c.duration ? { duration: c.duration } : { until: c.at.toISOString() }
}
