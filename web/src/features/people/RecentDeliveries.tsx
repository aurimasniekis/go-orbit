import { useQuery } from '@tanstack/react-query'
import { ChevronRight } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { formatDateTime } from '@/lib/format'
import { recentDeliveriesQuery } from '@/features/webhooks/api'
import { DeliveryStatusChip } from '@/features/webhooks/DeliveryStatusChip'
import { responseLabel } from '@/features/webhooks/status'
import { Skeleton } from '@/components/ui/feedback'
import type { Person } from './api'

/** RecentDeliveries lists the last few deliveries to one bot; each links to its detail on the Webhooks screen. */
export function RecentDeliveries({ person }: { person: Person }) {
  const q = useQuery(recentDeliveriesQuery(person.id))
  const rows = q.data?.items ?? []
  return (
    <section aria-labelledby="recent-deliveries" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 id="recent-deliveries" className="text-section text-primary">
          Recent deliveries
        </h3>
        <Link to="/webhooks" search={{ person: person.handle }} className="inline-flex h-8 items-center gap-0.5 rounded-md text-[13px] text-accent-fg hover:underline pointer-coarse:h-11">
          All <ChevronRight className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </Link>
      </div>
      {q.isPending && <Skeleton className="h-12 rounded-md" />}
      {q.isError && <p className="text-[13px] text-muted">Could not load deliveries.</p>}
      {q.data && rows.length === 0 && <p className="rounded-md border border-dashed border-default px-3 py-3 text-[13px] text-muted">Nothing delivered yet. Mention @{person.handle} in an item to send one.</p>}
      {rows.length > 0 && (
        <ul aria-label={`Recent deliveries to @${person.handle}`} className="divide-y divide-subtle overflow-hidden rounded-md border border-subtle bg-canvas">
          {rows.map((d) => (
            <li key={d.id}>
              <Link to="/webhooks" search={{ delivery: d.id }} className="flex min-h-11 items-center gap-3 px-3 py-2 hover:bg-surface-hover">
                <DeliveryStatusChip delivery={d} />
                <span className="min-w-0 flex-1 truncate font-mono text-micro text-muted">{formatDateTime(d.last_attempt_at ?? d.created_at)}</span>
                <span className="font-mono text-micro text-secondary">{responseLabel(d)}</span>
                <span className="sr-only">Open delivery</span>
                <ChevronRight className="size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
