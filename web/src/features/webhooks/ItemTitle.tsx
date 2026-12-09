import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { cn } from '@/lib/utils'
import { itemTitleQuery } from './api'

/**
 * ItemTitle links to the item on Today. Pass `title` when the row already
 * carries it (webhook deliveries have `item_title`; null once the item was
 * deleted); without it (Pulse event rows) the title is looked up, and the id
 * shows while it loads or when the item is gone.
 */
export function ItemTitle({ itemId, title: known, className }: { itemId: string; title?: string | null; className?: string }) {
  const q = useQuery({ ...itemTitleQuery(itemId), enabled: known === undefined })
  if (known === null) {
    return (
      <span title={itemId} className={cn('inline-flex min-h-6 max-w-full items-center text-[13px] text-muted', className)}>
        <span className="truncate">Deleted item</span>
      </span>
    )
  }
  const title = known ?? q.data
  return (
    <Link
      to="/today"
      search={{ item: itemId }}
      title={title ? undefined : itemId}
      className={cn('inline-flex min-h-6 max-w-full items-center rounded-sm text-[13px] text-accent-fg hover:underline pointer-coarse:min-h-11', className)}
    >
      <span className={cn('truncate', !title && 'font-mono text-[12px]')}>{title || itemId}</span>
    </Link>
  )
}
