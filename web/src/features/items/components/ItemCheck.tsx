import { Link2, StickyNote } from 'lucide-react'
import { StatusToggle } from '@/components/ui/status-toggle'
import type { Item } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import { hasLink, isNote } from '../notes'

/** NoteMarker is the small link or note icon a note carries where a task has its check. */
export function NoteMarker({ item, className }: { item: Item; className?: string }) {
  const Icon = hasLink(item) ? Link2 : StickyNote
  return (
    <span role="img" aria-label="Note" title="Note" data-note-marker="" className={cn('inline-flex size-5 shrink-0 items-center justify-center text-muted', className)}>
      <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
    </span>
  )
}

interface ItemCheckProps {
  item: Item
  onToggle: () => void
  disabled?: boolean
  className?: string
  'data-swipe-ignore'?: boolean
}

/** ItemCheck is the status toggle of a task, or the note marker: a note cannot be completed. */
export function ItemCheck({ item, onToggle, className, ...props }: ItemCheckProps) {
  if (isNote(item)) return <NoteMarker item={item} className={className} />
  return <StatusToggle status={item.status === 'archived' ? 'done' : item.status} label={item.title} onToggle={onToggle} className={className} {...props} />
}
