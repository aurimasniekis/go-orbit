import * as React from 'react'
import { Select as S } from 'radix-ui'
import { AudioLines, CalendarClock, ChevronDown, FileText, Image as ImageIcon, Sparkles } from 'lucide-react'
import { Chip, toneDot } from '@/components/ui/chip'
import { SelectContent, SelectItem } from '@/components/ui/select'
import { Tooltip } from '@/components/ui/tooltip'
import { PlaceChip } from '@/features/items/components/PlaceChip'
import { placeLabel } from '@/features/items/places'
import { firstImage, Thumb } from '@/features/items/components/Thumb'
import { formatFull, formatRelative, formatWhen, isOverdue } from '@/features/items/dates'
import { colorTone, keyName, labelValue, SOURCE_META, NOTE_STATUS_ORDER, STATUS_META, STATUS_ORDER } from '@/features/items/labels'
import type { ItemActions } from '@/features/items/mutations'
import { canBeOverdue, isNote } from '@/features/items/notes'
import { announce } from '@/lib/announce'
import type { Item, ItemStatus, LabelKey } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import { durationMinutes } from '../../sorting'
import { TitleLink } from '../shared'

export interface CellContext {
  item: Item
  labelKeys: Map<string, LabelKey>
  actions: ItemActions
  now: Date
  onOpen: (id: string) => void
  onSelect: (id: string) => void
  compact: boolean
}

/** CellContent renders one column of a row; label, status cells edit in place. */
export function CellContent({ id, ctx }: { id: string; ctx: CellContext }) {
  const { item } = ctx
  if (id === 'title') return <TitleCell ctx={ctx} />
  if (id === 'status') return <StatusCell ctx={ctx} />
  if (id.startsWith('labels.')) return <LabelCell keyName={id.slice(7)} ctx={ctx} />
  switch (id) {
    case 'tags':
      return item.tags.length ? (
        <span className="flex min-w-0 items-center gap-1 overflow-hidden">
          {item.tags.map((t) => (
            <Chip key={t} tone="tag" className="px-0.5">{`#${t}`}</Chip>
          ))}
        </span>
      ) : (
        <Empty />
      )
    case 'mentions':
      return item.mentions.length ? <span className="truncate text-[13px] text-secondary">{item.mentions.map((m) => `@${m}`).join(' ')}</span> : <Empty />
    case 'due_at':
    case 'start_at':
    case 'end_at':
    case 'created_at':
    case 'updated_at':
      return <DateCell value={item[id]} ctx={ctx} due={id === 'due_at'} />
    case 'place':
      return item.place && placeLabel(item.place) ? (
        <PlaceChip place={item.place} />
      ) : (
        <Empty />
      )
    case 'source': {
      const m = SOURCE_META[item.source]
      return item.source === 'user' ? <span className="text-[13px] text-muted">You</span> : <Chip tone={m.tone} icon={item.source === 'mcp' ? Sparkles : undefined}>{m.name}</Chip>
    }
    case 'attachments': {
      if (!item.attachments.length) return <Empty />
      const kind = item.attachments[0]!.kind
      const Icon = kind === 'image' ? ImageIcon : kind === 'audio' ? AudioLines : FileText
      return (
        <span className="inline-flex items-center gap-1.5 text-[13px] text-secondary">
          <Icon className="size-4 text-muted" strokeWidth={1.75} aria-hidden="true" />
          <span className="font-mono tabular">{item.attachments.length}</span>
          <span className="sr-only">{item.attachments.length === 1 ? 'file' : 'files'}</span>
        </span>
      )
    }
  }
  return <Empty />
}

function Empty() {
  return (
    <span aria-hidden="true" className="text-faint">
      –
    </span>
  )
}

function TitleCell({ ctx }: { ctx: CellContext }) {
  const thumb = firstImage(ctx.item)
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      {thumb ? <Thumb attachment={thumb} size={ctx.compact ? 22 : 28} /> : null}
      <TitleLink item={ctx.item} onOpen={ctx.onOpen} onSelect={ctx.onSelect} className="min-w-0 truncate" />
    </span>
  )
}

function DateCell({ value, ctx, due }: { value: string | null; ctx: CellContext; due?: boolean }) {
  if (!value) return <Empty />
  const overdue = due && canBeOverdue(ctx.item) && isOverdue(value, { now: ctx.now, allDay: ctx.item.all_day })
  return (
    <Tooltip content={`${formatFull(value, { allDay: ctx.item.all_day })} · ${formatRelative(value, ctx.now)}`}>
      <time dateTime={value} className={cn('inline-flex items-center gap-1.5 font-mono text-micro whitespace-nowrap tabular', overdue ? 'text-urgent-fg' : 'text-secondary')}>
        {due && <CalendarClock className="size-3.5 shrink-0 opacity-70" strokeWidth={1.75} aria-hidden="true" />}
        {formatWhen(value, { now: ctx.now, allDay: ctx.item.all_day })}
      </time>
    </Tooltip>
  )
}

const ghostTrigger = cn(
  'inline-flex h-7 max-w-full min-w-0 items-center gap-1 rounded-sm border border-transparent px-1 text-left outline-none transition-colors duration-150 ease-orbit',
  'hover:border-default hover:bg-surface-hover focus-visible:border-accent data-[state=open]:border-default data-[state=open]:bg-surface-hover pointer-coarse:h-10',
)

