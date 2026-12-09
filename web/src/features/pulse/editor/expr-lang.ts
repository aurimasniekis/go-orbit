import { acceptCompletion, autocompletion, closeCompletion, moveCompletionSelection, startCompletion } from '@codemirror/autocomplete'
import type { Completion, CompletionContext, CompletionResult, CompletionSource } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { HighlightStyle, StreamLanguage, syntaxHighlighting, type StringStream } from '@codemirror/language'
import { EditorState, Prec, StateEffect, StateField, Transaction, type Extension } from '@codemirror/state'
import { Decoration, EditorView, keymap, placeholder, tooltips, WidgetType, type DecorationSet } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { payloadAt } from '../pasted'

/**
 * CodeMirror support for Pulse rule expressions (expr-lang over the received
 * event, docs/contracts/pulse.md "Expressions"): highlighting, completion of
 * the environment, helpers and builtins (and payload keys from the sample
 * event in the dry run), and a mark on the character a server error points
 * at. Colours come from the design tokens only.
 */

// ---- Vocabulary ----------------------------------------------------------------

export const ENV: { name: string; type: string; info: string }[] = [
  { name: 'subject', type: 'string', info: 'The event subject, e.g. evt.github.pr.review_requested' },
  { name: 'tokens', type: 'list', info: 'The subject split on "."' },
  { name: 'type', type: 'string', info: 'CloudEvents type, e.g. github.pr.review_requested.v1' },
  { name: 'source', type: 'string', info: 'The publishing client' },
  { name: 'id', type: 'string', info: 'The event id' },
  { name: 'time', type: 'time', info: 'Event time; time + duration("24h") works' },
  { name: 'payload', type: 'any', info: 'The body parsed as JSON; text when it is not JSON' },
]

export const HELPERS: { name: string; signature: string; info: string }[] = [
  { name: 'default', signature: 'default(v, fallback)', info: 'fallback when v is nil or ""' },
  { name: 'json', signature: 'json(v, "a.b[0].c")', info: 'A value deep inside v; nil when a step is missing' },
  { name: 'parseTime', signature: 'parseTime(v) / parseTime(text, layout)', info: 'RFC 3339, YYYY-MM-DD, unix seconds or ms; Go layouts' },
  { name: 'formatTime', signature: 'formatTime(t, layout)', info: 'Formats a time with a Go layout' },
  { name: 'unix', signature: 'unix(t)', info: 'Unix seconds of a time' },
  { name: 'truncate', signature: 'truncate(text, n)', info: 'At most n characters' },
  { name: 'slug', signature: 'slug(text)', info: 'Tag-safe: a-z 0-9 _ -, at most 48' },
]

export const BUILTINS = ['len', 'filter', 'map', 'any', 'all', 'count', 'upper', 'lower', 'trim', 'split', 'replace', 'join', 'hasPrefix', 'duration', 'keys', 'values', 'first', 'last', 'int', 'string']
const KEYWORDS = ['and', 'or', 'not', 'in', 'contains', 'startsWith', 'endsWith', 'matches']
const ATOMS = ['true', 'false', 'nil']

const envNames = new Set(ENV.map((e) => e.name))
const helperNames = new Set(HELPERS.map((h) => h.name))
const builtinNames = new Set(BUILTINS)
const keywordNames = new Set(KEYWORDS)

// ---- Highlighting --------------------------------------------------------------

interface LexState {
  afterDot: boolean
}

export const exprLanguage = StreamLanguage.define<LexState>({
  name: 'expr',
  startState: () => ({ afterDot: false }),
  token(stream: StringStream, st: LexState) {
    if (stream.eatSpace()) return null
    const ch = stream.peek()!
    if (ch === '"' || ch === "'" || ch === '`') {
      stream.next()
      let esc = false
      for (let c = stream.next(); c !== undefined; c = stream.next()) {
        if (c === ch && !esc) break
        esc = !esc && c === '\\' && ch !== '`'
      }
      st.afterDot = false
      return 'string'
    }
    if (/\d/.test(ch)) {
      stream.match(/^\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?/i)
      st.afterDot = false
      return 'number'
    }
    if (stream.match(/^[A-Za-z_$][A-Za-z0-9_$]*/)) {
      const w = stream.current()
      const dotted = st.afterDot
      st.afterDot = false
      if (dotted) return 'propertyName'
      if (ATOMS.includes(w)) return w === 'nil' ? 'null' : 'bool'
      if (keywordNames.has(w)) return 'keyword'
      if (envNames.has(w)) return 'variableName.special'
      if (helperNames.has(w)) return 'variableName.function'
      if (builtinNames.has(w)) return 'variableName.standard'
      return 'variableName'
    }
    if (stream.match('?.') || stream.eat('.')) {
      st.afterDot = true
      return 'punctuation'
    }
    stream.next()
    st.afterDot = false
    if (/[()[\]{}]/.test(ch)) return 'bracket'
    if (/[,:]/.test(ch)) return 'punctuation'
    return 'operator'
  },
})

