import { useQuery } from '@tanstack/react-query'
import { ChevronDown, CircleAlert, Radio } from 'lucide-react'
import * as React from 'react'
import { Chip } from '@/components/ui/chip'
import { ErrorState, Skeleton } from '@/components/ui/feedback'
import { CodeBlock } from '@/components/ui/code-block'
import { formatDateTime, relativeTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { statusQuery, type PulseStatus, type Rule } from './api'

export type ConnectionState = 'connected' | 'not_connected' | 'disabled'

export function connectionState(s: Pick<PulseStatus, 'enabled' | 'state'>): ConnectionState {
  if (!s.enabled) return 'disabled'
  return s.state === 'connected' ? 'connected' : 'not_connected'
}

const STATE_META: Record<ConnectionState, { label: string; dot: string; text: string }> = {
  connected: { label: 'Connected', dot: 'bg-location', text: 'text-location-fg' },
  not_connected: { label: 'Not connected', dot: 'bg-time', text: 'text-time-fg' },
  disabled: { label: 'Disabled', dot: 'bg-faint', text: 'text-secondary' },
}

const CONFIG = `events:
  pulse:
    enabled: true
    url: tls://pulse.example.net:4222
    creds_file: /run/secrets/orbit.creds
    source: orbit`

/** StatusCard is the connection header: state, server, client, consumers, outbox counts and the last error. */
export function StatusCard({ rules }: { rules: Rule[] | undefined }) {
  const q = useQuery(statusQuery)
  if (q.isPending)
    return (
      <div aria-busy="true" className="rounded-lg border border-subtle bg-surface p-4">
        <Skeleton className="h-5 w-48 rounded-sm" />
        <Skeleton className="mt-3 h-4 w-72 rounded-sm" />
      </div>
    )
  if (q.isError)
    return (
      <div className="rounded-lg border border-subtle bg-surface">
        <ErrorState title="Could not load the Pulse status" error={q.error} onRetry={() => void q.refetch()} className="py-8" />
      </div>
    )
  return <StatusBody s={q.data} rules={rules} />
}

function StatusBody({ s, rules }: { s: PulseStatus; rules: Rule[] | undefined }) {
  const state = connectionState(s)
  const meta = STATE_META[state]
  // Open while there is nothing else to look at; once rules exist it folds to one line.
  const [explainChoice, setExplain] = React.useState<boolean>()
  const explain = explainChoice ?? (rules !== undefined && rules.length === 0)
  const explainId = React.useId()
  const consumers = s.consumers ?? []

  return (
    <section aria-labelledby="pulse-status" className="overflow-hidden rounded-lg border border-subtle bg-surface">
      <div className="flex flex-col gap-3 p-4 md:flex-row md:items-center md:gap-6">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md border border-subtle bg-elevated text-accent-fg">
            <Radio className="size-4" strokeWidth={1.75} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 id="pulse-status" className="flex items-center gap-2 text-section text-primary">
              <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', meta.dot, state === 'connected' && 'shadow-[0_0_0_3px_var(--accent-location-bg)]')} />
              <span data-testid="pulse-state" className={meta.text}>
                {meta.label}
              </span>
            </h2>
            <p className="mt-0.5 truncate text-meta font-normal text-muted">
              {s.server ? <span className="font-mono text-secondary">{s.server}</span> : 'No server configured'}
              {s.client_name && (
                <>
                  <span aria-hidden="true"> · </span>client <span className="font-mono text-secondary">{s.client_name}</span>
                </>
              )}
            </p>
          </div>
        </div>
        <dl className="flex gap-6 pl-12 md:ml-auto md:pl-0">
          <Stat label="Published" value={s.outbox.published} />
          <Stat label="Waiting" value={s.outbox.pending} />
          <Stat label="Failed" value={s.outbox.failed} tone={s.outbox.failed > 0 ? 'urgent' : undefined} />
        </dl>
      </div>

      {s.last_error && (
        <p role="status" className="flex items-start gap-2 border-t border-subtle bg-urgent-soft px-4 py-2.5 text-[13px] leading-5 text-urgent-fg">
          <CircleAlert className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span className="min-w-0 break-words">
            {s.last_error}
            {s.last_error_at && (
              <time dateTime={s.last_error_at} title={formatDateTime(s.last_error_at)} className="ml-2 font-mono text-micro text-muted">
                {relativeTime(s.last_error_at)}
              </time>
            )}
          </span>
        </p>
      )}

      {consumers.length > 0 && (
        <div className="border-t border-subtle px-4 py-3">
          <h3 className="mb-2 text-meta text-muted">Consumers</h3>
          <ul aria-label="Durable consumers" className="flex flex-col gap-2">
            {consumers.map((c) => (
              <li key={c.filter} className="flex flex-col gap-1 rounded-md border border-subtle bg-canvas px-3 py-2 sm:flex-row sm:items-center sm:gap-3">
                <code className="min-w-0 truncate font-mono text-[13px] text-primary">{c.filter}</code>
                <span className="min-w-0 truncate font-mono text-micro text-muted">{c.durable_name}</span>
                <span className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
                  <Chip tone={c.running ? 'location' : 'time'} dot>
                    {c.running ? 'Running' : 'Stopped'}
                  </Chip>
                  {c.pending != null && <Chip>{c.pending} waiting</Chip>}
                  {c.ack_pending != null && c.ack_pending > 0 && <Chip>{c.ack_pending} unacked</Chip>}
                </span>
                {c.error && <p className="text-meta font-normal break-words text-urgent-fg sm:basis-full">{c.error}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {state !== 'connected' && (
        <div className="border-t border-subtle">
          <button
            type="button"
            aria-expanded={explain}
            aria-controls={explainId}
            onClick={() => setExplain(!explain)}
            className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-[13px] text-secondary hover:text-primary focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none focus-visible:ring-inset"
          >
            <span className="min-w-0 flex-1">
              {state === 'disabled' ? 'Pulse is off on this server.' : 'Orbit cannot reach Pulse.'} Rules can still be written and tried with a dry run; nothing is consumed until it connects.
            </span>
            <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform duration-150', explain && 'rotate-180')} strokeWidth={1.75} aria-hidden="true" />
            <span className="sr-only">How to connect</span>
          </button>
          {explain && <Explainer id={explainId} rules={rules} />}
        </div>
      )}
    </section>
  )
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'urgent' }) {
  return (
    <div className="flex flex-col md:text-right">
      <dt className="text-micro text-muted">{label}</dt>
      <dd className={cn('font-mono text-[15px] leading-6 tabular', tone === 'urgent' ? 'text-urgent-fg' : 'text-primary')}>{value}</dd>
    </div>
  )
}

/** Explainer: the config keys and the client grants (docs/guides/pulse.md), with the durable names of your own rules. */
function Explainer({ id, rules }: { id: string; rules: Rule[] | undefined }) {
  const subjects = [...new Map((rules ?? []).map((r) => [r.subject, r.durable_name])).entries()]
  return (
    <div id={id} className="grid gap-4 px-4 pb-4 lg:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-2">
        <p className="text-[13px] leading-5 text-muted">
          Set these keys in <code className="font-mono text-secondary">orbit.yaml</code> (or the matching <code className="font-mono text-secondary">ORBIT_EVENTS_PULSE_*</code> variables) and restart.
        </p>
        <CodeBlock caption="orbit.yaml" code={CONFIG} copyLabel="Copy config" />
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <p className="text-[13px] leading-5 text-muted">
          The client in pulsed needs these grants. The creds must carry the client id tag <code className="font-mono text-secondary">pulse-client:&lt;id&gt;</code>.
        </p>
        <ul aria-label="Grants the Pulse client needs" className="divide-y divide-subtle overflow-hidden rounded-md border border-subtle bg-canvas">
          <Grant kind="publish" subject="evt.orbit.>" why="Orbit's own events" />
          {subjects.length === 0 ? (
            <Grant kind="durable" subject="each rule subject" name="orbit-rules-<hash>" why="One durable consumer per subject" />
          ) : (
            subjects.map(([subject, name]) => <Grant key={subject} kind="durable" subject={subject} name={name} why="Your rule's consumer" />)
          )}
        </ul>
      </div>
    </div>
  )
}

function Grant({ kind, subject, name, why }: { kind: string; subject: string; name?: string; why: string }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
      <Chip tone={kind === 'publish' ? 'primary' : 'mcp'}>{kind}</Chip>
      <code className="min-w-0 truncate font-mono text-[12px] text-primary">{subject}</code>
      {name && <code className="min-w-0 truncate font-mono text-[12px] text-muted select-all">{name}</code>}
      <span className="text-micro text-muted sm:ml-auto">{why}</span>
    </li>
  )
}