function StatusCell({ ctx }: { ctx: CellContext }) {
  const { item } = ctx
  const meta = STATUS_META[item.status]
  return (
    <S.Root value={item.status} onValueChange={(v) => v !== item.status && void ctx.actions.update(item, { status: v as ItemStatus })}>
      <S.Trigger aria-label={`Status of ${item.title}: ${meta.name}`} className={ghostTrigger}>
        <Chip tone={meta.tone} dot>
          {meta.name}
        </Chip>
        <ChevronDown className="size-3.5 shrink-0 text-faint" strokeWidth={1.75} aria-hidden="true" />
      </S.Trigger>
      <SelectContent>
        {(isNote(item) ? NOTE_STATUS_ORDER : STATUS_ORDER).map((s) => (
          <SelectItem key={s} value={s}>
            {STATUS_META[s].name}
          </SelectItem>
        ))}
      </SelectContent>
    </S.Root>
  )
}

const NONE = '__none'

function LabelCell({ keyName: key, ctx }: { keyName: string; ctx: CellContext }) {
  const { item } = ctx
  const def = ctx.labelKeys.get(key)
  const value = item.labels[key]
  const name = keyName(key, def)
  const commit = (next: string) => {
    const v = next.trim()
    if (v === (value ?? '')) return
    void ctx.actions.update(item, v ? { set_labels: { [key]: v } } : { unset_labels: [key] })
  }

  if (def?.type === 'enum' && def.values.length) {
    const lv = value !== undefined ? labelValue(def, value) : null
    const known = value === undefined || def.values.some((v) => v.value === value)
    return (
      <S.Root value={value ?? NONE} onValueChange={(v) => commit(v === NONE ? '' : v)}>
        <S.Trigger aria-label={`${name} of ${item.title}: ${lv?.name ?? 'none'}`} className={ghostTrigger}>
          {lv ? (
            <Chip tone={lv.tone} dot={lv.tone !== 'neutral'}>
              {lv.name}
            </Chip>
          ) : (
            <span className="px-0.5 text-faint">–</span>
          )}
          <ChevronDown className="size-3.5 shrink-0 text-faint" strokeWidth={1.75} aria-hidden="true" />
        </S.Trigger>
        <SelectContent>
          <SelectItem value={NONE}>
            <span className="text-muted">No {name.toLowerCase()}</span>
          </SelectItem>
          {!known && value !== undefined && <SelectItem value={value}>{value}</SelectItem>}
          {def.values.map((v) => (
            <SelectItem key={v.value} value={v.value}>
              <span className="flex items-center gap-2">
                <span aria-hidden="true" className={cn('size-1.5 rounded-full', toneDot[colorTone(v.color)])} />
                {v.name || v.value}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </S.Root>
    )
  }

  if (def?.type === 'number') return <InlineInput label={`${name} of ${item.title}`} value={value ?? ''} type="number" mono onCommit={commit} />
  if (def?.type === 'date') return <InlineInput label={`${name} of ${item.title}`} value={value ?? ''} type="date" mono onCommit={commit} />
  if (def?.type === 'duration')
    return (
      <InlineInput
        label={`${name} of ${item.title}`}
        value={value ?? ''}
        mono
        placeholder="1h30m"
        validate={(v) => (v.trim() === '' || durationMinutes(v) !== null ? null : 'Use a duration like 45m, 2h or 1h30m.')}
        onCommit={commit}
      />
    )
  return <InlineInput label={`${name} of ${item.title}`} value={value ?? ''} onCommit={commit} />
}

/**
 * InlineInput edits a value in place: it looks like text until hovered or
 * focused, saves on Enter or blur, and Escape puts the old value back.
 */
function InlineInput({
  label,
  value,
  type = 'text',
  mono,
  placeholder,
  validate,
  onCommit,
}: {
  label: string
  value: string
  type?: 'text' | 'number' | 'date'
  mono?: boolean
  placeholder?: string
  validate?: (v: string) => string | null
  onCommit: (v: string) => void
}) {
  const [draft, setDraft] = React.useState(value)
  const [error, setError] = React.useState<string | null>(null)
  const cancelled = React.useRef(false)
  React.useEffect(() => setDraft(value), [value])
  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false
      return
    }
    const err = validate?.(draft) ?? null
    if (err) {
      setError(err)
      announce(err, 'error')
      setDraft(value)
      return
    }
    setError(null)
    onCommit(draft)
  }
  return (
    <input
      type={type}
      value={draft}
      placeholder={placeholder ?? '–'}
      aria-label={label}
      aria-invalid={!!error || undefined}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          cancelled.current = true
          setDraft(value)
          e.currentTarget.blur()
        }
      }}
      className={cn(
        'h-7 w-full min-w-0 rounded-sm border border-transparent bg-transparent px-1.5 text-[13px] text-primary outline-none transition-colors duration-150 ease-orbit placeholder:text-faint',
        'hover:border-default hover:bg-surface-hover focus:border-accent focus:bg-surface pointer-coarse:h-10',
        '[color-scheme:dark] [&::-webkit-inner-spin-button]:appearance-none',
        mono && 'font-mono text-micro tabular',
        error && 'border-urgent/60',
      )}
    />
  )
}
