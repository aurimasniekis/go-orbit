import * as React from 'react'
import { AlarmClock, Check, Ellipsis, StickyNote } from 'lucide-react'
import { Tooltip } from '@/components/ui/tooltip'
import { ItemCheck } from '@/features/items/components/ItemCheck'
import { ItemChips } from '@/features/items/components/ItemChips'
import { ItemMenu, ItemReminderDialog } from '@/features/items/components/ItemMenu'
import { firstImage, Thumb } from '@/features/items/components/Thumb'
import { formatAge, formatFull, formatRange, formatRelative, formatWhen, isOverdue } from '@/features/items/dates'
import type { ItemActions } from '@/features/items/mutations'
import { canBeOverdue, isFinished, isNote } from '@/features/items/notes'
import { plainPreview } from '@/features/items/text'
import { Highlighted } from '@/features/search/Highlighted'
import { snippet } from '@/features/search/highlight'
import type { Item, LabelKey } from '@/lib/api/types'
import { isPendingItem } from '@/lib/offline/items'
import { cn } from '@/lib/utils'
import type { ChipFields } from '../../grouping'
import { useSwipe } from './useSwipe'

export interface ItemRowProps {
  item: Item
  selected: boolean
  labelKeys: Map<string, LabelKey>
  fields: ChipFields
  groupBy: string
  actions: ItemActions
  onOpen: (id: string) => void
  onSelect: (id: string) => void
  onToggleDone: (item: Item) => void
  mobile: boolean
  now: Date
  /**
   * Folded search terms to mark in the title and the preview (search
   * results). The preview then runs to two lines and starts near the first
   * match in the notes.
   */
  highlight?: readonly string[]
  /** DOM id of the row (search results scroll the selected one into view by it). */
  rowId?: string
  /** A quick action shown before the `…` menu (the agent inbox's Approve). */
  trailing?: React.ReactNode
}

/** rowTime is the right-hand time: the start (or span) when scheduled, else the due date, else how long ago it was captured. */
export function rowTime(item: Item, now: Date): { kind: 'start' | 'due' | 'age'; text: string; title: string; iso: string; overdue: boolean } {
  if (item.start_at) {
    return {
      kind: 'start',
      text: item.end_at ? formatRange(item.start_at, item.end_at, { now, allDay: item.all_day }) : formatWhen(item.start_at, { now, allDay: item.all_day }),
      title: `Starts ${formatFull(item.start_at, { allDay: item.all_day })} · ${formatRelative(item.start_at, now)}`,
      iso: item.start_at,
      overdue: false,
    }
  }
  if (item.due_at) {
    return {
      kind: 'due',
      text: formatWhen(item.due_at, { now, allDay: item.all_day }),
      title: `Due ${formatFull(item.due_at, { allDay: item.all_day })} · ${formatRelative(item.due_at, now)}`,
      iso: item.due_at,
      overdue: canBeOverdue(item) && isOverdue(item.due_at, { now, allDay: item.all_day }),
    }
  }
  return { kind: 'age', text: formatAge(item.created_at, now), title: `Captured ${formatFull(item.created_at)} · ${formatRelative(item.created_at, now)}`, iso: item.created_at, overdue: false }
}

function itemHref(id: string): string {
  const u = new URL(window.location.href)
  u.searchParams.set('item', id)
  return u.pathname + u.search
}

function RowTime({ time }: { time: ReturnType<typeof rowTime> }) {
  return (
    <Tooltip content={time.title}>
      <time dateTime={time.iso} className={cn('pt-0.5 font-mono text-micro whitespace-nowrap tabular', time.overdue ? 'text-urgent-fg' : 'text-muted')}>
        <span className="sr-only">{time.kind === 'due' ? 'Due ' : time.kind === 'start' ? 'Starts ' : 'Captured '}</span>
        {time.text}
      </time>
    </Tooltip>
  )
}

/**
 * ItemRow (DESIGN.md "Item row (list)"): 20 px status toggle, optional 40 px
 * thumbnail, title and one-line preview, chips, mono time and the `…` menu.
 * On phones it swipes: right completes, left reveals Snooze and More.
 */
