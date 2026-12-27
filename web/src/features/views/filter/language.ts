import type { LabelKey } from '@/lib/api/types'
import { ENUM_VALUES } from './builder'
import { tokenize } from './expr'

/**
 * What the expression editor knows about the filter language
 * (docs/contracts/core-api.md "Filter language"): identifiers, functions and
 * keywords for colouring and autocomplete, and where the cursor is for value
 * suggestions.
 */

export const FIELDS: { name: string; detail: string }[] = [
  { name: 'kind', detail: 'task, note' },
  { name: 'status', detail: 'open, in_progress, done, archived' },
  { name: 'title', detail: 'text' },
  { name: 'body', detail: 'notes text' },
  { name: 'tags', detail: '"x" in tags' },
  { name: 'mentions', detail: '"x" in mentions' },
  { name: 'source', detail: 'user, mcp, pulse, telegram, api' },
  { name: 'visibility', detail: 'private, household' },
  { name: 'owner', detail: 'owner == me()' },
  { name: 'due_at', detail: 'time' },
  { name: 'start_at', detail: 'time' },
  { name: 'end_at', detail: 'time' },
  { name: 'created_at', detail: 'time' },
  { name: 'updated_at', detail: 'time' },
  { name: 'completed_at', detail: 'time' },
  { name: 'triaged_at', detail: 'time; nil while in the Inbox' },
  { name: 'has_attachments', detail: 'yes or no' },
  { name: 'has_place', detail: 'yes or no' },
  { name: 'has_reminders', detail: 'yes or no' },
  { name: 'all_day', detail: 'yes or no' },
]

export const FUNCTIONS: { name: string; detail: string; args: boolean }[] = [
  { name: 'now', detail: 'this moment', args: false },
  { name: 'today', detail: 'start of today', args: false },
  { name: 'me', detail: 'your user id', args: false },
  { name: 'minutes', detail: 'duration', args: true },
  { name: 'hours', detail: 'duration', args: true },
  { name: 'days', detail: 'duration', args: true },
  { name: 'weeks', detail: 'duration', args: true },
]

export const KEYWORDS = ['and', 'or', 'not', 'in', 'contains', 'startsWith', 'endsWith', 'nil', 'true', 'false'] as const

const FIELD_SET = new Set(FIELDS.map((f) => f.name))
const FUNCTION_SET = new Set(FUNCTIONS.map((f) => f.name))
const KEYWORD_SET = new Set<string>(KEYWORDS)

export type TokenClass = 'field' | 'label' | 'fn' | 'keyword' | 'string' | 'number' | 'operator' | 'punct' | 'unknown' | 'error'

export interface Span {
  from: number
  to: number
  cls: TokenClass
}

/** classify colours an expression: fields, labels.<key>, functions, keywords, strings, numbers, operators. */
export function classify(src: string): Span[] {
  const toks = tokenize(src)
  const out: Span[] = []
  const nextSolid = (i: number) => {
    for (let j = i + 1; j < toks.length; j++) if (toks[j]!.type !== 'ws') return toks[j]
    return undefined
  }
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!
    switch (t.type) {
      case 'ws':
        continue
      case 'str':
        out.push({ from: t.start, to: t.end, cls: 'string' })
        continue
      case 'num':
        out.push({ from: t.start, to: t.end, cls: 'number' })
        continue
      case 'op':
        out.push({ from: t.start, to: t.end, cls: 'operator' })
        continue
      case 'error':
        out.push({ from: t.start, to: t.end, cls: 'error' })
        continue
      case 'punct': {
        // labels.<key> is one coloured run.
        const prev = out[out.length - 1]
        const next = toks[i + 1]
        if (t.text === '.' && prev?.cls === 'label' && prev.to === t.start && next?.type === 'ident') {
          prev.to = next.end
          i++
          continue
        }
        out.push({ from: t.start, to: t.end, cls: 'punct' })
        continue
      }
      case 'ident': {
        let cls: TokenClass = 'unknown'
        if (t.text === 'labels') cls = 'label'
        else if (nextSolid(i)?.text === '(' && FUNCTION_SET.has(t.text)) cls = 'fn'
        else if (KEYWORD_SET.has(t.text)) cls = 'keyword'
        else if (FIELD_SET.has(t.text)) cls = 'field'
        out.push({ from: t.start, to: t.end, cls })
      }
    }
  }
  return out
}

