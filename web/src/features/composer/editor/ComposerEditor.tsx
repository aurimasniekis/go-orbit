import * as React from 'react'
import { EditorSelection } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { cn } from '@/lib/utils'
import { draftStore, setDraftText, setKindChoice } from '../state'
import { composerExtensions, kindChoice, refreshMarks, type ComposerContext, type CompletionDeps } from './extensions'

export interface ComposerEditorProps {
  context: ComposerContext
  completions: CompletionDeps
  /** Returns true when the key press was handled. */
  onSubmit: (keepOpen: boolean) => boolean
  onFiles: (files: File[]) => void
  /** Changes whenever the marks need recomputing (label keys, dismissed dates). */
  marksVersion: string
  describedBy?: string
  autoFocus?: boolean
  className?: string
  onView?: (view: EditorView | null) => void
}

/**
 * ComposerEditor hosts CodeMirror. The draft text in state.ts is the source
 * of truth: typing writes to it, and outside changes (chip removal, a reset
 * after create, a prefill) are dispatched into the editor so undo still works.
 */
export function ComposerEditor({ context, completions, onSubmit, onFiles, marksVersion, describedBy, autoFocus, className, onView }: ComposerEditorProps) {
  const host = React.useRef<HTMLDivElement>(null)
  const view = React.useRef<EditorView | null>(null)
  // Callbacks change on every render; the editor keeps calling the latest.
  const live = React.useRef({ context, completions, onSubmit, onFiles, onView })
  React.useEffect(() => {
    live.current = { context, completions, onSubmit, onFiles, onView }
  })

  React.useEffect(() => {
    const text = draftStore.state.text
    const v = new EditorView({
      parent: host.current!,
      doc: text,
      selection: EditorSelection.cursor(text.length),
      extensions: [
        composerExtensions({
          context: {
            labelKeys: () => live.current.context.labelKeys(),
            dismissedDates: () => live.current.context.dismissedDates(),
            now: () => live.current.context.now(),
            repeats: () => live.current.context.repeats?.() ?? true,
          },
          completions: {
            labelKeys: () => live.current.completions.labelKeys(),
            tags: (p, s) => live.current.completions.tags(p, s),
            mentions: (p, s) => live.current.completions.mentions(p, s),
          },
          onSubmit: (keep) => live.current.onSubmit(keep),
          onFiles: (f) => live.current.onFiles(f),
          describedBy,
        }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) setDraftText(u.state.doc.toString())
          // After the text: the store must not be seen with the old text, or it would be written back.
          for (const tr of u.transactions) for (const e of tr.effects) if (e.is(kindChoice)) setKindChoice(e.value.to)
        }),
      ],
    })
    view.current = v
    live.current.onView?.(v)
    if (autoFocus) requestAnimationFrame(() => v.focus())
    const sub = draftStore.subscribe((s) => {
      const cur = v.state.doc.toString()
      if (s.text === cur) return
      v.dispatch({ changes: { from: 0, to: cur.length, insert: s.text }, selection: EditorSelection.cursor(s.text.length), scrollIntoView: true })
    })
    return () => {
      sub.unsubscribe()
      live.current.onView?.(null)
      v.destroy()
      view.current = null
    }
    // The editor is created once; props reach it through `live`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  React.useEffect(() => {
    view.current?.dispatch({ effects: refreshMarks.of(null) })
  }, [marksVersion])

  return (
    <div
      ref={host}
      className={cn('min-w-0 [&_.cm-editor]:max-h-[min(46vh,420px)] pointer-coarse:[&_.cm-content]:text-[16px] pointer-coarse:[&_.cm-title-line]:text-[17px]', className)}
    />
  )
}