const highlight = HighlightStyle.define([
  { tag: t.string, color: 'var(--accent-location-fg)' },
  { tag: [t.number, t.bool, t.null], color: 'var(--accent-time-fg)' },
  { tag: t.keyword, color: 'var(--accent-mcp-fg)' },
  { tag: t.special(t.variableName), color: 'var(--accent-primary-fg)' },
  { tag: [t.function(t.variableName), t.standard(t.variableName)], color: 'var(--accent-mcp-fg)' },
  { tag: t.propertyName, color: 'var(--text-primary)' },
  { tag: t.variableName, color: 'var(--text-primary)' },
  { tag: [t.operator, t.punctuation, t.bracket], color: 'var(--text-secondary)' },
])

// ---- Error mark ------------------------------------------------------------------

/** setErrorAt marks the character at a UTF-16 offset (null clears it). */
export const setErrorAt = StateEffect.define<number | null>()

class EndMark extends WidgetType {
  override toDOM() {
    const el = document.createElement('span')
    el.className = 'cm-expr-error-end'
    el.setAttribute('aria-hidden', 'true')
    return el
  }
  override eq() {
    return true
  }
}

const errorMark = Decoration.mark({ class: 'cm-expr-error', attributes: { 'data-error-mark': '' } })
const endMark = Decoration.widget({ widget: new EndMark(), side: 1 })

const errorField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) {
      if (!e.is(setErrorAt)) continue
      const pos = e.value
      if (pos === null) return Decoration.none
      const len = tr.state.doc.length
      if (pos >= len) return Decoration.set([endMark.range(len)])
      const p = Math.max(0, pos)
      // Mark a whole surrogate pair, never half of one.
      const cp = tr.state.doc.sliceString(p, p + 2).codePointAt(0) ?? 0
      return Decoration.set([errorMark.range(p, p + (cp > 0xffff ? 2 : 1))])
    }
    // The text changed: the old position no longer means anything.
    return tr.docChanged ? Decoration.none : deco
  },
  provide: (f) => EditorView.decorations.from(f),
})

// ---- Completion ------------------------------------------------------------------

export interface ExprCompletionDeps {
  /** The sample event's payload, for `payload.` completions. */
  payload: () => unknown
}

function insideString(line: string): boolean {
  let q: string | null = null
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (q) {
      if (c === '\\' && q !== '`') i++
      else if (c === q) q = null
    } else if (c === '"' || c === "'" || c === '`') q = c
  }
  return q !== null
}

const callApply =
  (name: string): Completion['apply'] =>
  (view, _c, from, to) => {
    const next = view.state.sliceDoc(to, to + 1)
    const insert = next === '(' ? name : `${name}(`
    view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.complete' })
  }

export function exprCompletions(deps: ExprCompletionDeps): CompletionSource {
  return (ctx: CompletionContext): CompletionResult | null => {
    const line = ctx.state.doc.lineAt(ctx.pos)
    const before = line.text.slice(0, ctx.pos - line.from)
    if (insideString(before)) return null

    const path = /([A-Za-z_][A-Za-z0-9_]*)((?:\??\.[A-Za-z_][A-Za-z0-9_]*)*)\??\.([A-Za-z0-9_]*)$/.exec(before)
    if (path) {
      if (path[1] !== 'payload') return null
      const steps = path[2]!.split(/\??\./).filter(Boolean)
      const obj = payloadAt(deps.payload(), steps)
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
      const options = Object.entries(obj as Record<string, unknown>).map(([k, v]) => ({ label: k, detail: kindOf(v), type: 'property' }))
      if (!options.length) return null
      return { from: ctx.pos - path[3]!.length, options, validFor: /^[A-Za-z0-9_]*$/ }
    }

    const word = ctx.matchBefore(/[A-Za-z_][A-Za-z0-9_]*$/)
    if (!word && !ctx.explicit) return null
    const from = word ? word.from : ctx.pos
    const options: Completion[] = [
      ...ENV.map((e) => ({ label: e.name, detail: e.type, info: e.info, type: 'variable', boost: 3 })),
      ...HELPERS.map((h) => ({ label: h.name, detail: h.signature, info: h.info, type: 'function', apply: callApply(h.name), boost: 2 })),
      ...BUILTINS.map((b) => ({ label: b, detail: 'builtin', type: 'function', apply: callApply(b) })),
      ...[...KEYWORDS, ...ATOMS].map((k) => ({ label: k, type: 'keyword', boost: -1 })),
    ]
    return { from, options, validFor: /^[A-Za-z0-9_]*$/ }
  }
}

function kindOf(v: unknown): string {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'list'
  return typeof v === 'object' ? 'object' : typeof v
}

// ---- Theme -----------------------------------------------------------------------

