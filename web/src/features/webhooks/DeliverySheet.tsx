import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { RefreshCw, RotateCw } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { ErrorState, Skeleton } from '@/components/ui/feedback'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { CodeBlock } from '@/components/ui/code-block'
import { headerLines, prettyBody } from '@/features/people/BotActions'
import { peopleQuery } from '@/features/people/api'
import { announce } from '@/lib/announce'
import { errorMessage } from '@/lib/api/client'
import { formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { deliveryKeys, deliveryQuery, redeliver, type DeliveryDetail } from './api'
import { DeliveryStatusChip } from './DeliveryStatusChip'
import { ItemTitle } from './ItemTitle'
import { deliveryState } from './status'

/** DeliverySheet is the detail of one delivery: timeline of attempts, exact request, response, error and Redeliver. */
export function DeliverySheet({ id, onClose, onOpen }: { id: string | undefined; onClose: () => void; onOpen: (id: string) => void }) {
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent title="Delivery" description={id ? <span className="font-mono text-[12px]">{id}</span> : undefined} width={520} bodyClassName="pt-1">
        {id && <DeliveryBody key={id} id={id} onOpen={onOpen} />}
      </SheetContent>
    </Sheet>
  )
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-2 sm:flex-row sm:gap-4">
      <dt className="w-32 shrink-0 text-meta text-muted">{label}</dt>
      <dd className="min-w-0 text-[13px] leading-5 break-words text-primary">{children}</dd>
    </div>
  )
}

const mono = 'font-mono text-[12px]'

