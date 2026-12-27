import type { LabelKey } from '@/lib/api/types'
import { normalise, parse, quote, sameNode, tryParse, type Node } from './expr'

/**
 * The visual filter builder: rows of field · operator · value joined by "all"
 * (&&) or "any" (||). toExpr writes the expression; fromExpr reads one back
 * when every part of it is a row the builder can show. "Representable" is
 * checked by round trip: the rows must write an expression that parses to the
 * same tree as the original, so nothing the user wrote is ever lost.
 */

export type Match = 'all' | 'any'

export type Op =
  // values
  | 'is'
  | 'is_not'
  /** labels only: the label is set, to another value (`labels.x != "v"`). */
  | 'is_other'
  | 'any_of'
  | 'none_of'
  | 'set'
  | 'not_set'
  | 'contains'
  | 'not_contains'
  | 'starts'
  | 'gt'
  | 'lt'
  // sets (tags, mentions)
  | 'has'
  | 'has_not'
  // dates
  | 'overdue'
  | 'today'
  | 'tomorrow'
  | 'next_7'
  | 'next_30'
  | 'last_7'
  | 'last_30'
  | 'before'
  | 'on_or_after'
  // booleans
  | 'yes'
  | 'no'

export interface Condition {
  id: string
  /** status, source, visibility, title, body, tags, mentions, owner, inbox, has_*, all_day, a date field, or labels.<key>. */
  field: string
  op: Op
  /** A string, a list (any_of/none_of) or a number (gt/lt on number labels). */
  value?: string | string[] | number
}

export interface FilterModel {
  match: Match
  conditions: Condition[]
}

export const DATE_FIELDS = ['due_at', 'start_at', 'end_at', 'created_at', 'updated_at', 'completed_at'] as const
export const BOOL_FIELDS = ['has_attachments', 'has_place', 'has_reminders', 'all_day'] as const
export const ENUM_FIELDS = ['kind', 'status', 'source', 'visibility'] as const

export const ENUM_VALUES: Record<(typeof ENUM_FIELDS)[number], { value: string; name: string }[]> = {
  kind: [
    { value: 'task', name: 'Task' },
    { value: 'note', name: 'Note' },
  ],
  status: [
    { value: 'open', name: 'Open' },
    { value: 'in_progress', name: 'In progress' },
    { value: 'done', name: 'Done' },
    { value: 'archived', name: 'Archived' },
  ],
  source: [
    { value: 'user', name: 'You' },
    { value: 'mcp', name: 'AI via MCP' },
    { value: 'pulse', name: 'Pulse' },
    { value: 'telegram', name: 'Telegram' },
    { value: 'api', name: 'API' },
  ],
  visibility: [
    { value: 'private', name: 'Private' },
    { value: 'household', name: 'Household' },
  ],
}

export type FieldKind = 'enum' | 'text' | 'number' | 'date' | 'bool' | 'set' | 'owner' | 'inbox' | 'label-enum' | 'label-text' | 'label-number'

/** fieldKind tells the builder which operators and value editor a field takes. */
export function fieldKind(field: string, labelKeys?: Map<string, LabelKey>): FieldKind {
  if ((ENUM_FIELDS as readonly string[]).includes(field)) return 'enum'
  if (field === 'title' || field === 'body') return 'text'
  if ((DATE_FIELDS as readonly string[]).includes(field)) return 'date'
  if ((BOOL_FIELDS as readonly string[]).includes(field)) return 'bool'
  if (field === 'tags' || field === 'mentions') return 'set'
  if (field === 'owner') return 'owner'
  if (field === 'inbox') return 'inbox'
  if (field.startsWith('labels.')) {
    const def = labelKeys?.get(field.slice(7))
    if (def?.type === 'enum') return 'label-enum'
    if (def?.type === 'number') return 'label-number'
    return 'label-text'
  }
  return 'text'
}

export const OP_LABELS: Record<Op, string> = {
  is: 'is',
  is_not: 'is not',
  is_other: 'has a value other than',
  any_of: 'is any of',
  none_of: 'is none of',
  set: 'is set',
  not_set: 'is not set',
  contains: 'contains',
  not_contains: 'does not contain',
  starts: 'starts with',
  gt: 'is more than',
  lt: 'is less than',
  has: 'includes',
  has_not: 'does not include',
  overdue: 'is overdue',
  today: 'is today',
  tomorrow: 'is tomorrow',
  next_7: 'is in the next 7 days',
  next_30: 'is in the next 30 days',
  last_7: 'is in the last 7 days',
  last_30: 'is in the last 30 days',
  before: 'is before',
  on_or_after: 'is on or after',
  yes: 'is yes',
  no: 'is no',
}

