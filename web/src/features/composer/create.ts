import type { CreateItemInput } from './api'
import { activeDate, findDatePhrases, itemTimes, type DatePhrase, type DateRole } from './dates'
import { findRepeatPhrases, maskPhrases, planRepeat, type RepeatPhrase, type RepeatPlan } from './repeat'
import type { RepeatBasis } from '@/features/items/repeat'
import { codeRangesOf, parse, type ParseResult, type Range } from './parse/tokenize'

/**
 * Reading the composer text. Title, notes, labels, tags and mentions come
 * from the shared grammar exactly as POST /items/capture reads them; the
 * browser adds the due or start time from a date phrase.
 */

export interface Analysis {
  parsed: ParseResult
  /** Every date phrase on the title line, in order. */
  dates: DatePhrase[]
  /** The phrase that sets the item's time (first not dismissed). */
  date?: DatePhrase
  /** Ranges of tokens and code, where date phrases are not read. */
  excluded: Range[]
  /** The phrase that makes the item repeat (first not dismissed). */
  repeat?: RepeatPhrase
}

/** `repeats: false` reads no "every …": a note cannot repeat, and quick capture has no chip to dismiss it. */
export function analyse(text: string, now: Date, dismissed: readonly string[] = [], repeats = true): Analysis {
  const parsed = parse(text)
  const excluded = [...parsed.tokens.map((t) => ({ from: t.start, to: t.end })), ...codeRangesOf(text)]
  const phrases = repeats ? findRepeatPhrases(text, excluded) : []
  // A dismissed phrase is still masked: "every mon" turned down is not one Monday either.
  const dates = findDatePhrases(maskPhrases(text, phrases), now, excluded)
  return { parsed, dates, date: activeDate(dates, dismissed), excluded, repeat: phrases.find((p) => !dismissed.includes(p.key)) }
}

/** repeatPlan is the rule and first dates of the analysed text, with the choices made on the chips. */
export function repeatPlan(a: Analysis, now: Date, dateRoles: Record<string, DateRole> = {}, repeatBases: Record<string, RepeatBasis> = {}): RepeatPlan | undefined {
  if (!a.repeat) return undefined
  return planRepeat(a.repeat, a.date, a.date && dateRoles[a.date.key], repeatBases[a.repeat.key], now)
}

export const EMPTY_TITLE = 'Add a few words on the first line; they become the title.'

export type BuildResult = { ok: true; input: CreateItemInput } | { ok: false; error: string }

export interface BuildOptions {
  now: Date
  dismissedDates?: readonly string[]
  dateRoles?: Record<string, DateRole>
  attachmentIds?: string[]
  kind?: 'task' | 'note'
  repeatBases?: Record<string, RepeatBasis>
  /** false: "every …" is ordinary text (quick capture). */
  repeats?: boolean
}

/** buildCreateInput turns composer text into a create-item body, or explains why it cannot. */
export function buildCreateInput(text: string, o: BuildOptions): BuildResult {
  const a = analyse(text, o.now, o.dismissedDates, o.kind !== 'note' && o.repeats !== false)
  const p = a.parsed
  if (!p.title.trim()) return { ok: false, error: EMPTY_TITLE }
  const input: CreateItemInput = { title: p.title }
  // task is the server's default.
  if (o.kind === 'note') input.kind = o.kind
  if (p.body_md) input.body_md = p.body_md
  if (Object.keys(p.labels).length) input.labels = p.labels
  if (p.tags.length) input.tags = p.tags
  if (p.mentions.length) input.mentions = p.mentions
  const repeat = repeatPlan(a, o.now, o.dateRoles, o.repeatBases)
  if (repeat) {
    input.repeat = repeat.rule
    Object.assign(input, repeat.times)
  } else {
    Object.assign(input, itemTimes(a.date, a.date ? (o.dateRoles?.[a.date.key] ?? a.date.role) : undefined))
  }
  if (o.attachmentIds?.length) input.attachment_ids = o.attachmentIds
  return { ok: true, input }
}