export type CompletionContextKind = { kind: 'word'; from: number; text: string } | { kind: 'value'; from: number; field: string; text: string } | null

/**
 * completionAt says what to suggest at the cursor: a word (field, function,
 * keyword, labels.<key>) or, inside a string compared with an enum field or
 * label, its values.
 */
export function completionAt(src: string, pos: number): CompletionContextKind {
  const before = src.slice(0, pos)
  const value = /(labels\.[a-z][a-z0-9_]*|status|source|visibility)\s*(?:==|!=|in\s*\[(?:\s*"[^"]*"\s*,)*)\s*"([^"]*)$/.exec(before)
  if (value) return { kind: 'value', from: pos - value[2]!.length, field: value[1]!, text: value[2]! }
  // Inside any other string: nothing to suggest.
  const quotes = (before.match(/"/g) ?? []).length
  if (quotes % 2 === 1) return null
  const word = /[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]*)?$/.exec(before)
  if (word) return { kind: 'word', from: pos - word[0].length, text: word[0] }
  return null
}

export interface Suggestion {
  label: string
  apply: string
  detail: string
  type: 'field' | 'label' | 'fn' | 'keyword' | 'value'
  tone?: string
}

/** suggestions lists completions for a context, best first. */
export function suggestions(ctx: CompletionContextKind, labelKeys: LabelKey[]): Suggestion[] {
  if (!ctx) return []
  if (ctx.kind === 'value') {
    let values: { value: string; name: string; tone?: string }[]
    if (ctx.field.startsWith('labels.')) {
      const def = labelKeys.find((k) => k.key === ctx.field.slice(7))
      values = (def?.values ?? []).map((v) => ({ value: v.value, name: v.name || v.value, tone: v.color || undefined }))
      for (const f of def?.known_values ?? []) if (!values.some((v) => v.value === f.value)) values.push({ value: f.value, name: f.value })
    } else values = ENUM_VALUES[ctx.field as keyof typeof ENUM_VALUES] ?? []
    const q = ctx.text.toLowerCase()
    return values
      .filter((v) => !q || v.value.toLowerCase().startsWith(q) || v.name.toLowerCase().startsWith(q))
      .map((v) => ({ label: v.value, apply: v.value, detail: v.name === v.value ? '' : v.name, type: 'value', tone: v.tone }))
  }
  const q = ctx.text.toLowerCase()
  if (q.startsWith('labels.')) {
    const k = q.slice(7)
    return labelKeys.filter((d) => d.key.startsWith(k)).map((d) => ({ label: `labels.${d.key}`, apply: `labels.${d.key}`, detail: `${d.name || d.key} · ${d.type}`, type: 'label' }))
  }
  const out: Suggestion[] = []
  for (const f of FIELDS) if (f.name.startsWith(q)) out.push({ label: f.name, apply: f.name, detail: f.detail, type: 'field' })
  if ('labels'.startsWith(q)) for (const d of labelKeys) out.push({ label: `labels.${d.key}`, apply: `labels.${d.key}`, detail: `${d.name || d.key} · ${d.type}`, type: 'label' })
  for (const f of FUNCTIONS) if (f.name.startsWith(q)) out.push({ label: `${f.name}()`, apply: f.args ? `${f.name}(` : `${f.name}()`, detail: f.detail, type: 'fn' })
  for (const k of KEYWORDS) if (k.toLowerCase().startsWith(q) && q.length > 0) out.push({ label: k, apply: k, detail: 'keyword', type: 'keyword' })
  return out
}

/** errorRange underlines the token at the error position (the last character when it is past the end). */
export function errorRange(doc: string, position: number | undefined): { from: number; to: number } | null {
  if (position === undefined || position < 0 || doc.length === 0) return null
  const p = Math.min(position, doc.length - 1)
  let to = p + 1
  while (to < doc.length && /[A-Za-z0-9_.]/.test(doc[to]!) && /[A-Za-z0-9_.]/.test(doc[p]!)) to++
  return { from: p, to }
}