/** opsFor lists the operators offered for a field kind, most useful first. */
export function opsFor(kind: FieldKind, field = ''): Op[] {
  switch (kind) {
    case 'enum':
      return ['is', 'is_not', 'any_of', 'none_of']
    case 'label-enum':
      return ['is', 'is_not', 'is_other', 'any_of', 'none_of', 'set', 'not_set']
    case 'label-text':
      return ['is', 'is_not', 'is_other', 'contains', 'set', 'not_set']
    case 'label-number':
      return ['is', 'gt', 'lt', 'set', 'not_set']
    case 'text':
      return ['contains', 'not_contains', 'starts']
    case 'date':
      return [...(field === 'due_at' ? (['overdue'] as Op[]) : []), 'today', 'tomorrow', 'next_7', 'next_30', 'last_7', 'last_30', 'before', 'on_or_after', 'set', 'not_set']
    case 'bool':
    case 'inbox':
      return ['yes', 'no']
    case 'set':
      return ['has', 'has_not']
    case 'owner':
      return ['is', 'is_not']
  }
  return []
}

/** needsValue tells whether an operator takes a value. */
export function needsValue(op: Op): boolean {
  return !['set', 'not_set', 'overdue', 'today', 'tomorrow', 'next_7', 'next_30', 'last_7', 'last_30', 'yes', 'no'].includes(op)
}

const RANGE_OPS: Record<string, [string, string]> = {
  today: ['today()', 'today() + days(1)'],
  tomorrow: ['today() + days(1)', 'today() + days(2)'],
  next_7: ['today()', 'today() + days(7)'],
  next_30: ['today()', 'today() + days(30)'],
  last_7: ['today() - days(7)', 'today() + days(1)'],
  last_30: ['today() - days(30)', 'today() + days(1)'],
}

/** isComplete: the row has everything it needs to become part of the expression. */
export function isComplete(c: Condition): boolean {
  if (!c.field) return false
  if (!needsValue(c.op) || c.field === 'owner') return true
  if (Array.isArray(c.value)) return c.value.length > 0
  if (typeof c.value === 'number') return Number.isFinite(c.value)
  return typeof c.value === 'string' && c.value !== ''
}

function list(v: Condition['value']): string[] {
  return Array.isArray(v) ? v : v === undefined || v === '' ? [] : [String(v)]
}

/** condExpr writes one row. Ranges (two comparisons) are wrapped in parentheses. */
export function condExpr(c: Condition): string {
  if (!isComplete(c)) return ''
  const f = c.field
  const v = c.value
  const s = typeof v === 'string' ? v : Array.isArray(v) ? (v[0] ?? '') : String(v ?? '')
  const range = RANGE_OPS[c.op]
  if (range) return `(${f} >= ${range[0]} && ${f} < ${range[1]})`
  switch (c.op) {
    case 'is':
      if (f === 'owner') return 'owner == me()'
      if (typeof v === 'number') return `${f} == ${v}`
      return `${f} == ${quote(s)}`
    case 'is_not':
      if (f === 'owner') return 'owner != me()'
      // A label may be missing, and `!=` needs it set (core-api.md "Filter
      // language"): "is not" also matches items without the label.
      if (f.startsWith('labels.')) return `!(${f} == ${quote(s)})`
      return `${f} != ${quote(s)}`
    case 'is_other':
      return `${f} != ${quote(s)}`
    case 'any_of':
      return `${f} in [${list(v).map(quote).join(', ')}]`
    case 'none_of':
      return `${f} not in [${list(v).map(quote).join(', ')}]`
    case 'set':
      return `${f} != nil`
    case 'not_set':
      return `${f} == nil`
    case 'contains':
      return `${f} contains ${quote(s)}`
    case 'not_contains':
      return `!(${f} contains ${quote(s)})`
    case 'starts':
      return `${f} startsWith ${quote(s)}`
    case 'gt':
      return `${f} > ${Number(v)}`
    case 'lt':
      return `${f} < ${Number(v)}`
    case 'has':
      return `${quote(s)} in ${f}`
    case 'has_not':
      return `!(${quote(s)} in ${f})`
    case 'overdue':
      return `${f} < now()`
    case 'before':
      return `${f} < ${quote(s)}`
    case 'on_or_after':
      return `${f} >= ${quote(s)}`
    case 'yes':
      return f === 'inbox' ? 'triaged_at == nil' : f
    case 'no':
      return f === 'inbox' ? 'triaged_at != nil' : `!${f}`
  }
  return ''
}

