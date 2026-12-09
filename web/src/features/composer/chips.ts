import type { ChipTone } from '@/components/ui/chip'
import type { LabelKey } from './api'
import { isCloser, isOpener, isSpace, type Range, type TextToken } from './parse/tokenize'

/**
 * Chips mirror the tokens found in the text, one per label key, tag, mention
 * and URL. Removing a chip removes every token behind it from the text, so
 * the text stays the single source of truth.
 */

export type TokenChip =
  | { kind: 'label'; id: string; key: string; value: string; ranges: Range[] }
  | { kind: 'tag'; id: string; value: string; ranges: Range[] }
  | { kind: 'mention'; id: string; value: string; ranges: Range[] }
  | { kind: 'url'; id: string; value: string; host: string; ranges: Range[] }

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url.replace(/^https?:\/\//i, '').split(/[/?#]/)[0] ?? url
  }
}

/** tokenChips groups tokens into chips in order of first appearance; a repeated label key shows its last value. */
export function tokenChips(tokens: TextToken[]): TokenChip[] {
  const byId = new Map<string, TokenChip>()
  for (const t of tokens) {
    const id = t.kind === 'label' ? `label:${t.key}` : `${t.kind}:${t.value}`
    const range = { from: t.start, to: t.end }
    const cur = byId.get(id)
    if (cur) {
      cur.ranges.push(range)
      if (cur.kind === 'label') cur.value = t.value
      continue
    }
    if (t.kind === 'label') byId.set(id, { kind: 'label', id, key: t.key!, value: t.value, ranges: [range] })
    else if (t.kind === 'url') byId.set(id, { kind: 'url', id, value: t.value, host: hostOf(t.value), ranges: [range] })
    else if (t.kind === 'tag') byId.set(id, { kind: 'tag', id, value: t.value, ranges: [range] })
    else byId.set(id, { kind: 'mention', id, value: t.value, ranges: [range] })
  }
  return [...byId.values()]
}

const TONES = new Set<string>(['neutral', 'primary', 'time', 'location', 'urgent', 'mcp'])

export interface LabelDisplay {
  /** What the chip shows: the value's display name (`High`), or the value as written. */
  text: string
  /** The key's display name (`Urgency`), shown before free-text values. */
  keyName: string
  tone: ChipTone
  /** True when the value is one of the key's defined values. */
  known: boolean
}

function titleCase(key: string) {
  const s = key.replace(/_/g, ' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** labelDisplay shows `urgency=high` as `High` in the value's colour when the key defines it. */
export function labelDisplay(key: string, value: string, keys: LabelKey[] | undefined): LabelDisplay {
  const k = keys?.find((x) => x.key === key)
  const keyName = k?.name || titleCase(key)
  const v = k?.values?.find((x) => x.value === value) ?? k?.values?.find((x) => x.value.toLowerCase() === value.toLowerCase())
  if (!v) return { text: value, keyName, tone: 'neutral', known: false }
  const tone = (v.color && TONES.has(v.color) ? v.color : 'neutral') as ChipTone
  return { text: v.name || v.value, keyName, tone, known: true }
}

export interface TextChange {
  from: number
  to: number
  insert: string
}

const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '<': '>', '"': '"', "'": "'" }
const cpAt = (s: string, i: number) => s.charCodeAt(i)
const isLineSpace = (s: string, i: number) => i >= 0 && i < s.length && s[i] !== '\n' && isSpace(cpAt(s, i))

/**
 * removalChanges turns token ranges into deletions that leave tidy text:
 * brackets wrapped around the token go with it ("(#urgent)"), and one of the
 * spaces around it, so "Fix #home now" becomes "Fix now".
 */
export function removalChanges(text: string, ranges: Range[]): TextChange[] {
  const out: TextChange[] = []
  for (const r of [...ranges].sort((a, b) => a.from - b.from)) {
    let from = r.from
    let to = r.to
    const open = text[from - 1]
    if (open && isOpener(cpAt(text, from - 1)) && text[to] === PAIRS[open] && isCloser(cpAt(text, to))) {
      from--
      to++
    }
    const lineStart = from === 0 || text[from - 1] === '\n'
    if (isLineSpace(text, from - 1) && (to === text.length || isSpace(cpAt(text, to)) || isCloser(cpAt(text, to)))) {
      while (isLineSpace(text, from - 1)) from--
    } else if (lineStart) {
      while (isLineSpace(text, to)) to++
    }
    const prev = out[out.length - 1]
    if (prev && from <= prev.to) prev.to = Math.max(prev.to, to)
    else out.push({ from, to, insert: '' })
  }
  return out
}

/** applyChanges applies non-overlapping changes sorted by position. */
export function applyChanges(text: string, changes: TextChange[]): string {
  let out = ''
  let at = 0
  for (const c of changes) {
    out += text.slice(at, c.from) + c.insert
    at = c.to
  }
  return out + text.slice(at)
}
