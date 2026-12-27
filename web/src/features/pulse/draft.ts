import type { Rule, RuleAction, RuleInput, TargetBy } from './api'
import { composeLabels, newRowId, parseLabels, type ComposedLabels, type LabelRow } from './labels-expr'
import { subjectProblem } from './subject'

/**
 * The rule editor works on a RuleDraft: the rule's fields in the shape the
 * form needs (labels as rows, every field optional). draftToInput turns it
 * into the API body and remembers where the label rows went, so errors can
 * be mapped back.
 */

/** Item fields a rule can set, in the order the editor lists them (docs/contracts/pulse.md). */
export const FIELD_NAMES = ['title', 'body', 'kind', 'status', 'labels', 'tags', 'mentions', 'due_at', 'start_at', 'end_at', 'all_day', 'place', 'visibility', 'triaged'] as const
export type FieldName = (typeof FIELD_NAMES)[number]
export type ScalarField = Exclude<FieldName, 'labels'>

export const FIELD_META: Record<FieldName, { label: string; hint: string; placeholder: string }> = {
  title: { label: 'Title', hint: 'Text', placeholder: '"Review: " + payload.pull_request.title' },
  body: { label: 'Body', hint: 'Markdown text', placeholder: 'payload.pull_request.html_url' },
  kind: { label: 'Kind', hint: 'task or note', placeholder: '"note"' },
  status: { label: 'Status', hint: 'open, in_progress, done or archived', placeholder: '"done"' },
  labels: { label: 'Labels', hint: 'key → value', placeholder: '' },
  tags: { label: 'Tags', hint: 'List of text', placeholder: '["review"]' },
  mentions: { label: 'Mentions', hint: 'List of handles', placeholder: '["home-bot"]' },
  due_at: { label: 'Due', hint: 'Time, RFC 3339 or unix', placeholder: 'time + duration("24h")' },
  start_at: { label: 'Start', hint: 'Time, RFC 3339 or unix', placeholder: 'parseTime(payload.starts_at)' },
  end_at: { label: 'End', hint: 'Time, RFC 3339 or unix', placeholder: 'parseTime(payload.ends_at)' },
  all_day: { label: 'All day', hint: 'true or false', placeholder: 'false' },
  place: { label: 'Place', hint: 'Text or {name, address, lat, lng}', placeholder: 'payload.location' },
  visibility: { label: 'Visibility', hint: 'private or household', placeholder: '"household"' },
  triaged: { label: 'Triaged', hint: 'true keeps it out of the Inbox', placeholder: 'true' },
}

export type LabelsDraft = { mode: 'rows'; rows: LabelRow[] } | { mode: 'expr'; expr: string }

export interface RuleDraft {
  name: string
  description: string
  enabled: boolean
  subject: string
  when: string
  action: RuleAction
  targetBy: TargetBy
  targetLabelKey: string
  targetExpr: string
  fallbackCreate: boolean
  /** Present keys are the fields the rule sets (an empty string is a field still being written). */
  fields: Partial<Record<ScalarField, string>>
  /** null: the rule does not set labels. */
  labels: LabelsDraft | null
}

export function emptyDraft(): RuleDraft {
  return {
    name: '',
    description: '',
    enabled: true,
    subject: '',
    when: '',
    action: 'create_item',
    targetBy: 'label',
    targetLabelKey: '',
    targetExpr: '',
    fallbackCreate: false,
    fields: { title: '' },
    labels: null,
  }
}

