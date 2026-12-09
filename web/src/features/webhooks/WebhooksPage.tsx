import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { Lock, RefreshCw, Webhook } from 'lucide-react'
import * as React from 'react'
import { PageContainer, PageHeader } from '@/components/shell/PageHeader'
import { Button } from '@/components/ui/button'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { peopleQuery } from '@/features/people/api'
import { useMediaQuery } from '@/lib/platform'
import { can, useSession } from '@/lib/session'
import { cn } from '@/lib/utils'
import { deliveriesQuery } from './api'
import { DeliveriesTable } from './DeliveriesTable'
import { DeliveryCards } from './DeliveryCards'
import { DeliverySheet } from './DeliverySheet'
import type { WebhooksSearch } from './search'
import { matchesFilter, serverStatus, STATUS_FILTERS, type StatusFilter } from './status'

export { validateWebhooksSearch, type WebhooksSearch } from './search'

const ALL_BOTS = '__all__'

/** WebhooksPage is the delivery log across all bots. Deliveries are not on the change feed, so it refetches on focus and has a Refresh button. */
export function WebhooksPage() {
  const { data: s } = useSession()
  const canManage = can(s, 'automations.manage')
  const search = useSearch({ strict: false }) as WebhooksSearch
  const navigate = useNavigate()
  const status: StatusFilter = search.status ?? 'all'
  const person = search.person ?? ''
  const phone = useMediaQuery('(max-width: 767.98px)')

  const update = (patch: Partial<WebhooksSearch>, replace = true) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same search keys, merged
    void navigate({ to: '/webhooks', search: ((prev: WebhooksSearch) => clean({ ...prev, ...patch })) as any, replace, resetScroll: false })

  const bots = useQuery({ ...peopleQuery, enabled: canManage })
  const botList = (bots.data ?? []).filter((p) => p.kind === 'webhook')
  const q = useInfiniteQuery({ ...deliveriesQuery(person, serverStatus(status)), enabled: canManage, refetchOnWindowFocus: 'always' })
  const rows = React.useMemo(() => (q.data?.pages.flatMap((p) => p.items) ?? []).filter((d) => matchesFilter(status, d)), [q.data, status])
  const filtered = status !== 'all' || !!person

  const open = (id: string) => update({ delivery: id }, false)

  return (
    <PageContainer wide>
      <PageHeader
        title="Webhooks"
        icon={Webhook}
        back={{ to: '/more', label: 'More' }}
        description="Every signed delivery to your bots, with retries and dead letters."
        actions={
          canManage && (
            <Button size="lg" onClick={() => void q.refetch()} disabled={q.isFetching} aria-label="Refresh deliveries" className="max-sm:h-11">
              <RefreshCw aria-hidden="true" className={q.isFetching ? 'animate-spin' : undefined} /> Refresh
            </Button>
          )
        }
      />
      {!canManage ? (
        <p className="flex items-start gap-2 rounded-lg border border-subtle bg-surface p-4 text-[13px] leading-5 text-muted">
          <Lock className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          Delivery records can hold any item&apos;s content, so they need the automations.manage permission.
        </p>
      ) : (
        <div className="flex flex-col gap-4 pb-10">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div role="group" aria-label="Filter by status" className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:overflow-visible md:px-0">
              {STATUS_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={status === f.id}
                  onClick={() => update({ status: f.id === 'all' ? undefined : f.id })}
                  className={cn(
                    'inline-flex h-8 shrink-0 items-center rounded-md border px-3 text-meta whitespace-nowrap transition-colors duration-150 ease-orbit pointer-coarse:h-11',
                    'focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none',
                    status === f.id ? 'border-accent/40 bg-accent-soft text-accent-fg' : 'border-default bg-surface text-secondary hover:border-strong hover:text-primary',
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <Select value={person || ALL_BOTS} onValueChange={(v) => update({ person: v === ALL_BOTS ? undefined : v })}>
              <SelectTrigger aria-label="Bot" className="md:w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_BOTS}>All bots</SelectItem>
                {botList.map((b) => (
                  <SelectItem key={b.id} value={b.handle}>
                    @{b.handle}
                  </SelectItem>
                ))}
                {person && !botList.some((b) => b.handle === person) && <SelectItem value={person}>{person}</SelectItem>}
              </SelectContent>
            </Select>
          </div>

          {q.isPending && (
            <div className="flex flex-col gap-2" aria-busy="true">
              <Skeleton className="h-14 rounded-lg" />
              <Skeleton className="h-14 rounded-lg" />
              <Skeleton className="h-14 rounded-lg" />
            </div>
          )}
          {q.isError && (
            <div className="rounded-lg border border-subtle bg-surface">
              <ErrorState title="Could not load deliveries" error={q.error} onRetry={() => void q.refetch()} className="py-10" />
            </div>
          )}
          {q.data && rows.length === 0 && !q.hasNextPage && (
            <div className="rounded-lg border border-dashed border-default">
              {filtered ? (
                <EmptyState
                  icon={Webhook}
                  title="No deliveries match."
                  description="Try another status or bot."
                  className="py-10"
                  action={<Button onClick={() => update({ status: undefined, person: undefined })}>Clear filters</Button>}
                />
              ) : (
                <EmptyState
                  icon={Webhook}
                  title={botList.length === 0 ? 'No deliveries yet.' : 'Nothing has been delivered yet.'}
                  description={
                    botList.length === 0
                      ? 'Create a bot and mention it in an item; every delivery attempt shows up here.'
                      : 'Mention a bot in an item, for example @' + botList[0]!.handle + ', and every attempt shows up here.'
                  }
                  className="py-10"
                  action={
                    <Button variant="primary" size="lg" asChild>
                      <Link to="/people">{botList.length === 0 ? 'Create your first bot' : 'People & bots'}</Link>
                    </Button>
                  }
                />
              )}
            </div>
          )}
          {q.data && rows.length > 0 && (phone ? <DeliveryCards rows={rows} onOpen={open} /> : <DeliveriesTable rows={rows} selectedId={search.delivery} onOpen={open} />)}
          {q.data && q.hasNextPage && (
            <div className="flex justify-center">
              <Button size="lg" onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage} className="max-sm:w-full">
                {q.isFetchingNextPage ? 'Loading…' : 'Show older'}
              </Button>
            </div>
          )}
        </div>
      )}
      <DeliverySheet id={canManage ? search.delivery : undefined} onClose={() => update({ delivery: undefined }, false)} onOpen={(id) => update({ delivery: id })} />
    </PageContainer>
  )
}

function clean(s: WebhooksSearch): WebhooksSearch {
  const out: WebhooksSearch = {}
  if (s.status && s.status !== 'all') out.status = s.status
  if (s.person) out.person = s.person
  if (s.delivery) out.delivery = s.delivery
  return out
}
