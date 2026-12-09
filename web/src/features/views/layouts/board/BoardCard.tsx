import * as React from 'react'
import { ArrowRightLeft } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { StatusToggle } from '@/components/ui/status-toggle'
import { ItemChips } from '@/features/items/components/ItemChips'
import { ItemMenu } from '@/features/items/components/ItemMenu'
import { firstImage } from '@/features/items/components/Thumb'
import type { ItemActions } from '@/features/items/mutations'
import { plainPreview } from '@/features/items/text'
import type { Item, LabelKey } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import type { ChipFields } from '../../grouping'
import { cardClass, cardClick, TitleLink } from '../shared'
import { aspect } from '../gallery/masonry'

export interface BoardCardProps {
  item: Item
  selected: boolean
  labelKeys: Map<string, LabelKey>
  fields: ChipFields
  hideLabel?: string
  actions: ItemActions
  onOpen: (id: string) => void
  onSelect: (id: string) => void
  onToggleDone: (item: Item) => void
  /** Opens the "Move to…" picker (the accessible alternative to dragging). */
  onMoveTo?: (item: Item) => void
  cover: boolean
  now: Date
  /** Rendered in the drag overlay: no menu, lifted look. */
  overlay?: boolean
  dragging?: boolean
}

/** BoardCard (DESIGN.md "Card"): optional image lead, status, title, two lines of notes, chips. */
export const BoardCard = React.memo(function BoardCard({ item, selected, labelKeys, fields, hideLabel, actions, onOpen, onSelect, onToggleDone, onMoveTo, cover, now, overlay, dragging }: BoardCardProps) {
  const img = cover ? firstImage(item) : undefined
  const preview = plainPreview(item.body_md, 160)
  const [loaded, setLoaded] = React.useState(false)
  return (
    // The card click mirrors the title link, which is the keyboard path.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events
    <div
      data-item-id={item.id}
      data-selected={selected || undefined}
      onClick={overlay ? undefined : cardClick(item, onSelect, onOpen)}
      className={cn(cardClass, 'overflow-hidden', dragging && 'opacity-40', overlay && 'rotate-[0.6deg] border-default bg-surface-hover shadow-float')}
    >
      {img && (
        <div className="relative overflow-hidden border-b border-subtle bg-elevated" style={{ aspectRatio: `1 / ${Math.min(aspect(img), 0.75)}` }}>
          <img
            src={img.thumb_url ?? img.url}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            onLoad={() => setLoaded(true)}
            className={cn('size-full object-cover transition-opacity duration-200 ease-orbit', loaded ? 'opacity-100' : 'opacity-0')}
          />
        </div>
      )}
      <div className="px-3 pt-2.5 pb-3">
        <div className="flex items-start gap-2.5">
          <StatusToggle status={item.status === 'archived' ? 'done' : item.status} label={item.title} onToggle={() => onToggleDone(item)} className="mt-px" />
          <TitleLink item={item} onOpen={onOpen} onSelect={onSelect} className="line-clamp-3 min-w-0 flex-1 break-words" />
          {!overlay && (
            <ItemMenu
              item={item}
              actions={actions}
              onOpen={() => onOpen(item.id)}
              // The 44 px touch target hangs over the card's padding instead of making a one-line title row tall.
              triggerClassName="-mt-1 -mr-1.5 pointer-coarse:-my-2.5 text-faint hover:text-primary data-[state=open]:text-primary group-hover/card:text-secondary"
              extra={
                onMoveTo ? (
                  <DropdownMenuItem onSelect={() => onMoveTo(item)}>
                    <ArrowRightLeft strokeWidth={1.75} /> Move to…
                  </DropdownMenuItem>
                ) : undefined
              }
            />
          )}
        </div>
        {preview && <p className="mt-1 line-clamp-2 pl-[30px] text-[13px] leading-5 text-muted">{preview}</p>}
        <ItemChips
          item={item}
          labelKeys={labelKeys}
          labels={fields.labels}
          tags={fields.tags}
          source={fields.source}
          hideLabel={hideLabel}
          due="always"
          now={now}
          className="mt-2 pl-[30px] empty:hidden"
        />
      </div>
    </div>
  )
})
