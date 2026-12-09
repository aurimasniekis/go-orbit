import { useQuery } from '@tanstack/react-query'
import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table'
import { ArrowUp, Pause, Play, Radio } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ItemTitle } from '@/features/webhooks/ItemTitle'
import { announce } from '@/lib/announce'
import { errorMessage } from '@/lib/api/client'
import { formatDateTime } from '@/lib/format'
import { useMediaQuery } from '@/lib/platform'
import { cn } from '@/lib/utils'
import { useWatchState } from '@/lib/watch'
import { headQuery, listEvents, type EventFilter, type LogEntry, type Outcome, type Rule } from './api'
import { OutcomeChip, OUTCOMES } from './OutcomeChip'
import { initialStream, pendingLabel, streamReducer } from './stream'

const ALL_RULES = '__all__'

/** streamTime: the time of day for today's events, else the date as well (24-hour). */
export function streamTime(iso: string, now = new Date()): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const hms = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
  return d.toDateString() === now.toDateString() ? hms : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${hms.slice(0, 5)}`
}

interface EventStreamProps {
  filter: EventFilter
  setFilter: (f: Partial<EventFilter>) => void
  rules: Rule[]
  selectedId?: string
  onOpen: (id: string) => void
  /** Pulse is not consuming (disabled or not connected). */
  idle: boolean
}

/** EventStream is the event log as a live list: new rows arrive through the change feed; Pause holds them back. */
export function EventStream({ filter, setFilter, rules, selectedId, onOpen, idle }: EventStreamProps) {
  const id = React.useId()
  return (
    <section id="pulse-events" aria-labelledby={id} className="flex scroll-mt-6 flex-col gap-3">
      <h2 id={id} className="text-section text-primary">
        Event stream
      </h2>
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div role="group" aria-label="Filter by outcome" className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:overflow-visible md:px-0">
          {[{ id: '' as const, label: 'All' }, ...OUTCOMES].map((o) => (
            <button
              key={o.id || 'all'}
              type="button"
              aria-pressed={filter.outcome === o.id}
              onClick={() => setFilter({ outcome: o.id })}
              className={cn(
                'inline-flex h-8 shrink-0 items-center rounded-md border px-3 text-meta whitespace-nowrap transition-colors duration-150 ease-orbit pointer-coarse:h-11',
                'focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none',
                filter.outcome === o.id ? 'border-accent/40 bg-accent-soft text-accent-fg' : 'border-default bg-surface text-secondary hover:border-strong hover:text-primary',
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
        <Select value={filter.ruleId || ALL_RULES} onValueChange={(v) => setFilter({ ruleId: v === ALL_RULES ? '' : v })}>
          <SelectTrigger aria-label="Rule" className="md:w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_RULES}>All rules</SelectItem>
            {rules.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.name}
              </SelectItem>
            ))}
            {filter.ruleId && !rules.some((r) => r.id === filter.ruleId) && <SelectItem value={filter.ruleId}>Deleted rule</SelectItem>}
          </SelectContent>
        </Select>
      </div>
      <StreamList key={`${filter.ruleId}|${filter.outcome}`} filter={filter} rules={rules} selectedId={selectedId} onOpen={onOpen} idle={idle} onClear={() => setFilter({ ruleId: '', outcome: '' })} />
    </section>
  )
}

function StreamList({ filter, rules, selectedId, onOpen, idle, onClear }: Omit<EventStreamProps, 'setFilter'> & { onClear: () => void }) {
  const head = useQuery({ ...headQuery(filter), refetchOnWindowFocus: 'always' })
  const [s, dispatch] = React.useReducer(streamReducer, initialStream)
  const [loadingOlder, setLoadingOlder] = React.useState(false)
  const phone = useMediaQuery('(max-width: 767.98px)')
  const watch = useWatchState()
  const names = React.useMemo(() => new Map(rules.map((r) => [r.id, r.name])), [rules])

  React.useEffect(() => {
    if (head.data) dispatch({ type: 'head', items: head.data.items, nextCursor: head.data.next_cursor })
  }, [head.data])

  const older = async () => {
    if (!s.cursor) return
    setLoadingOlder(true)
    try {
      const p = await listEvents(filter, { cursor: s.cursor })
      dispatch({ type: 'older', items: p.items, nextCursor: p.next_cursor })
    } catch (e) {
      announce(errorMessage(e), 'error')
    } finally {
      setLoadingOlder(false)
    }
  }

  const filtered = !!filter.ruleId || !!filter.outcome
  const pill = pendingLabel(s)
  const listening = watch === 'online' && !s.paused

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span role="status" className="inline-flex items-center gap-2 text-meta font-normal text-muted">
          <span aria-hidden="true" className={cn('size-1.5 rounded-full', s.paused ? 'bg-time' : listening ? 'bg-location' : 'bg-faint')} />
          {s.paused ? 'Paused' : listening ? (idle ? 'Listening · Pulse is not consuming events' : 'Listening') : 'Reconnecting to live updates…'}
        </span>
        {pill && (
          <Button size="sm" variant="primary" onClick={() => dispatch({ type: 'resume' })} className="rounded-full pointer-coarse:h-11">
            <ArrowUp aria-hidden="true" /> {pill}
          </Button>
        )}
        <Button size="md" className="ml-auto pointer-coarse:h-11" aria-pressed={s.paused} onClick={() => dispatch({ type: s.paused ? 'resume' : 'pause' })}>
          {s.paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />} {s.paused ? 'Resume' : 'Pause'}
        </Button>
      </div>

      {head.isPending && (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-12 rounded-lg" />
          <Skeleton className="h-12 rounded-lg" />
          <Skeleton className="h-12 rounded-lg" />
        </div>
      )}
      {head.isError && !s.loaded && (
        <div className="rounded-lg border border-subtle bg-surface">
          <ErrorState title="Could not load events" error={head.error} onRetry={() => void head.refetch()} className="py-10" />
        </div>
      )}
      {s.loaded && s.rows.length === 0 && (
        <div className="rounded-lg border border-dashed border-default">
          {filtered ? (
            <EmptyState icon={Radio} title="No events match." description="Try another outcome or rule." className="py-10" action={<Button onClick={onClear}>Clear filters</Button>} />
          ) : (
            <EmptyState
              icon={Radio}
              title="No events yet."
              description={
                idle
                  ? 'Orbit is not consuming Pulse events right now; rules still work in the dry run.'
                  : 'Events your rules receive appear here as they arrive.'
              }
              className="py-10"
            />
          )}
        </div>
      )}
      {s.rows.length > 0 && (phone ? <EventCards rows={s.rows} names={names} onOpen={onOpen} /> : <EventTable rows={s.rows} names={names} selectedId={selectedId} onOpen={onOpen} />)}
      {s.cursor && s.rows.length > 0 && (
        <div className="flex justify-center">
          <Button size="lg" onClick={() => void older()} disabled={loadingOlder} className="max-sm:w-full">
            {loadingOlder ? 'Loading…' : 'Show older'}
          </Button>
        </div>
      )}
    </div>
  )
}

function RuleName({ id, names }: { id: string; names: Map<string, string> }) {
  const n = names.get(id)
  return n ? <span className="truncate text-[13px] text-secondary">{n}</span> : <span className="text-[13px] text-muted italic">Deleted rule</span>
}

const features = tableFeatures({})
const helper = createColumnHelper<typeof features, LogEntry>()

function EventTable({ rows, names, selectedId, onOpen }: { rows: LogEntry[]; names: Map<string, string>; selectedId?: string; onOpen: (id: string) => void }) {
  const [now] = React.useState(() => new Date())
  const columns = helper.columns([
    helper.display({
      id: 'time',
      header: 'Time',
      cell: ({ row }) => (
        <time dateTime={row.original.received_at} title={formatDateTime(row.original.received_at)} className="font-mono text-[12px] whitespace-nowrap text-muted tabular">
          {streamTime(row.original.received_at, now)}
        </time>
      ),
    }),
    helper.display({
      id: 'subject',
      header: 'Subject',
      cell: ({ row }) => (
        <button type="button" onClick={() => onOpen(row.original.id)} className="-m-1 block max-w-full truncate rounded-sm p-1 text-left font-mono text-[13px] text-primary focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none">
          {row.original.subject}
          <span className="sr-only"> · open event</span>
        </button>
      ),
    }),
    helper.display({ id: 'type', header: 'Type', cell: ({ row }) => <span className="font-mono text-[12px] text-muted">{row.original.type || '—'}</span> }),
    helper.display({ id: 'rule', header: 'Rule', cell: ({ row }) => <RuleName id={row.original.rule_id} names={names} /> }),
    helper.display({ id: 'item', header: 'Item', cell: ({ row }) => (row.original.item_id ? <ItemTitle itemId={row.original.item_id} /> : <span className="text-muted">—</span>) }),
    helper.display({ id: 'outcome', header: 'Result', cell: ({ row }) => <OutcomeChip outcome={row.original.outcome as Outcome} /> }),
  ])
  const table = useTable({ features, columns, data: rows, getRowId: (d) => d.id })
  return (
    <div className="overflow-hidden rounded-lg border border-subtle bg-surface">
      <table className="w-full table-fixed border-collapse text-left">
        <caption className="sr-only">Received Pulse events, newest first</caption>
        <colgroup>
          <col className="w-[104px]" />
          <col className="w-[28%]" />
          <col className="w-[22%]" />
          <col />
          <col />
          <col className="w-[112px]" />
        </colgroup>
        <thead>
          {table.getHeaderGroups().map((g) => (
            <tr key={g.id} className="border-b border-subtle">
              {g.headers.map((h) => (
                <th key={h.id} scope="col" className="px-4 py-2.5 text-meta font-medium text-muted">
                  {h.isPlaceholder ? null : <table.FlexRender header={h} />}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody className="divide-y divide-subtle">
          {table.getRowModel().rows.map((row) => (
            <tr
              key={row.id}
              data-event-id={row.original.id}
              onClick={(e) => {
                if (!(e.target as HTMLElement).closest('a,button')) onOpen(row.original.id)
              }}
              aria-selected={row.original.id === selectedId || undefined}
              className="cursor-pointer animate-fade-in hover:bg-surface-hover aria-selected:bg-accent-soft"
            >
              {row.getAllCells().map((cell) => (
                <td key={cell.id} className="min-w-0 truncate px-4 py-2.5 align-middle">
                  <table.FlexRender cell={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function EventCards({ rows, names, onOpen }: { rows: LogEntry[]; names: Map<string, string>; onOpen: (id: string) => void }) {
  const [now] = React.useState(() => new Date())
  return (
    <ul aria-label="Received Pulse events, newest first" className="flex flex-col gap-2">
      {rows.map((e) => (
        <li key={e.id} data-event-id={e.id} className="overflow-hidden rounded-lg border border-subtle bg-surface">
          <button
            type="button"
            onClick={() => onOpen(e.id)}
            className="flex w-full min-w-0 flex-col gap-1.5 px-4 pt-3 pb-2 text-left focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none focus-visible:ring-inset"
          >
            <span className="flex items-center justify-between gap-3">
              <OutcomeChip outcome={e.outcome as Outcome} />
              <time dateTime={e.received_at} className="font-mono text-micro text-muted">
                {streamTime(e.received_at, now)}
              </time>
            </span>
            <code className="truncate font-mono text-[13px] text-primary">{e.subject}</code>
            <span className="flex min-w-0 items-center gap-2 text-meta font-normal text-muted">
              <RuleName id={e.rule_id} names={names} />
              {e.type && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate font-mono">{e.type}</span>
                </>
              )}
            </span>
          </button>
          {e.item_id && (
            <div className="px-4 pb-1.5">
              <ItemTitle itemId={e.item_id} />
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}
