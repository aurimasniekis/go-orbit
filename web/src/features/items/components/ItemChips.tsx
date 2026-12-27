import type { ReactNode } from 'react'
import { Bell, CalendarClock, CloudUpload, Link2, Paperclip, Repeat, Sparkles } from 'lucide-react'
import { Chip } from '@/components/ui/chip'
import { Tooltip } from '@/components/ui/tooltip'
import type { Item, LabelKey } from '@/lib/api/types'
import { isPendingItem } from '@/lib/offline/items'
import { cn } from '@/lib/utils'
import { formatFull, formatRelative, formatWhen, isOverdue } from '../dates'
import { canBeOverdue, isFinished } from '../notes'
import { describeRule } from '../repeat'
import { keyName, labelValue, SOURCE_META } from '../labels'
import { linkHost, linkSite, linkTitle, safeHref } from '../links'
import { placeLabel } from '../places'
import { PlaceChip } from './PlaceChip'
import { formatReminderWhen, nextReminder } from '../reminders'

/** RepeatMarker is the small icon of a repeating item; the rule is its text for screen readers and on hover. */
export function RepeatMarker({ item, className }: { item: Pick<Item, 'repeat'>; className?: string }) {
  if (!item.repeat) return null
  const text = `Repeats ${describeRule(item.repeat)}`
  return (
    <span title={text} data-repeat-marker="" className={cn('inline-flex h-5 shrink-0 items-center text-muted', className)}>
      <Repeat className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
      <span className="sr-only">{text}</span>
    </span>
  )
}

export interface ItemChipsProps {
  item: Item
  labelKeys: Map<string, LabelKey>
  /** true: every label; a set: only these keys (View.visible_fields). */
  labels?: true | ReadonlySet<string>
  tags?: boolean
  source?: boolean
  /** Show a paperclip count for non-image attachments. */
  files?: boolean
  /** Hide the label of the key the view groups by (its header already says it). */
  hideLabel?: string
  /**
   * `always` shows a due chip whenever there is a due date (cards). `auto`
   * (list rows, whose time column shows the due date) shows only an
   * "Overdue" alert, or the due date when the time column shows the start.
   * `none` hides it.
   */
  due?: 'always' | 'auto' | 'none'
  /** Show the place chip. */
  place?: boolean
  /** Make the place chip a Maps link; false inside another interactive control (the Aisle checkbox). */
  placeLink?: boolean
  /** Show a bell chip with the next time a reminder fires. */
  reminders?: boolean
  /** Show a chip for the first link (its host; the preview's title and site in the tooltip). */
  links?: boolean
  /** Rendered before the chips, in the same wrapping line (the row time on phones). */
  lead?: ReactNode
  now?: Date
  className?: string
}

/**
 * ItemChips is the metadata row of an item (DESIGN.md "Item row"): due,
 * place, label values as their display names in the value's colour, #tags and
 * the source chip. Board, table and gallery layouts reuse it.
 */
export function ItemChips({ item, labelKeys, labels = true, tags = true, source = true, files = true, hideLabel, due = 'always', place = true, placeLink = true, reminders = true, links = false, lead, now = new Date(), className }: ItemChipsProps) {
  const overdue = canBeOverdue(item) && isOverdue(item.due_at, { now, allDay: item.all_day })
  const labelEntries = Object.entries(item.labels)
    .filter(([k]) => k !== hideLabel && (labels === true || labels.has(k)))
    .sort(([a], [b]) => (labelKeys.get(a)?.position ?? 1e9) - (labelKeys.get(b)?.position ?? 1e9) || a.localeCompare(b))
  const nonImages = item.attachments.filter((a) => a.kind !== 'image').length
  const sourceMeta = SOURCE_META[item.source]
  const showDue = !!item.due_at && (due === 'always' || (due === 'auto' && (overdue || !!item.start_at)))
  const dueOnlyAlert = due === 'auto' && !item.start_at
  const next = reminders ? nextReminder(item) : null
  const link = links ? item.links?.[0] : undefined
  const linkHref = link ? safeHref(link.url) : undefined
  const more = (item.links?.length ?? 0) - 1
  const chips = [
    lead,
    isPendingItem(item) && (
      <Chip key="pending" tone="tag" icon={CloudUpload} title="Created offline. It syncs when you are back online.">
        Waiting to sync
      </Chip>
    ),
    showDue && (
      <Tooltip key="due" content={`${formatFull(item.due_at, { allDay: item.all_day })} · ${formatRelative(item.due_at, now)}`}>
        <Chip tone={overdue ? 'urgent' : 'time'} icon={CalendarClock}>
          {overdue ? (dueOnlyAlert ? 'Overdue' : 'Overdue · ') : 'Due '}
          {overdue && dueOnlyAlert ? '' : formatWhen(item.due_at, { now, allDay: item.all_day })}
        </Chip>
      </Tooltip>
    ),
    // A finished item keeps its rule, but only the live one of the series repeats.
    !isFinished(item) && item.repeat && <RepeatMarker key="repeat" item={item} />,
    next && (
      <Tooltip key="reminder" content={`Reminder · ${formatFull(next.at)} · ${formatRelative(next.at, now)}`}>
        <Chip tone="time" icon={Bell}>
          <span className="sr-only">Reminder: </span>
          {formatReminderWhen(next.at, now)}
        </Chip>
      </Tooltip>
    ),
    place && item.place && placeLabel(item.place) && (
      <PlaceChip key="place" place={item.place} link={placeLink} />
    ),
    link && linkHref && (
      <Tooltip key="link" content={link.title || link.site ? `${linkTitle(link)} · ${linkSite(link)}` : link.url}>
        <a href={linkHref} target="_blank" rel="noreferrer noopener" className="inline-flex max-w-48 rounded-[6px] focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none" data-link-chip="">
          <Chip tone="neutral" icon={Link2} className="max-w-full text-secondary hover:text-primary">
            <span className="sr-only">Link: {link.title ? `${link.title}, ` : ''}</span>
            {linkHost(link.url)}
            {more > 0 ? ` +${more}` : ''}
          </Chip>
        </a>
      </Tooltip>
    ),
    ...labelEntries.map(([k, v]) => {
      const def = labelKeys.get(k)
      const lv = labelValue(def, v)
      return (
        <Chip key={`l:${k}`} tone={lv.tone} dot={lv.tone !== 'neutral'} title={`${keyName(k, def)}: ${lv.name}`}>
          <span className="sr-only">{keyName(k, def)}: </span>
          {lv.name}
        </Chip>
      )
    }),
    ...(tags ? item.tags.map((t) => <Chip key={`t:${t}`} tone="tag">{`#${t}`}</Chip>) : []),
    files && nonImages > 0 && (
      <Chip key="files" tone="neutral" icon={Paperclip} title={`${nonImages} ${nonImages === 1 ? 'file' : 'files'}`}>
        <span className="sr-only">Files: </span>
        {nonImages}
      </Chip>
    ),
    source && item.source !== 'user' && (
      <Chip key="source" tone={sourceMeta.tone} icon={item.source === 'mcp' ? Sparkles : undefined}>
        {sourceMeta.name}
      </Chip>
    ),
  ].filter(Boolean)
  if (chips.length === 0) return null
  return <div className={cn('flex min-w-0 flex-wrap items-center gap-1.5', className)}>{chips}</div>
}
