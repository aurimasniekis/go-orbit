import { useQuery } from '@tanstack/react-query'
import { FlaskConical } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { ErrorState, Skeleton } from '@/components/ui/feedback'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { CodeBlock } from '@/components/ui/code-block'
import { ItemTitle } from '@/features/webhooks/ItemTitle'
import { formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { eventQuery, type Outcome, type Rule } from './api'
import { OutcomeChip } from './OutcomeChip'
import { prettyPayload } from './pasted'

interface EventSheetProps {
  id: string | undefined
  rules: Rule[]
  onClose: () => void
  onOpenRule: (ruleId: string) => void
  /** Open the rule editor with this event in the dry run. */
  onTry: (eventId: string, ruleId: string | undefined) => void
}

/** EventSheet is one received event: what happened, the error, and the payload as stored. */
export function EventSheet({ id, rules, onClose, onOpenRule, onTry }: EventSheetProps) {
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent title="Event" description={id ? <span className="font-mono text-[12px]">{id}</span> : undefined} width={560} bodyClassName="pt-1">
        {id && <Body key={id} id={id} rules={rules} onOpenRule={onOpenRule} onTry={onTry} />}
      </SheetContent>
    </Sheet>
  )
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-2 sm:flex-row sm:gap-4">
      <dt className="w-28 shrink-0 text-meta text-muted">{label}</dt>
      <dd className="min-w-0 text-[13px] leading-5 break-words text-primary">{children}</dd>
    </div>
  )
}

const mono = 'font-mono text-[12px]'

function Body({ id, rules, onOpenRule, onTry }: Omit<EventSheetProps, 'id' | 'onClose'> & { id: string }) {
  const q = useQuery(eventQuery(id))
  if (q.isPending)
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-20 rounded-md" />
        <Skeleton className="h-40 rounded-md" />
      </div>
    )
  if (q.isError) return <ErrorState title="Could not load this event" error={q.error} onRetry={() => void q.refetch()} className="py-10" />
  const d = q.data
  const rule = rules.find((r) => r.id === d.rule_id)
  const payload = prettyPayload(d.payload)
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <OutcomeChip outcome={d.outcome as Outcome} />
        {d.action && <span className="text-[13px] text-secondary">Item {d.action}</span>}
      </div>
      <dl className="divide-y divide-subtle">
        <Fact label="Subject">
          <span className={mono}>{d.subject}</span>
        </Fact>
        <Fact label="Type">
          <span className={mono}>{d.type || '—'}</span>
        </Fact>
        <Fact label="Source">
          <span className={mono}>{d.source || '—'}</span>
        </Fact>
        <Fact label="Rule">
          {rule ? (
            <button type="button" onClick={() => onOpenRule(rule.id)} className="min-h-6 rounded-sm text-left text-accent-fg hover:underline pointer-coarse:min-h-11">
              {rule.name}
            </button>
          ) : (
            <span className="text-muted">Deleted rule</span>
          )}
        </Fact>
        {d.item_id && (
          <Fact label="Item">
            <ItemTitle itemId={d.item_id} />
          </Fact>
        )}
        <Fact label="Event id">
          <span className={mono}>{d.event_id}</span>
        </Fact>
        <Fact label="Event time">
          <span className={mono}>{formatDateTime(d.event_time)}</span>
        </Fact>
        <Fact label="Received">
          <span className={mono}>{formatDateTime(d.received_at)}</span>
        </Fact>
      </dl>

      {d.error && (
        <section aria-labelledby="pev-error" className="flex flex-col gap-1.5">
          <h3 id="pev-error" className="text-section text-primary">
            {d.outcome === 'error' ? 'Error' : 'Reason'}
          </h3>
          <p role="note" className={cn('rounded-md border px-3 py-2 font-mono text-[12px] leading-5 break-words', d.outcome === 'error' ? 'border-urgent/30 bg-urgent-soft text-urgent-fg' : 'border-subtle bg-canvas text-secondary')}>
            {d.error}
          </p>
        </section>
      )}

      <section aria-labelledby="pev-payload" className="flex flex-col gap-2">
        <h3 id="pev-payload" className="text-section text-primary">
          Payload
        </h3>
        {d.payload ? (
          <>
            <CodeBlock caption={payload.json ? 'JSON' : 'Text'} code={payload.text} copyLabel="Copy payload" />
            {d.payload_truncated && <p className="text-meta font-normal text-time-fg">Truncated to events.pulse.log_payload_bytes; a dry run with it may differ from the real event.</p>}
          </>
        ) : (
          <p className="text-[13px] text-muted">No payload was kept (events.pulse.log_payload_bytes is 0, or the event had none).</p>
        )}
      </section>

      <div className="flex flex-col gap-2 border-t border-subtle pt-4">
        <Button variant="primary" size="lg" className="self-start max-sm:w-full" onClick={() => onTry(d.id, rule?.id)}>
          <FlaskConical aria-hidden="true" /> Use in dry run
        </Button>
        <p className="text-meta font-normal text-muted">{rule ? `Opens ${rule.name} with this event loaded, so you can change the rule and see the effect.` : 'Opens a new rule with this event loaded.'}</p>
      </div>
    </div>
  )
}
