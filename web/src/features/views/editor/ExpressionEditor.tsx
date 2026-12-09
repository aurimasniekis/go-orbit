import * as React from 'react'
import { acceptCompletion, autocompletion, closeBrackets, completionKeymap, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { EditorState, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, keymap, placeholder, type DecorationSet } from '@codemirror/view'
import type { LabelKey } from '@/lib/api/types'
import { classify, completionAt, errorRange, suggestions } from '../filter/language'

/**
 * ExpressionEditor: the filter as text. CodeMirror with the mono font, token
 * colours from the design tokens, autocomplete for fields, labels.<key>,
 * functions and enum values, and the server's error underlined at its
 * position.
 */

export interface ExprError {
  message: string
  position?: number
}

const setError = StateEffect.define<ExprError | null>()

const marks: Record<string, Decoration> = {}
const markFor = (cls: string) => (marks[cls] ??= Decoration.mark({ class: `cm-x-${cls}` }))

const highlightField = StateField.define<DecorationSet>({
  create: (s) => build(s),
  update: (d, tr) => (tr.docChanged ? build(tr.state) : d),
  provide: (f) => EditorView.decorations.from(f),
})

function build(state: EditorState): DecorationSet {
  const b = new RangeSetBuilder<Decoration>()
  for (const s of classify(state.doc.toString())) if (s.to > s.from) b.add(s.from, s.to, markFor(s.cls))
  return b.finish()
}

const errorMark = Decoration.mark({ class: 'cm-x-problem', attributes: { 'aria-invalid': 'true' } })

const errorField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(d, tr) {
    for (const e of tr.effects) {
      if (e.is(setError)) {
        const r = e.value ? errorRange(tr.state.doc.toString(), e.value.position) : null
        return r ? Decoration.set([errorMark.range(r.from, r.to)]) : Decoration.none
      }
    }
    return tr.docChanged ? Decoration.none : d.map(tr.changes)
  },
  provide: (f) => EditorView.decorations.from(f),
})

const fg = (name: string) => ({ color: `var(--accent-${name}-fg)` })

const theme = EditorView.theme({
  '&': { color: 'var(--text-primary)', backgroundColor: 'var(--bg-canvas)', fontSize: '13px', borderRadius: '8px', border: '1px solid var(--border-default)' },
  '&.cm-focused': { outline: 'none', borderColor: 'var(--accent-primary)', boxShadow: '0 0 0 3px var(--accent-primary-bg)' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '21px' },
  '.cm-content': { padding: '8px 10px', caretColor: 'var(--accent-primary-fg)', minHeight: '84px' },
  '.cm-line': { padding: '0' },
  '.cm-placeholder': { color: 'var(--text-faint)' },
  '.cm-cursor': { borderLeftColor: 'var(--accent-primary-fg)', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--accent-primary-bg)' },
  '.cm-x-field': { color: 'var(--text-primary)', fontWeight: '500' },
  '.cm-x-label': fg('location'),
  '.cm-x-fn': fg('mcp'),
  '.cm-x-keyword': fg('primary'),
  '.cm-x-string': fg('time'),
  '.cm-x-number': fg('time'),
  '.cm-x-operator': { color: 'var(--text-secondary)' },
  '.cm-x-punct': { color: 'var(--text-muted)' },
  '.cm-x-unknown': { color: 'var(--text-secondary)' },
  '.cm-x-error': fg('urgent'),
  '.cm-x-problem': {
    textDecoration: 'underline wavy',
    textDecorationColor: 'var(--accent-urgent)',
    textUnderlineOffset: '4px',
    textDecorationSkipInk: 'none',
    backgroundColor: 'var(--accent-urgent-bg)',
    borderRadius: '2px',
  },
  '.cm-tooltip': { border: 'none', backgroundColor: 'transparent' },
  '.cm-tooltip.cm-tooltip-autocomplete': { backgroundColor: 'var(--bg-elevated)', borderRadius: '8px', boxShadow: 'var(--shadow-float)', padding: '4px', overflow: 'hidden' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-mono)', maxHeight: '15rem', minWidth: '14rem', maxWidth: 'min(24rem, 86vw)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '0 8px',
    height: '32px',
    borderRadius: '6px',
    color: 'var(--text-secondary)',
    fontSize: '12.5px',
    lineHeight: '32px',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--bg-elevated-hover)', color: 'var(--text-primary)' },
  '.cm-completionLabel': { flexShrink: '0' },
  '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--text-primary)', fontWeight: '600' },
  '.cm-completionDetail': { marginLeft: 'auto', paddingLeft: '12px', fontStyle: 'normal', fontFamily: 'var(--font-sans)', color: 'var(--text-muted)', fontSize: '12px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  '.cm-completionIcon': { display: 'none' },
})

function completionSource(getKeys: () => LabelKey[]) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const doc = ctx.state.doc.toString()
    const at = completionAt(doc, ctx.pos)
    if (!at) return null
    if (at.kind === 'word' && !at.text && !ctx.explicit) return null
    const list = suggestions(at, getKeys())
    if (!list.length) return null
    return {
      from: at.from,
      options: list.map((s, i) => ({ label: s.label, apply: s.apply, detail: s.detail, type: s.type, boost: -i })),
      validFor: at.kind === 'value' ? /^[^"]*$/ : /^[A-Za-z0-9_.]*$/,
    }
  }
}

export interface ExpressionEditorProps {
  value: string
  onChange: (v: string) => void
  error: ExprError | null
  labelKeys: LabelKey[]
  id?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
}

export function ExpressionEditor({ value, onChange, error, labelKeys, id, ...aria }: ExpressionEditorProps) {
  const host = React.useRef<HTMLDivElement>(null)
  const view = React.useRef<EditorView | null>(null)
  const changeRef = React.useRef(onChange)
  const keysRef = React.useRef(labelKeys)
  React.useEffect(() => {
    changeRef.current = onChange
    keysRef.current = labelKeys
  })

  React.useEffect(() => {
    const extensions: Extension[] = [
      history(),
      closeBrackets(),
      highlightField,
      errorField,
      theme,
      EditorView.lineWrapping,
      placeholder('status != "done" && "groceries" in tags'),
      autocompletion({ override: [completionSource(() => keysRef.current)], icons: false, activateOnTyping: true }),
      keymap.of([{ key: 'Tab', run: acceptCompletion }, ...completionKeymap, ...historyKeymap, ...defaultKeymap]),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) changeRef.current(u.state.doc.toString())
      }),
      EditorView.contentAttributes.of({ 'aria-label': 'Filter expression', spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off' }),
    ]
    const v = new EditorView({ state: EditorState.create({ doc: value, extensions }), parent: host.current! })
    view.current = v
    return () => {
      v.destroy()
      view.current = null
    }
    // The editor is created once; value changes from outside are synced below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Outside changes (the builder, a template) replace the text.
  React.useEffect(() => {
    const v = view.current
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } })
  }, [value])

  React.useEffect(() => {
    view.current?.dispatch({ effects: setError.of(error) })
  }, [error, value])

  React.useEffect(() => {
    const el = view.current?.contentDOM
    if (!el) return
    if (id) el.id = id
    if (aria['aria-describedby']) el.setAttribute('aria-describedby', aria['aria-describedby'])
    else el.removeAttribute('aria-describedby')
    if (aria['aria-invalid']) el.setAttribute('aria-invalid', 'true')
    else el.removeAttribute('aria-invalid')
  }, [id, aria])

  return <div ref={host} data-expression-editor="" className="min-w-0" />
}
