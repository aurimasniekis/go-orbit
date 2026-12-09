import { CircleCheck, LoaderCircle } from 'lucide-react'
import * as React from 'react'
import { Textarea } from '@/components/ui/input'
import { Field } from '@/components/ui/field'
import { ApiError } from '@/lib/api/client'
import { validateFilter } from './api'
import { splitAtPosition } from './filter'

export type FilterCheckState = { state: 'idle' } | { state: 'checking' } | { state: 'ok' } | { state: 'error'; message: string; position?: number } | { state: 'unavailable' }

/** useFilterCheck validates `expr` with POST /filters/validate shortly after typing stops. An empty expression is valid (it matches every item). */
export function useFilterCheck(expr: string, delayMs = 350): FilterCheckState {
  const [res, setRes] = React.useState<{ expr: string; v: FilterCheckState }>({ expr: '', v: { state: 'idle' } })
  React.useEffect(() => {
    if (!expr.trim()) return
    const ctl = new AbortController()
    const t = setTimeout(() => {
      validateFilter(expr, ctl.signal).then(
        (r) => setRes({ expr, v: r.ok ? { state: 'ok' } : { state: 'error', message: r.message || 'This filter is not valid.', position: r.position } }),
        (e) => {
          if ((e as Error).name === 'AbortError') return
          // An invalid filter may come back as 422 with a position; anything else must not block saving.
          const d = e instanceof ApiError ? (e.details as { position?: number } | undefined) : undefined
          setRes({ expr, v: e instanceof ApiError && e.status === 422 ? { state: 'error', message: e.message, position: d?.position } : { state: 'unavailable' } })
        },
      )
    }, delayMs)
    return () => {
      clearTimeout(t)
      ctl.abort()
    }
  }, [expr, delayMs])
  if (!expr.trim()) return { state: 'idle' }
  return res.expr === expr ? res.v : { state: 'checking' }
}

/** FilterField is the optional `when` expression with an inline verdict; an error marks its position in the text. */
export function FilterField({ value, onChange, check, disabled }: { value: string; onChange: (v: string) => void; check: FilterCheckState; disabled?: boolean }) {
  const err = check.state === 'error' ? check : undefined
  const at = err?.position != null ? splitAtPosition(value, err.position) : undefined
  return (
    <Field label="Only when (optional)" hint="Leave empty to send every mentioned item. Same language as saved views, for example labels.room != nil.">
      {(p) => (
        <>
          <Textarea
            {...p}
            mono
            minRows={2}
            maxRows={6}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            placeholder='labels.room != nil && status != "done"'
            value={value}
            disabled={disabled}
            aria-invalid={err ? true : undefined}
            aria-describedby={err ? `${p.id}-verdict` : p['aria-describedby']}
            onChange={(e) => onChange(e.target.value)}
          />
          <div id={`${p.id}-verdict`} aria-live="polite" className="min-h-5 text-meta font-normal">
            {check.state === 'checking' && (
              <span className="inline-flex items-center gap-1.5 text-muted">
                <LoaderCircle className="size-3.5 animate-spin" strokeWidth={1.75} aria-hidden="true" /> Checking…
              </span>
            )}
            {check.state === 'ok' && (
              <span className="inline-flex items-center gap-1.5 text-location-fg">
                <CircleCheck className="size-3.5" strokeWidth={1.75} aria-hidden="true" /> Valid filter
              </span>
            )}
            {err && (
              <span className="flex flex-col gap-1.5 text-urgent-fg">
                {at && (
                  <code className="block overflow-x-auto rounded-sm bg-urgent-soft px-2 py-1 font-mono text-[12px] whitespace-pre text-secondary" aria-hidden="true">
                    {at.before}
                    <mark className="rounded-xs bg-urgent/30 text-primary underline decoration-urgent decoration-2 underline-offset-2">{at.at || ' '}</mark>
                    {at.after}
                  </code>
                )}
                <span role="alert">
                  {err.message}
                  {err.position != null && <span className="text-muted"> (at character {err.position + 1})</span>}
                </span>
              </span>
            )}
          </div>
        </>
      )}
    </Field>
  )
}