/** toExpr writes the whole filter; incomplete rows are left out. */
export function toExpr(m: FilterModel): string {
  const parts = m.conditions.map(condExpr).filter(Boolean)
  if (parts.length === 1) return parts[0]!.replace(/^\((.*)\)$/, '$1')
  return parts.join(m.match === 'all' ? ' && ' : ' || ')
}

// ---- Reading an expression back ------------------------------------------------

let seq = 0
export function newConditionId(): string {
  seq += 1
  return `c${Date.now().toString(36)}${seq}`
}

const ident = (n: Node | undefined): string | undefined => (n?.t === 'ident' ? n.name : undefined)
const str = (n: Node | undefined): string | undefined => (n?.t === 'str' ? n.v : undefined)

function fieldOk(f: string | undefined): f is string {
  if (!f) return false
  if (f.startsWith('labels.')) return /^labels\.[a-z][a-z0-9_]{0,31}$/.test(f)
  return ['kind', 'status', 'source', 'visibility', 'title', 'body', 'owner', ...DATE_FIELDS].includes(f)
}

/** One leaf (no and/or) → one row, or undefined. */
function leaf(n: Node): Omit<Condition, 'id'> | undefined {
  if (n.t === 'ident' && (BOOL_FIELDS as readonly string[]).includes(n.name)) return { field: n.name, op: 'yes' }
  if (n.t === 'not') {
    const x = n.x
    if (x.t === 'ident' && (BOOL_FIELDS as readonly string[]).includes(x.name)) return { field: x.name, op: 'no' }
    if (x.t === 'bin' && x.op === 'contains' && fieldOk(ident(x.l)) && str(x.r) !== undefined) return { field: ident(x.l)!, op: 'not_contains', value: str(x.r) }
    if (x.t === 'bin' && x.op === '==' && ident(x.l)?.startsWith('labels.') && fieldOk(ident(x.l)) && str(x.r) !== undefined) return { field: ident(x.l)!, op: 'is_not', value: str(x.r) }
    if (x.t === 'bin' && x.op === 'in') {
      const f = ident(x.r)
      if ((f === 'tags' || f === 'mentions') && str(x.l) !== undefined) return { field: f, op: 'has_not', value: str(x.l) }
      if (fieldOk(ident(x.l)) && x.r.t === 'list' && x.r.items.every((i) => i.t === 'str')) {
        return { field: ident(x.l)!, op: 'none_of', value: x.r.items.map((i) => (i as { v: string }).v) }
      }
    }
    return undefined
  }
  if (n.t !== 'bin') return undefined
  const f = ident(n.l)
  if (n.op === 'in') {
    const set = ident(n.r)
    if ((set === 'tags' || set === 'mentions') && str(n.l) !== undefined) return { field: set, op: 'has', value: str(n.l) }
    if (fieldOk(f) && n.r.t === 'list' && n.r.items.every((i) => i.t === 'str')) return { field: f, op: 'any_of', value: n.r.items.map((i) => (i as { v: string }).v) }
    return undefined
  }
  if (f === 'triaged_at' && n.r.t === 'nil') return { field: 'inbox', op: n.op === '==' ? 'yes' : n.op === '!=' ? 'no' : (undefined as never) }
  if (f === 'owner' && n.r.t === 'call' && n.r.name === 'me' && n.r.args.length === 0 && (n.op === '==' || n.op === '!=')) return { field: 'owner', op: n.op === '==' ? 'is' : 'is_not' }
  if (!fieldOk(f)) return undefined
  const date = (DATE_FIELDS as readonly string[]).includes(f)
  if (n.r.t === 'nil') return n.op === '==' ? { field: f, op: 'not_set' } : n.op === '!=' ? { field: f, op: 'set' } : undefined
  if (date && n.op === '<' && n.r.t === 'call' && n.r.name === 'now' && n.r.args.length === 0) return { field: f, op: 'overdue' }
  if (date && (n.op === '<' || n.op === '>=') && n.r.t === 'str' && /^\d{4}-\d{2}-\d{2}$/.test(n.r.v)) return { field: f, op: n.op === '<' ? 'before' : 'on_or_after', value: n.r.v }
  if (date) return undefined
  if (n.op === '==' && n.r.t === 'str') return { field: f, op: 'is', value: n.r.v }
  if (n.op === '==' && n.r.t === 'num' && f.startsWith('labels.')) return { field: f, op: 'is', value: n.r.v }
  if (n.op === '!=' && n.r.t === 'str') return { field: f, op: f.startsWith('labels.') ? 'is_other' : 'is_not', value: n.r.v }
  if ((n.op === '>' || n.op === '<') && n.r.t === 'num' && f.startsWith('labels.')) return { field: f, op: n.op === '>' ? 'gt' : 'lt', value: n.r.v }
  if (n.op === 'contains' && n.r.t === 'str') return { field: f, op: 'contains', value: n.r.v }
  if (n.op === 'startsWith' && n.r.t === 'str') return { field: f, op: 'starts', value: n.r.v }
  return undefined
}