export function draftFromRule(r: Pick<Rule, 'name' | 'description' | 'enabled' | 'subject' | 'when' | 'action' | 'target' | 'fallback_create' | 'fields'>): RuleDraft {
  const fields: RuleDraft['fields'] = {}
  let labels: LabelsDraft | null = null
  for (const [k, v] of Object.entries(r.fields ?? {})) {
    if (k === 'labels') {
      const rows = parseLabels(v)
      labels = rows ? { mode: 'rows', rows } : { mode: 'expr', expr: v }
    } else if ((FIELD_NAMES as readonly string[]).includes(k)) {
      fields[k as ScalarField] = v
    }
  }
  return {
    name: r.name,
    description: r.description ?? '',
    enabled: r.enabled ?? true,
    subject: r.subject,
    when: r.when ?? '',
    action: r.action,
    targetBy: r.target?.by ?? 'label',
    targetLabelKey: r.target?.label_key ?? '',
    targetExpr: r.target?.expr ?? '',
    fallbackCreate: r.fallback_create ?? false,
    fields,
    labels,
  }
}

/** duplicateDraft is a copy of a rule, named so the list tells them apart. */
export function duplicateDraft(r: Rule): RuleDraft {
  const d = draftFromRule(r)
  return { ...d, name: `${r.name} (copy)`.slice(0, 100) }
}

export interface DraftPayload {
  input: RuleInput
  /** Where the label rows are inside input.fields.labels (rows mode only). */
  labels?: ComposedLabels
}

/** draftToInput builds the create/replace body. Expressions are sent exactly as typed, so server positions line up with the editors. */
export function draftToInput(d: RuleDraft): DraftPayload {
  const fields: Record<string, string> = {}
  let composed: ComposedLabels | undefined
  for (const name of FIELD_NAMES) {
    if (name === 'labels') {
      if (!d.labels) continue
      if (d.labels.mode === 'rows') {
        composed = composeLabels(d.labels.rows)
        fields.labels = composed.text
      } else fields.labels = d.labels.expr
      continue
    }
    const v = d.fields[name]
    if (v !== undefined) fields[name] = v
  }
  const input: RuleInput = { name: d.name.trim(), description: d.description.trim(), enabled: d.enabled, subject: d.subject.trim(), when: d.when, action: d.action, fields }
  if (d.action === 'update_item') {
    input.target = d.targetBy === 'label' ? { by: 'label', label_key: d.targetLabelKey.trim(), expr: d.targetExpr } : { by: d.targetBy, expr: d.targetExpr }
    input.fallback_create = d.fallbackCreate
  }
  return { input, labels: composed }
}

/** sameRule reports whether two drafts would save the same rule (drives the unsaved-changes guard). */
export function sameRule(a: RuleDraft, b: RuleDraft): boolean {
  return stable(draftToInput(a).input) === stable(draftToInput(b).input)
}

function stable(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(
          Object.entries(x as Record<string, unknown>)
            .filter(([, y]) => y !== undefined && y !== '')
            .sort(([p], [q]) => p.localeCompare(q)),
        )
      : x,
  )
}

/** titleRequired: create_item, and an update with a create fallback, need a title. */
export const titleRequired = (d: RuleDraft) => d.action === 'create_item' || d.fallbackCreate

/** setAction switches create ⇄ update; a create rule always has a title row. */
export function setAction(d: RuleDraft, action: RuleAction): RuleDraft {
  const next = { ...d, action }
  if ((action === 'create_item' || next.fallbackCreate) && next.fields.title === undefined) next.fields = { title: '', ...next.fields }
  return next
}

export function addField(d: RuleDraft, name: FieldName): RuleDraft {
  if (name === 'labels') return d.labels ? d : { ...d, labels: { mode: 'rows', rows: [{ id: newRowId(), key: '', expr: '' }] } }
  return d.fields[name] !== undefined ? d : { ...d, fields: { ...d.fields, [name]: '' } }
}

export function removeField(d: RuleDraft, name: FieldName): RuleDraft {
  if (name === 'labels') return { ...d, labels: null }
  const fields = { ...d.fields }
  delete fields[name]
  return { ...d, fields }
}

export const hasField = (d: RuleDraft, name: FieldName) => (name === 'labels' ? d.labels !== null : d.fields[name] !== undefined)

// ---- Client-side checks ---------------------------------------------------------

export const LABEL_KEY_RE = /^[a-z][a-z0-9_]{0,31}$/

