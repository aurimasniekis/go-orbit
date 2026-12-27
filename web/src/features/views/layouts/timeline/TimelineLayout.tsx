import * as React from 'react'
import { ChevronRight } from 'lucide-react'
import { type ChipTone, toneDot, toneRing, toneBar } from '@/components/ui/chip'
import { NoteMarker } from '@/features/items/components/ItemCheck'
import { ItemChips } from '@/features/items/components/ItemChips'
import { ItemMenu } from '@/features/items/components/ItemMenu'
import { firstImage, Thumb } from '@/features/items/components/Thumb'
import { labelValue, SOURCE_META, STATUS_META } from '@/features/items/labels'
import { isFinished, isNote } from '@/features/items/notes'
import { plainPreview } from '@/features/items/text'
import type { Item, LabelKey } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import { cardClick, TitleLink, useKeepSelectedVisible } from '../shared'
import type { LayoutProps } from '../types'
import { dayKey, dayLabel, relativeDay, timelineDays, timeOfDay, type TimelineEntry } from './timeline'

export const UNDATED_OPEN = 'timeline:undated:open'

/** toneOf colours an item by the view's "colour by" field (a label key, status or source). */
export function toneOf(item: Item, colorBy: string, labelKeys: Map<string, LabelKey>): ChipTone {
  if (colorBy.startsWith('labels.')) {
    const k = colorBy.slice(7)
    const v = item.labels[k]
    return v === undefined ? 'neutral' : labelValue(labelKeys.get(k), v).tone
  }
  if (colorBy === 'status') return STATUS_META[item.status].tone
  if (colorBy === 'source') return SOURCE_META[item.source].tone
  return 'primary'
}

const shortDay = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })

/**
 * TimelineLayout: an itinerary. Items sit on a vertical rail grouped by day
 * (sticky "Sat 12 Dec" headers), the time in mono on the left and a dot
 * coloured by the chosen label. Stays and trips that span days start as a
 * card with their length, continue as thin bars and end with their end time.
 * A "Now" line marks the present; undated items wait in a collapsed section.
 */
