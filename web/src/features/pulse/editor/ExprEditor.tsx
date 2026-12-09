import * as React from 'react'
import { Compartment, EditorSelection } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { cn } from '@/lib/utils'
import { exprAttributes, exprExtensions, setErrorAt, type ExprCompletionDeps } from './expr-lang'

export interface ExprEditorProps {
  value: string
  onChange: (v: string) => void
  multiline?: boolean
  placeholder?: string
  /** Accessible name (or use labelledBy). */
  ariaLabel?: string
  labelledBy?: string
  describedBy?: string
  invalid?: boolean
  /** UTF-16 offset of the character to mark; undefined clears the mark. */
  errorAt?: number
  completions: ExprCompletionDeps
  className?: string
  disabled?: boolean
}

/**
 * ExprEditor is a CodeMirror editor for one rule expression, styled like an
 * input. `value` is the source of truth: outside changes (a template, a
 * reload) are dispatched into the editor, typing calls onChange.
 */
export function ExprEditor({ value, onChange, multiline = false, placeholder, ariaLabel, labelledBy, describedBy, invalid, errorAt, completions, className, disabled }: ExprEditorProps) {
  const host = React.useRef<HTMLDivElement>(null)
  const view = React.useRef<EditorView | null>(null)
  const attrs = React.useRef(new Compartment())
  const editable = React.useRef(new Compartment())
  const live = React.useRef({ onChange, completions })
  React.useEffect(() => {
    live.current = { onChange, completions }
  })

  React.useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      doc: value,
      extensions: [
        exprExtensions({
          multiline,
          placeholderText: placeholder,
          completions: { payload: () => live.current.completions.payload() },
          onChange: (t) => live.current.onChange(t),
        }),
        attrs.current.of(exprAttributes({ multiline, ariaLabel, labelledBy, describedBy, invalid })),
        editable.current.of(EditorView.editable.of(!disabled)),
      ],
    })
    view.current = v
    return () => {
      v.destroy()
      view.current = null
    }
    // Created once; later prop changes are dispatched below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  React.useEffect(() => {
    const v = view.current
    if (!v) return
    const cur = v.state.doc.toString()
    if (cur === value) return
    const head = Math.min(v.state.selection.main.head, value.length)
    v.dispatch({ changes: { from: 0, to: cur.length, insert: value }, selection: EditorSelection.cursor(head) })
  }, [value])

  React.useEffect(() => {
    view.current?.dispatch({ effects: attrs.current.reconfigure(exprAttributes({ multiline, ariaLabel, labelledBy, describedBy, invalid })) })
  }, [multiline, ariaLabel, labelledBy, describedBy, invalid])

  React.useEffect(() => {
    view.current?.dispatch({ effects: editable.current.reconfigure(EditorView.editable.of(!disabled)) })
  }, [disabled])

  React.useEffect(() => {
    view.current?.dispatch({ effects: setErrorAt.of(errorAt ?? null) })
  }, [errorAt, value])

  return (
    // A click on the padding focuses the editor; the editor itself is the keyboard path.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div
      ref={host}
      data-invalid={invalid || undefined}
      onClick={(e) => {
        if (e.target === e.currentTarget) view.current?.focus()
      }}
      className={cn(
        'w-full min-w-0 cursor-text rounded-md border border-default bg-canvas px-2.5 py-1.5 transition-[border-color,box-shadow] duration-150 ease-orbit',
        'hover:border-strong focus-within:border-accent focus-within:ring-[3px] focus-within:ring-accent/25',
        'data-[invalid]:border-urgent/70 data-[invalid]:focus-within:ring-urgent/25',
        'pointer-coarse:py-[11px] pointer-coarse:[&_.cm-content]:text-[16px] pointer-coarse:[&_.cm-scroller]:leading-[20px]',
        multiline ? '[&_.cm-content]:min-h-[60px] [&_.cm-editor]:max-h-[240px] [&_.cm-scroller]:overflow-y-auto' : 'min-h-8',
        disabled && 'pointer-events-none opacity-50',
        className,
      )}
    />
  )
}