const theme = EditorView.theme({
  '&': { color: 'var(--text-primary)', backgroundColor: 'transparent', fontSize: '13px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '20px', overflowX: 'hidden' },
  '.cm-content': { padding: '0', caretColor: 'var(--accent-primary-fg)' },
  '.cm-line': { padding: '0' },
  '.cm-placeholder': { color: 'var(--text-muted)' },
  '.cm-cursor': { borderLeftColor: 'var(--accent-primary-fg)', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--accent-primary-bg)' },
  '.cm-expr-error': {
    textDecoration: 'underline wavy var(--accent-urgent)',
    textUnderlineOffset: '3px',
    backgroundColor: 'var(--accent-urgent-bg)',
    borderRadius: '2px',
  },
  '.cm-expr-error-end': {
    display: 'inline-block',
    width: '8px',
    height: '14px',
    verticalAlign: 'text-bottom',
    marginLeft: '1px',
    borderBottom: '2px solid var(--accent-urgent)',
    backgroundColor: 'var(--accent-urgent-bg)',
  },
  '.cm-tooltip': { border: 'none', backgroundColor: 'transparent' },
  '.cm-tooltip.cm-tooltip-autocomplete': {
    backgroundColor: 'var(--bg-elevated)',
    borderRadius: '8px',
    boxShadow: '0 16px 40px rgba(0, 0, 0, 0.45), 0 0 0 1px var(--border-default)',
    padding: '4px',
    overflow: 'hidden',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-mono)', maxHeight: '15rem', minWidth: '14rem', maxWidth: 'min(26rem, 86vw)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '0 8px',
    height: '30px',
    borderRadius: '6px',
    color: 'var(--text-secondary)',
    fontSize: '12px',
    lineHeight: '30px',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--bg-elevated-hover)', color: 'var(--text-primary)' },
  '.cm-completionLabel': { minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis' },
  '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--text-primary)', fontWeight: '600' },
  '.cm-completionDetail': { marginLeft: 'auto', paddingLeft: '12px', fontStyle: 'normal', color: 'var(--text-muted)', fontSize: '11px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  '.cm-tooltip.cm-completionInfo': {
    backgroundColor: 'var(--bg-elevated)',
    color: 'var(--text-secondary)',
    borderRadius: '8px',
    boxShadow: '0 16px 40px rgba(0, 0, 0, 0.45), 0 0 0 1px var(--border-default)',
    padding: '6px 10px',
    fontFamily: 'var(--font-sans)',
    fontSize: '12px',
    lineHeight: '16px',
    maxWidth: '18rem',
  },
})

// ---- Assembly --------------------------------------------------------------------

function tooltipSpace(view: EditorView) {
  const vv = window.visualViewport
  if (!vv) return view.dom.ownerDocument.documentElement.getBoundingClientRect()
  return { top: vv.offsetTop, left: vv.offsetLeft, bottom: vv.offsetTop + vv.height, right: vv.offsetLeft + vv.width }
}

/** Single-line editors turn pasted line breaks into spaces (same length, so positions stay put). */
const oneLine = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.newDoc.lines <= 1) return tr
  const changes: { from: number; to: number; insert: string }[] = []
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => changes.push({ from: fromA, to: toA, insert: inserted.toString().replace(/[\r\n]/g, ' ') }))
  return { changes, selection: tr.selection, scrollIntoView: tr.scrollIntoView, userEvent: tr.annotation(Transaction.userEvent) }
})

export interface ExprExtensionsOptions {
  multiline: boolean
  completions: ExprCompletionDeps
  placeholderText?: string
  onChange: (text: string) => void
}

/** exprAttributes are the content element's ARIA attributes; ExprEditor swaps them in a compartment as they change. */
export function exprAttributes(a: { multiline: boolean; ariaLabel?: string; labelledBy?: string; describedBy?: string; invalid?: boolean }): Extension {
  return EditorView.contentAttributes.of({
    ...(a.ariaLabel ? { 'aria-label': a.ariaLabel } : {}),
    ...(a.labelledBy ? { 'aria-labelledby': a.labelledBy } : {}),
    ...(a.describedBy ? { 'aria-describedby': a.describedBy } : {}),
    ...(a.invalid ? { 'aria-invalid': 'true' } : {}),
    'aria-multiline': a.multiline ? 'true' : 'false',
    autocapitalize: 'off',
    autocorrect: 'off',
    spellcheck: 'false',
    enterkeyhint: a.multiline ? 'enter' : 'done',
  })
}

export function exprExtensions(o: ExprExtensionsOptions): Extension[] {
  return [
    Prec.highest(
      keymap.of([
        { key: 'ArrowDown', run: moveCompletionSelection(true) },
        { key: 'ArrowUp', run: moveCompletionSelection(false) },
        { key: 'Tab', run: acceptCompletion },
        { key: 'Enter', run: (v) => acceptCompletion(v) || !o.multiline },
        { key: 'Escape', run: closeCompletion },
        { key: 'Ctrl-Space', run: startCompletion },
      ]),
    ),
    history(),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    exprLanguage,
    syntaxHighlighting(highlight),
    errorField,
    autocompletion({ override: [exprCompletions(o.completions)], defaultKeymap: false, icons: false, closeOnBlur: true }),
    tooltips({ position: 'fixed', tooltipSpace }),
    ...(o.multiline ? [] : [oneLine]),
    placeholder(o.placeholderText ?? ''),
    EditorView.lineWrapping,
    EditorView.updateListener.of((u) => {
      if (u.docChanged) o.onChange(u.state.doc.toString())
    }),
    theme,
  ]
}
