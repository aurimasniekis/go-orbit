import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table'
import { formatDateTime } from '@/lib/format'
import type { Delivery } from './api'
import { DeliveryStatusChip } from './DeliveryStatusChip'
import { ItemTitle } from './ItemTitle'
import { responseLabel } from './status'

const features = tableFeatures({})
const helper = createColumnHelper<typeof features, Delivery>()

/** BotName shows the persona as it is now: display name, then its handle. */
export function BotName({ delivery: d }: { delivery: Pick<Delivery, 'display_name' | 'person_handle' | 'handle'> }) {
  const handle = d.person_handle || d.handle
  return (
    <span className="flex min-w-0 items-baseline gap-1.5">
      {d.display_name && d.display_name !== handle && <span className="truncate text-[13px] text-primary">{d.display_name}</span>}
      <code className={d.display_name && d.display_name !== handle ? 'shrink-0 font-mono text-[12px] text-muted' : 'truncate font-mono text-[13px] text-primary'}>@{handle}</code>
    </span>
  )
}

/** Time of the most recent activity on a delivery. */
export const deliveryTime = (d: Delivery) => d.last_attempt_at ?? d.created_at

export function DeliveriesTable({ rows, selectedId, onOpen }: { rows: Delivery[]; selectedId?: string; onOpen: (id: string) => void }) {
  const columns = helper.columns([
    helper.display({
      id: 'status',
      header: 'Status',
      cell: ({ row }) => (
        <button
          type="button"
          onClick={() => onOpen(row.original.id)}
          className="-m-1 rounded-sm p-1 focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none"
        >
          <DeliveryStatusChip delivery={row.original} />
          <span className="sr-only"> Open delivery to @{row.original.person_handle || row.original.handle}</span>
        </button>
      ),
    }),
    helper.display({ id: 'bot', header: 'Bot', cell: ({ row }) => <BotName delivery={row.original} /> }),
    helper.display({ id: 'item', header: 'Item', cell: ({ row }) => <ItemTitle itemId={row.original.item_id} title={row.original.item_title} /> }),
    helper.display({
      id: 'attempts',
      header: 'Attempts',
      cell: ({ row }) => (
        <span className="font-mono text-[12px] text-secondary">
          {row.original.attempts}/{row.original.max_attempts}
        </span>
      ),
    }),
    helper.display({ id: 'response', header: 'Response', cell: ({ row }) => <span className="font-mono text-[12px] text-secondary">{responseLabel(row.original)}</span> }),
    helper.display({ id: 'time', header: 'Time', cell: ({ row }) => <time dateTime={deliveryTime(row.original)} className="font-mono text-[12px] whitespace-nowrap text-muted">{formatDateTime(deliveryTime(row.original))}</time> }),
  ])
  const table = useTable({ features, columns, data: rows, getRowId: (d) => d.id })

  return (
    <div className="overflow-hidden rounded-lg border border-subtle bg-surface">
      <table className="w-full table-fixed border-collapse text-left">
        <caption className="sr-only">Webhook deliveries, newest first</caption>
        <colgroup>
          <col className="w-[132px]" />
          <col className="w-[18%]" />
          <col />
          <col className="w-[92px]" />
          <col className="w-[92px]" />
          <col className="w-[172px]" />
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
            // The status chip is the keyboard and screen-reader path; the row is a bigger mouse target.
            <tr
              key={row.id}
              onClick={(e) => {
                if (!(e.target as HTMLElement).closest('a,button')) onOpen(row.original.id)
              }}
              aria-selected={row.original.id === selectedId || undefined}
              className="cursor-pointer hover:bg-surface-hover aria-selected:bg-accent-soft"
            >
              {row.getAllCells().map((cell) => (
                <td key={cell.id} className="min-w-0 truncate px-4 py-3 align-middle">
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