export function TimelineLayout(p: LayoutProps) {
  const ref = React.useRef<HTMLDivElement>(null)
  useKeepSelectedVisible(p.selectedId, ref)
  const opts = p.options.timeline
  const colorBy = opts.color_by || (p.groupBy.startsWith('labels.') ? p.groupBy : '')
  const result = React.useMemo(() => timelineDays(p.allItems, { field: opts.date_field, now: p.now }), [p.allItems, opts.date_field, p.now])
  const today = dayKey(p.now)
  const undatedOpen = p.collapsed.has(UNDATED_OPEN)

  // Start at today the first time the timeline shows.
  const scrolled = React.useRef(false)
  React.useEffect(() => {
    if (scrolled.current || !result.days.length) return
    scrolled.current = true
    const el = ref.current?.querySelector<HTMLElement>(`[data-day="${today}"]`) ?? ref.current?.querySelector<HTMLElement>(`[data-day]:not([data-past])`)
    if (el && el !== ref.current?.querySelector('[data-day]')) el.scrollIntoView({ block: 'start' })
  }, [result.days.length, today])

  return (
    <div ref={ref} data-item-list="" role="region" aria-label="Timeline" className="pb-10">
      {result.days.length === 0 && (
        <p className="mb-4 rounded-lg border border-dashed border-default px-4 py-6 text-center text-[13px] text-muted">Nothing here has a date yet. Give items a start or due date to place them on the timeline.</p>
      )}
      <ol className="flex flex-col">
        {result.days.map((d) => {
          const rel = relativeDay(d.key, today)
          const isToday = d.key === today
          const past = d.key < today
          const nowIndex = isToday ? d.entries.findIndex((e) => e.kind !== 'middle' && e.time !== '' && e.at > p.now.getTime()) : -1
          return (
            <li key={d.key} data-day={d.key} data-past={past || undefined} className="scroll-mt-[calc(var(--compact-header-height)+env(safe-area-inset-top)+8px)] md:scroll-mt-2">
              <h2 className="sticky-top sticky z-[2] -mx-2 flex h-11 items-center gap-2 bg-canvas/95 px-2 backdrop-blur-sm">
                <span className={cn('text-section', past ? 'text-secondary' : 'text-primary')}>{dayLabel(d.key, today)}</span>
                {rel && <span className={cn('rounded-full px-2 text-micro leading-5', isToday ? 'bg-accent-soft text-accent-fg' : 'bg-elevated text-secondary')}>{rel}</span>}
                <DayCount n={d.entries.filter((e) => e.kind !== 'middle' && e.kind !== 'end').length} />
              </h2>
              <ul className="relative pb-3">
                {/* The rail. */}
                <span aria-hidden="true" className="absolute top-0 bottom-0 left-[67px] w-px bg-default max-sm:left-[55px]" />
                {d.entries.map((e, i) => (
                  <React.Fragment key={`${e.item.id}:${e.kind}`}>
                    {i === nowIndex && <NowLine now={p.now} />}
                    <Entry e={e} p={p} tone={toneOf(e.item, colorBy, p.labelKeys)} past={past} />
                  </React.Fragment>
                ))}
                {isToday && (nowIndex < 0 || d.entries.length === 0) && <NowLine now={p.now} />}
              </ul>
            </li>
          )
        })}
      </ol>
      {result.undated.length > 0 && (
        <section aria-label="No date" className="mt-4 border-t border-subtle pt-3">
          <h2 className="flex">
            <button
              type="button"
              aria-expanded={undatedOpen}
              onClick={() => p.onToggleGroup(UNDATED_OPEN)}
              className="-ml-1.5 flex h-9 items-center gap-2 rounded-md pr-2 pl-1.5 text-section text-secondary transition-colors hover:bg-surface-hover hover:text-primary pointer-coarse:h-11"
            >
              <ChevronRight className={cn('size-3.5 text-muted transition-transform duration-150 ease-orbit', undatedOpen && 'rotate-90')} strokeWidth={1.75} aria-hidden="true" />
              No date
              <span className="font-mono text-micro text-muted tabular">{result.undated.length}</span>
            </button>
          </h2>
          {undatedOpen && (
            <ul className="mt-2 flex flex-col gap-1.5">
              {result.undated.map((item) => (
                <Entry key={item.id} e={{ item, kind: 'point', at: 0, time: '' }} p={p} tone={toneOf(item, colorBy, p.labelKeys)} undated />
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}

function NowLine({ now }: { now: Date }) {
  return (
    <li aria-label={`Now, ${timeOfDay(now)}`} className="relative grid grid-cols-[56px_24px_1fr] items-center py-1 max-sm:grid-cols-[44px_24px_1fr]">
      <span className="pr-2 text-right font-mono text-micro text-urgent-fg">{timeOfDay(now)}</span>
      <span aria-hidden="true" className="flex justify-center">
        <span className="size-2 rounded-full bg-urgent ring-4 ring-urgent/20" />
      </span>
      <span aria-hidden="true" className="h-px bg-urgent/60" />
    </li>
  )
}

function DayCount({ n }: { n: number }) {
  if (!n) return null
  return <span className="ml-auto text-micro text-muted tabular">{n === 1 ? '1 item' : `${n} items`}</span>
}

function Entry({ e, p, tone, past, undated }: { e: TimelineEntry; p: LayoutProps; tone: ChipTone; past?: boolean; undated?: boolean }) {
  const { item } = e
  const selected = item.id === p.selectedId
  const done = isFinished(item)

  if (e.kind === 'middle' || e.kind === 'end') {
    return (
      <li className="relative grid grid-cols-[56px_24px_1fr] items-center py-0.5 max-sm:grid-cols-[44px_24px_1fr]">
        <span className="pr-2 text-right font-mono text-micro text-muted tabular">{e.kind === 'end' ? e.time : ''}</span>
        <span aria-hidden="true" className="flex h-full justify-center">
          <span className={cn('w-1 rounded-full', toneDot[tone], e.kind === 'end' ? 'mb-auto h-1/2' : 'h-full')} />
        </span>
        <button
          type="button"
          onClick={() => {
            p.onSelect(item.id)
            p.onOpen(item.id)
          }}
          className={cn('flex h-8 min-w-0 items-center gap-2 rounded-md px-2.5 text-left text-[13px] transition-opacity hover:opacity-90 pointer-coarse:h-10', toneBar[tone])}
        >
          {isNote(item) && <NoteMarker item={item} />}
          <span className="min-w-0 flex-1 truncate">
            {e.kind === 'end' ? 'Ends · ' : ''}
            {item.title}
          </span>
          <span className="shrink-0 font-mono text-micro opacity-80">
            Day {e.day} of {e.days}
          </span>
        </button>
      </li>
    )
  }

  const thumb = firstImage(item)
  const preview = plainPreview(item.body_md, 140)
  const end = e.kind === 'start' && item.end_at ? new Date(item.end_at) : null
  return (
    <li className={cn('relative grid grid-cols-[56px_24px_1fr] items-start py-1.5 max-sm:grid-cols-[44px_24px_1fr]', undated && 'grid-cols-[0_24px_1fr] max-sm:grid-cols-[0_24px_1fr]')}>
      <span className={cn('pt-3 pr-2 text-right font-mono text-micro tabular', past ? 'text-muted' : 'text-secondary')}>{undated ? '' : e.time || 'All day'}</span>
      <span aria-hidden="true" className="flex justify-center pt-3.5">
        {!isNote(item) && <span className={cn('size-2.5 rounded-full ring-4', toneDot[tone], toneRing[tone], done && 'opacity-50')} />}
      </span>
      {/* The card click mirrors the title link, which is the keyboard path. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div
        data-item-id={item.id}
        data-selected={selected || undefined}
        onClick={cardClick(item, p.onSelect, p.onOpen)}
        className={cn(
          'group/card flex min-w-0 gap-3 rounded-lg border border-subtle bg-surface px-3 py-2.5 transition-colors duration-150 ease-orbit hover:border-default hover:bg-surface-hover',
          'data-[selected]:border-accent/60 data-[selected]:bg-accent-soft',
        )}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            {isNote(item) && <NoteMarker item={item} />}
            <TitleLink item={item} onOpen={p.onOpen} onSelect={p.onSelect} className="min-w-0 flex-1 break-words" />
          </div>
          {preview && <p className="mt-0.5 line-clamp-1 text-[13px] leading-5 text-muted">{preview}</p>}
          {end && (
            <p className="mt-1.5 flex min-w-0 items-center gap-2 text-meta text-secondary">
              <span className={cn('h-1.5 w-10 shrink-0 rounded-full', toneDot[tone])} aria-hidden="true" />
              <span className="min-w-0 truncate">
                {e.days} days · until {shortDay.format(end)}
                {!item.all_day && <span className="ml-1.5 font-mono text-micro text-muted">{timeOfDay(end)}</span>}
              </span>
            </p>
          )}
          <ItemChips item={item} labelKeys={p.labelKeys} labels={p.fields.labels} tags={p.fields.tags} source={p.fields.source} due={item.start_at ? 'auto' : 'none'} now={p.now} className="mt-2" />
        </div>
        {thumb && <Thumb attachment={thumb} size={56} className="hidden rounded-md sm:block" />}
        <ItemMenu item={item} actions={p.actions} onOpen={() => p.onOpen(item.id)} triggerClassName="-mt-1 -mr-1.5 text-faint hover:text-primary data-[state=open]:text-primary group-hover/card:text-secondary" />
      </div>
    </li>
  )
}