export interface ExprProblem {
  message: string
  /** UTF-16 offset in that editor's text. */
  position?: number
}

export interface DraftErrors {
  name?: string
  subject?: string
  when?: ExprProblem
  targetExpr?: ExprProblem
  targetLabelKey?: string
  fields: Partial<Record<FieldName, ExprProblem>>
  labelRows: Record<string, { key?: string; expr?: ExprProblem }>
  /** Problems that belong to no single field. */
  form: string[]
}

export const noErrors = (): DraftErrors => ({ fields: {}, labelRows: {}, form: [] })

export function hasErrors(e: DraftErrors): boolean {
  return !!(e.name || e.subject || e.when || e.targetExpr || e.targetLabelKey || e.form.length || Object.keys(e.fields).length || Object.values(e.labelRows).some((r) => r.key || r.expr))
}

const blank = (s: string | undefined) => !s || !s.trim()

/** checkDraft finds what the server would refuse before any expression is compiled. */
export function checkDraft(d: RuleDraft): DraftErrors {
  const e = noErrors()
  if (!d.name.trim()) e.name = 'Give the rule a name'
  else if ([...d.name.trim()].length > 100) e.name = 'Use at most 100 characters'
  e.subject = subjectProblem(d.subject)
  for (const name of FIELD_NAMES) {
    if (name === 'labels' || d.fields[name] === undefined) continue
    if (blank(d.fields[name])) e.fields[name] = { message: 'Write an expression, or remove this field' }
  }
  if (d.labels?.mode === 'expr' && blank(d.labels.expr)) e.fields.labels = { message: 'Write an expression yielding a map, or remove labels' }
  if (d.labels?.mode === 'rows') {
    if (d.labels.rows.length === 0) e.fields.labels = { message: 'Add a label, or remove labels' }
    const seen = new Set<string>()
    for (const r of d.labels.rows) {
      const row: { key?: string; expr?: ExprProblem } = {}
      const k = r.key.trim()
      if (!k) row.key = 'Enter a label key'
      else if (!LABEL_KEY_RE.test(k)) row.key = 'Lower-case letters, digits and _, starting with a letter'
      else if (seen.has(k)) row.key = `${k} is already set above`
      seen.add(k)
      if (blank(r.expr)) row.expr = { message: 'Write an expression' }
      if (row.key || row.expr) e.labelRows[r.id] = row
    }
  }
  if (titleRequired(d) && d.fields.title === undefined) e.fields.title = { message: d.action === 'create_item' ? 'A new item needs a title' : 'Creating a missing item needs a title' }
  if (d.action === 'update_item') {
    if (blank(d.targetExpr)) e.targetExpr = { message: 'Write the expression that finds the item' }
    if (d.targetBy === 'label' && !LABEL_KEY_RE.test(d.targetLabelKey.trim())) e.targetLabelKey = d.targetLabelKey.trim() ? 'Lower-case letters, digits and _, starting with a letter' : 'Choose the label key that holds the correlation value'
    if (!Object.keys(d.fields).length && !d.labels) e.form.push('An update needs at least one field to change')
  }
  return e
}

/** mergeErrors lays server findings over the local ones (the server wins per field). */
export function mergeErrors(local: DraftErrors, server: DraftErrors | undefined): DraftErrors {
  if (!server) return local
  const labelRows: DraftErrors['labelRows'] = { ...local.labelRows }
  for (const [id, r] of Object.entries(server.labelRows)) labelRows[id] = { ...labelRows[id], ...r }
  return {
    name: server.name ?? local.name,
    subject: server.subject ?? local.subject,
    when: server.when ?? local.when,
    targetExpr: server.targetExpr ?? local.targetExpr,
    targetLabelKey: server.targetLabelKey ?? local.targetLabelKey,
    fields: { ...local.fields, ...server.fields },
    labelRows,
    form: [...new Set([...local.form, ...server.form])],
  }
}
