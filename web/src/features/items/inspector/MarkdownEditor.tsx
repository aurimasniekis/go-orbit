import * as React from 'react'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap, placeholder as cmPlaceholder } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'

/** Theme from tokens only: the editor sits on the inspector surface and reads like the preview. */
const theme = EditorView.theme(
  {
    '&': { color: 'var(--text-primary)', backgroundColor: 'transparent', fontSize: '14px' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'inherit', lineHeight: '22px', overflow: 'visible' },
    '.cm-content': { padding: '0', caretColor: 'var(--accent-primary-fg)', minHeight: '66px' },
    '.cm-line': { padding: '0' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent-primary-fg)', borderLeftWidth: '1.5px' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: 'var(--accent-primary-bg)',
    },
    '.cm-placeholder': { color: 'var(--text-muted)' },
  },
  { dark: true },
)

const highlight = HighlightStyle.define([
  { tag: t.heading1, fontWeight: '600', fontSize: '17px' },
  { tag: [t.heading2, t.heading3, t.heading4, t.heading5, t.heading6], fontWeight: '600' },
  { tag: t.strong, fontWeight: '600' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: [t.link, t.url], color: 'var(--accent-primary-fg)' },
  { tag: t.monospace, fontFamily: 'var(--font-mono, ui-monospace, monospace)', fontSize: '13px', color: 'var(--accent-mcp-fg)' },
  { tag: t.quote, color: 'var(--text-secondary)' },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: 'var(--text-muted)' },
  { tag: t.list, color: 'var(--text-secondary)' },
])

export interface MarkdownEditorProps {
  value: string
  onChange: (text: string) => void
  onBlur?: () => void
  /** Accessible name of the editor. */
  label: string
  placeholder?: string
  autoFocus?: boolean
}

/**
 * MarkdownEditor is the inspector's body editor (CodeMirror 6, Markdown
 * mode, history, Tab indents). Controlled loosely: outside changes replace
 * the document only while the editor does not have focus.
 */
export default function MarkdownEditor({ value, onChange, onBlur, label, placeholder, autoFocus }: MarkdownEditorProps) {
  const host = React.useRef<HTMLDivElement>(null)
  const view = React.useRef<EditorView | null>(null)
  const cb = React.useRef({ onChange, onBlur })
  React.useEffect(() => {
    cb.current = { onChange, onBlur }
  })

  React.useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          markdown({ base: markdownLanguage }),
          syntaxHighlighting(highlight),
          EditorView.lineWrapping,
          theme,
          cmPlaceholder(placeholder ?? ''),
          EditorView.contentAttributes.of({ 'aria-label': label, 'aria-multiline': 'true', spellcheck: 'true', autocapitalize: 'sentences' }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) cb.current.onChange(u.state.doc.toString())
            if (u.focusChanged && !u.view.hasFocus) cb.current.onBlur?.()
          }),
        ],
      }),
    })
    view.current = v
    if (autoFocus) {
      v.focus()
      v.dispatch({ selection: { anchor: v.state.doc.length } })
    }
    return () => {
      v.destroy()
      view.current = null
    }
    // The editor is created once; later value changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  React.useEffect(() => {
    const v = view.current
    if (!v || v.hasFocus) return
    const cur = v.state.doc.toString()
    if (cur !== value) v.dispatch({ changes: { from: 0, to: cur.length, insert: value } })
  }, [value])

  return <div ref={host} className="min-h-[66px] [&_.cm-content]:pointer-coarse:text-[16px]" />
}