function DeliveryBody({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
  const qc = useQueryClient()
  // While a delivery is waiting, look again every few seconds so its first attempt shows up.
  const q = useQuery({ ...deliveryQuery(id), refetchInterval: (query) => (query.state.data && query.state.data.status !== 'delivered' && query.state.data.status !== 'dead' ? 5000 : false) })
  const people = useQuery(peopleQuery)
  const [busy, setBusy] = React.useState(false)
  const d = q.data

  if (q.isPending)
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-20 rounded-md" />
        <Skeleton className="h-40 rounded-md" />
      </div>
    )
  if (q.isError) return <ErrorState title="Could not load this delivery" error={q.error} onRetry={() => void q.refetch()} className="py-10" />
  if (!d) return null

  const bot = people.data?.find((p) => p.id === d.person_id)
  // Redeliver is refused (409) while the bot is disabled, so say why instead of failing.
  const blocked = bot && bot.webhook && !bot.webhook.enabled ? `@${d.handle} is disabled, so Orbit cannot send. Turn it on in People & bots first.` : undefined

  const run = async () => {
    setBusy(true)
    try {
      const r = await redeliver(d.id)
      await qc.invalidateQueries({ queryKey: deliveryKeys.all })
      announce('Queued a redelivery.', 'success')
      onOpen(r.id)
    } catch (e) {
      announce(errorMessage(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <DeliveryStatusChip delivery={d} />
        <Button size="md" className="ml-auto pointer-coarse:h-11" onClick={() => void q.refetch()} disabled={q.isFetching} aria-label="Refresh delivery">
          <RefreshCw aria-hidden="true" className={q.isFetching ? 'animate-spin' : undefined} /> Refresh
        </Button>
      </div>

      <dl className="divide-y divide-subtle">
        <Fact label="Bot">
          <Link to="/people" search={{ person: d.person_id }} className="text-accent-fg hover:underline">
            {d.display_name && d.display_name !== (d.person_handle || d.handle) && <span className="mr-1.5">{d.display_name}</span>}
            <span className={mono}>@{d.person_handle || d.handle}</span>
          </Link>
        </Fact>
        <Fact label="Item">
          <ItemTitle itemId={d.item_id} title={d.item_title} />
        </Fact>
        <Fact label="Event">
          <span className={mono}>{d.event_type}</span>
        </Fact>
        <Fact label="Event id">
          <span className={mono}>{d.event_id}</span>
        </Fact>
        <Fact label="Attempts">
          <span className={mono}>
            {d.attempts} of {d.max_attempts}
          </span>
        </Fact>
        <Fact label="Response">
          <span className={mono}>
            {d.response_status ?? '—'}
            {d.latency_ms != null && ` · ${d.latency_ms} ms`}
          </span>
        </Fact>
        <Fact label="Created">
          <span className={mono}>{formatDateTime(d.created_at)}</span>
        </Fact>
        {d.next_attempt_at && (
          <Fact label="Next attempt">
            <span className={mono}>{formatDateTime(d.next_attempt_at)}</span>
          </Fact>
        )}
        {d.delivered_at && (
          <Fact label="Delivered">
            <span className={mono}>{formatDateTime(d.delivered_at)}</span>
          </Fact>
        )}
        {d.redelivery_of && (
          <Fact label="Redelivery of">
            <button type="button" onClick={() => onOpen(d.redelivery_of!)} className={cn(mono, 'min-h-6 rounded-sm text-accent-fg hover:underline pointer-coarse:min-h-11')}>
              {d.redelivery_of}
            </button>
          </Fact>
        )}
      </dl>

      {d.error && (
        <section aria-labelledby="dl-error" className="flex flex-col gap-1.5">
          <h3 id="dl-error" className="text-section text-primary">
            Error
          </h3>
          <p role="note" className="rounded-md border border-urgent/30 bg-urgent-soft px-3 py-2 font-mono text-[12px] leading-5 break-words text-urgent-fg">
            {d.error}
          </p>
        </section>
      )}

      <Timeline d={d} />

      <section aria-labelledby="dl-request" className="flex flex-col gap-2">
        <h3 id="dl-request" className="text-section text-primary">
          Request
        </h3>
        <p className="text-meta font-normal text-muted">
          Exactly what Orbit sent, minus Orbit-Signature. The body is formatted for reading; the bytes on the wire are compact.
        </p>
        <CodeBlock caption={`${d.request.method} · headers`} code={headerLines(d.request.headers)} copyLabel="Copy request headers" />
        <CodeBlock caption="Body · JSON" code={prettyBody(d.request.body)} copyLabel="Copy request body" />
      </section>

      <section aria-labelledby="dl-response" className="flex flex-col gap-2">
        <h3 id="dl-response" className="text-section text-primary">
          Response
        </h3>
        {d.response_status == null && !d.response_body ? (
          <p className="text-[13px] text-muted">No response arrived{d.attempts === 0 ? ' yet: the first attempt has not run.' : '.'}</p>
        ) : (
          <>
            <p className="text-[13px] text-secondary">
              Status <span className={mono}>{d.response_status ?? '—'}</span>
              {d.response_body.length >= 4096 && <span className="text-muted"> · body truncated to the first 4 KiB</span>}
            </p>
            {d.response_body && <CodeBlock caption="Response body" code={d.response_body} copyLabel="Copy response body" />}
          </>
        )}
      </section>

      <div className="flex flex-col gap-2 border-t border-subtle pt-4">
        <Button variant="primary" size="lg" onClick={() => void run()} disabled={!!blocked || busy} aria-describedby={blocked ? 'redeliver-why' : undefined} className="self-start max-sm:w-full">
          <RotateCw aria-hidden="true" /> {busy ? 'Queuing…' : 'Redeliver'}
        </Button>
        <p id="redeliver-why" className="text-meta font-normal text-muted">
          {blocked ?? (deliveryState(d) === 'delivered' ? 'Queues the same body again with the same event id. Your receiver should ignore duplicates.' : 'Queues the same body again with the same event id.')}
          {blocked && (
            <>
              {' '}
              <Link to="/people" search={{ person: d.person_id }} className="text-accent-fg hover:underline">
                Open @{d.handle}
              </Link>
            </>
          )}
        </p>
      </div>
    </div>
  )
}

function Timeline({ d }: { d: DeliveryDetail }) {
  const log = [...d.attempt_log].reverse() // newest first
  return (
    <section aria-labelledby="dl-timeline" className="flex flex-col gap-2">
      <h3 id="dl-timeline" className="text-section text-primary">
        Attempts
      </h3>
      {log.length === 0 ? (
        <p className="text-[13px] text-muted">No attempts yet.{d.next_attempt_at && ` The first one runs at ${formatDateTime(d.next_attempt_at)}.`}</p>
      ) : (
        <ol aria-label="Attempt timeline, newest first" className="flex flex-col">
          {log.map((a, i) => {
            const ok = a.status != null && a.status >= 200 && a.status < 300
            return (
              <li key={`${a.at}-${i}`} className="relative flex gap-3 pb-4 last:pb-0">
                {i < log.length - 1 && <span aria-hidden="true" className="absolute top-3 bottom-0 left-[5px] w-px bg-default" />}
                <span aria-hidden="true" className={cn('relative mt-1.5 size-[11px] shrink-0 rounded-full border-2 border-surface', ok ? 'bg-location' : 'bg-urgent')} />
                <div className="min-w-0 text-[13px] leading-5">
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-medium text-primary">{ok ? 'Accepted' : 'Failed'}</span>
                    <span className={cn(mono, 'text-secondary')}>
                      {a.status != null ? `HTTP ${a.status}` : 'no response'} · {a.latency_ms} ms
                    </span>
                  </p>
                  <time dateTime={a.at} className={cn(mono, 'text-muted')}>
                    {formatDateTime(a.at)}
                  </time>
                  {a.error && <p className="mt-0.5 font-mono text-[12px] break-words text-urgent-fg">{a.error}</p>}
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
