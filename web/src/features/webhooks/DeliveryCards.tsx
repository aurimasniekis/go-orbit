import { formatDateTime } from '@/lib/format'
import type { Delivery } from './api'
import { BotName, deliveryTime } from './DeliveriesTable'
import { DeliveryStatusChip } from './DeliveryStatusChip'
import { ItemTitle } from './ItemTitle'
import { responseLabel } from './status'

/** DeliveryCards is the phone layout: one card per delivery instead of a table row. */
export function DeliveryCards({ rows, onOpen }: { rows: Delivery[]; onOpen: (id: string) => void }) {
  return (
    <ul aria-label="Webhook deliveries, newest first" className="flex flex-col gap-2">
      {rows.map((d) => (
        <li key={d.id} className="overflow-hidden rounded-lg border border-subtle bg-surface">
          <button
            type="button"
            onClick={() => onOpen(d.id)}
            className="flex w-full min-w-0 flex-col gap-1.5 px-4 pt-3 pb-2 text-left focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none focus-visible:ring-inset"
          >
            <span className="flex items-center justify-between gap-3">
              <DeliveryStatusChip delivery={d} />
              <span className="sr-only">Open delivery to @{d.person_handle || d.handle}</span>
              <time dateTime={deliveryTime(d)} className="font-mono text-micro text-muted">
                {formatDateTime(deliveryTime(d))}
              </time>
            </span>
            <span className="flex items-center gap-2 text-meta font-normal text-muted">
              <span className="min-w-0">
                <BotName delivery={d} />
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {d.attempts}/{d.max_attempts} attempts
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{responseLabel(d)}</span>
            </span>
          </button>
          <div className="px-4 pb-1.5">
            <ItemTitle itemId={d.item_id} title={d.item_title} />
          </div>
        </li>
      ))}
    </ul>
  )
}
