import * as React from 'react'
import type { ExprProblem } from '../draft'
import { splitAt } from '../errors'
import { ExprEditor, type ExprEditorProps } from './ExprEditor'

/** ExprError shows an expression problem: the message, the character it points at, and that spot in context. */
export function ExprErrorText({ id, problem, text }: { id?: string; problem: ExprProblem; text: string }) {
  const at = problem.position != null && text ? splitAt(text, problem.position) : undefined
  // Show a window around the position so long expressions stay readable.
  const before = at ? (at.before.length > 40 ? '…' + at.before.slice(-40) : at.before) : ''
  const after = at ? (at.after.length > 30 ? at.after.slice(0, 30) + '…' : at.after) : ''
  return (
    <div id={id} className="flex min-w-0 flex-col gap-1 text-meta font-normal text-urgent-fg">
      {at && (
        <code className="block overflow-x-auto rounded-sm bg-urgent-soft px-2 py-1 font-mono text-[12px] whitespace-pre text-secondary" aria-hidden="true">
          {before}
          <mark className="rounded-xs bg-urgent/30 text-primary underline decoration-urgent decoration-2 underline-offset-2">{at.at || ' '}</mark>
          {after}
        </code>
      )}
      <span role="alert" data-testid="expr-error">
        {problem.message}
        {problem.position != null && <span className="text-muted"> (at character {problem.position + 1})</span>}
      </span>
    </div>
  )
}

interface ExprFieldProps extends Omit<ExprEditorProps, 'labelledBy' | 'describedBy' | 'invalid' | 'errorAt'> {
  label: React.ReactNode
  hint?: React.ReactNode
  error?: ExprProblem
  aside?: React.ReactNode
  className?: string
}

/** ExprField is a labelled expression editor with its hint or error. */
export function ExprField({ label, hint, error, aside, className, ...editor }: ExprFieldProps) {
  const id = React.useId()
  return (
    <div className={className}>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span id={`${id}-l`} className="text-meta text-secondary">
          {label}
        </span>
        {aside}
      </div>
      <ExprEditor {...editor} labelledBy={`${id}-l`} describedBy={error ? `${id}-e` : hint ? `${id}-h` : undefined} invalid={!!error} errorAt={error?.position} />
      {error ? (
        <div className="mt-1.5">
          <ExprErrorText id={`${id}-e`} problem={error} text={editor.value} />
        </div>
      ) : (
        hint && (
          <p id={`${id}-h`} className="mt-1.5 text-meta font-normal text-muted">
            {hint}
          </p>
        )
      )}
    </div>
  )
}