/** A pair of comparisons that one date row writes (`f >= a && f < b`). */
function range(a: Node, b: Node): Omit<Condition, 'id'> | undefined {
  if (a.t !== 'bin' || b.t !== 'bin' || a.op !== '>=' || b.op !== '<') return undefined
  const f = ident(a.l)
  if (!f || f !== ident(b.l) || !(DATE_FIELDS as readonly string[]).includes(f)) return undefined
  for (const [op, [lo, hi]] of Object.entries(RANGE_OPS)) {
    const want = parse(`${f} >= ${lo} && ${f} < ${hi}`)
    if (sameNode(want, { t: 'and', items: [a, b] })) return { field: f, op: op as Op }
  }
  return undefined
}

export type FromExprResult = { ok: true; model: FilterModel } | { ok: false; reason: string }

/**
 * fromExpr turns an expression into builder rows. It fails (with a short
 * reason) when the expression mixes && and || at the top level, uses a form
 * the builder has no row for, or would not survive the round trip.
 */
export function fromExpr(src: string, match: Match = 'all'): FromExprResult {
  const parsed = tryParse(src)
  if (!parsed.ok) return { ok: false, reason: parsed.error.message }
  const root = parsed.node
  if (!root) return { ok: true, model: { match, conditions: [] } }

  let items: Node[]
  if (root.t === 'and') {
    match = 'all'
    items = root.items
  } else if (root.t === 'or') {
    match = 'any'
    items = root.items
  } else {
    items = [root]
  }

  const rows: Condition[] = []
  for (let i = 0; i < items.length; i++) {
    const n = items[i]!
    // A date range: adjacent comparisons in an all-chain, or a parenthesised pair.
    if (match === 'all' && i + 1 < items.length) {
      const r = range(n, items[i + 1]!)
      if (r) {
        rows.push({ id: newConditionId(), ...r })
        i++
        continue
      }
    }
    if (n.t === 'and' && n.items.length === 2) {
      const r = range(n.items[0]!, n.items[1]!)
      if (r) {
        rows.push({ id: newConditionId(), ...r })
        continue
      }
    }
    const l = leaf(n)
    if (!l || !l.op) return { ok: false, reason: 'uses a condition the builder cannot show' }
    rows.push({ id: newConditionId(), ...l })
  }
  const model: FilterModel = { match, conditions: rows }
  const back = tryParse(toExpr(model))
  if (!back.ok || !sameNode(back.node, normalise(root))) return { ok: false, reason: 'would change when shown as rows' }
  return { ok: true, model }
}

/** isRepresentable is true when the builder can show the expression without changing it. */
export function isRepresentable(src: string): boolean {
  return fromExpr(src).ok
}

/**
 * prefillFromFilter reads the labels and tags every matching item must carry
 * (`labels.k == "v"` and `"t" in tags` joined by &&), so "+ Add" in a view
 * can start the composer with them and the new item lands in the view.
 */
export function prefillFromFilter(src: string): { labels: Record<string, string>; tags: string[] } {
  const out = { labels: {} as Record<string, string>, tags: [] as string[] }
  const r = fromExpr(src)
  if (!r.ok || (r.model.match === 'any' && r.model.conditions.length > 1)) return out
  for (const c of r.model.conditions) {
    if (c.field.startsWith('labels.') && c.op === 'is' && typeof c.value === 'string') out.labels[c.field.slice(7)] = c.value
    if (c.field === 'tags' && c.op === 'has' && typeof c.value === 'string') out.tags.push(c.value)
  }
  return out
}