export const ItemRow = React.memo(function ItemRow({ item, selected, labelKeys, fields, groupBy, actions, onOpen, onSelect, onToggleDone, mobile, now, highlight, rowId, trailing }: ItemRowProps) {
  const done = isFinished(item)
  const preview = highlight ? snippet(plainPreview(item.body_md, 1200), highlight) : plainPreview(item.body_md)
  const thumb = fields.attachments ? firstImage(item) : undefined
  const time = rowTime(item, now)
  const [menuOpen, setMenuOpen] = React.useState(false)
  // Created offline and not synced yet: shown, but there is nothing on the server to act on.
  const pending = isPendingItem(item)
  const swipe = useSwipe({ enabled: mobile && !pending, onSwipeRight: () => onToggleDone(item) })
  const hideLabel = groupBy.startsWith('labels.') ? groupBy.slice(7) : undefined

  const onRowClick = (e: React.MouseEvent) => {
    if (pending) return
    if ((e.target as HTMLElement).closest('a, button, input, [role="menuitem"], [data-swipe-ignore]')) return
    if (swipe.open) {
      swipe.close()
      return
    }
    onSelect(item.id)
    onOpen(item.id)
  }

  const progress = Math.max(0, Math.min(1, swipe.offset / 88))

  return (
    <div className="relative" data-item-id={item.id} id={rowId}>
      {/* Swipe backdrops (phones). */}
      {mobile && swipe.offset > 0 && (
        <div aria-hidden="true" className="absolute inset-0 flex items-center rounded-lg bg-accent-soft pl-5 text-accent-fg">
          {/* A note cannot be completed; the swipe only says so. */}
          {React.createElement(isNote(item) ? StickyNote : Check, {
            className: 'size-5 transition-transform',
            strokeWidth: 2,
            style: { transform: `scale(${0.6 + progress * 0.4})`, opacity: 0.4 + progress * 0.6 },
          })}
        </div>
      )}
      {mobile && (swipe.offset < 0 || swipe.open) && (
        <div className="absolute inset-y-0 right-0 flex items-stretch gap-1 p-1" data-swipe-ignore>
          <SnoozeButton item={item} actions={actions} onDone={swipe.close} />
          <button
            type="button"
            onClick={() => {
              swipe.close()
              setMenuOpen(true)
            }}
            className="flex w-16 flex-col items-center justify-center gap-1 rounded-md bg-elevated text-micro text-secondary"
          >
            <Ellipsis className="size-4" strokeWidth={1.75} aria-hidden="true" />
            More
          </button>
        </div>
      )}
      {/* The row click mirrors the title link, which is the keyboard and screen reader path. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div
        {...swipe.handlers}
        onClick={onRowClick}
        data-selected={selected || undefined}
        data-done={done || undefined}
        style={swipe.offset ? { transform: `translateX(${swipe.offset}px)` } : undefined}
        className={cn(
          'group/row relative flex touch-pan-y items-start gap-3 rounded-lg border border-subtle bg-surface px-3 py-2.5 select-none md:select-auto',
          !swipe.dragging && 'transition-[transform,background-color,border-color] duration-200 ease-orbit',
          'cursor-default hover:border-default hover:bg-surface-hover',
          'data-[selected]:border-accent/60 data-[selected]:bg-accent-soft',
          'pointer-coarse:min-h-14 pointer-coarse:py-3',
        )}
      >
        <ItemCheck
          item={item}
          onToggle={() => onToggleDone(item)}
          disabled={pending}
          className="mt-0.5"
          data-swipe-ignore
        />
        {thumb && <Thumb attachment={thumb} size={40} className="max-sm:size-9" />}
        <div className="min-w-0 flex-1">
          {pending ? (
            <span className={cn('block truncate text-item text-secondary', done && 'text-muted line-through decoration-faint')}>
              {highlight ? <Highlighted text={item.title || 'Untitled'} terms={highlight} /> : item.title || 'Untitled'}
            </span>
          ) : (
            <a
              href={itemHref(item.id)}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
                e.preventDefault()
                onSelect(item.id)
                onOpen(item.id)
              }}
              className={cn(
                'block truncate rounded-xs text-item text-primary outline-offset-1 transition-colors',
                done && 'text-muted line-through decoration-faint',
              )}
            >
              {highlight ? <Highlighted text={item.title || 'Untitled'} terms={highlight} /> : item.title || 'Untitled'}
            </a>
          )}
          {preview &&
            (highlight ? (
              <p className="line-clamp-2 text-[13px] leading-5 text-muted">
                <Highlighted text={preview} terms={highlight} />
              </p>
            ) : (
              <p className="truncate text-[13px] leading-5 text-muted">{preview}</p>
            ))}
          <ItemChips
            item={item}
            labelKeys={labelKeys}
            labels={fields.labels}
            tags={fields.tags}
            source={fields.source}
            hideLabel={hideLabel}
            due="auto"
            links
            lead={mobile && time.text && time.kind !== 'age' ? <RowTime key="time" time={time} /> : undefined}
            now={now}
            className="mt-1.5 empty:hidden"
          />
        </div>
        <div className="-mr-1 flex shrink-0 items-center gap-0.5 self-start">
          {/* Phones put the time in the chip line so the title keeps its width (and drop the capture age, which reads like a duration there). */}
          {!mobile && time.text && <RowTime time={time} />}
          {trailing && <div className="ml-2 flex items-center">{trailing}</div>}
          {!pending && (
            <ItemMenu
              item={item}
              actions={actions}
              onOpen={() => onOpen(item.id)}
              open={menuOpen}
              onOpenChange={setMenuOpen}
              triggerClassName="-my-1 text-faint hover:text-primary data-[state=open]:text-primary group-hover/row:text-secondary group-data-[selected]/row:text-secondary"
            />
          )}
        </div>
      </div>
    </div>
  )
})

/** SnoozeButton is the swipe action: the same Snooze dialog as the item menu (reminder, or due date when there is none). */
function SnoozeButton({ item, actions, onDone }: { item: Item; actions: ItemActions; onDone: () => void }) {
  const [open, setOpen] = React.useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex w-16 flex-col items-center justify-center gap-1 rounded-md bg-time-soft text-micro text-time-fg">
        <AlarmClock className="size-4" strokeWidth={1.75} aria-hidden="true" />
        Snooze
      </button>
      {open && (
        <ItemReminderDialog
          item={item}
          actions={actions}
          mode="snooze"
          onClose={() => {
            setOpen(false)
            onDone()
          }}
        />
      )}
    </>
  )
}
