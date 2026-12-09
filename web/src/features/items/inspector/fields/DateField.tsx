import * as React from 'react'
import * as chrono from 'chrono-node'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { formatFull, formatRelative, formatWhen, fromLocalInput, isOverdue, toLocalInput } from '../../dates'

interface DateFieldProps {
  /** Accessible name and visible field name, e.g. "Due". */
  label: string
  value: string | null
  allDay: boolean
  onChange: (iso: string | null) => void
  /** Overdue styling (due dates only). */
  warnPast?: boolean
  now: Date
}

/** parseNatural reads "tomorrow 9", "next fri", "15 nov 14:00" (chrono, forward-looking). */
export function parseNatural(text: string, now: Date): Date | null {
  const t = text.trim()
  if (!t) return null
  return chrono.en.GB.parseDate(t, now, { forwardDate: true }) ?? null
}

/**
 * DateField is a date row editor: shows "Today 14:00", opens a popover that
 * understands natural language ("tomorrow 9am"), has a native picker for
 * exact input, quick presets and Clear.
 */
export function DateField({ label, value, allDay, onChange, warnPast, now }: DateFieldProps) {
  const [open, setOpen] = React.useState(false)
  const [text, setText] = React.useState('')
  const parsed = React.useMemo(() => parseNatural(text, now), [text, now])
  const overdue = warnPast && isOverdue(value, { now, allDay })
  const set = (d: Date | null) => {
    onChange(d ? d.toISOString() : null)
    setOpen(false)
    setText('')
  }
  const at = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, allDay ? 0 : 9, 0)

  const trigger = (
    <button
      type="button"
      className={cn(
        'flex h-8 min-w-0 items-center rounded-md border border-transparent px-2 text-left text-[13px] transition-colors hover:border-default hover:bg-canvas data-[state=open]:border-default data-[state=open]:bg-canvas pointer-coarse:h-11',
        value ? (overdue ? 'text-urgent-fg' : 'text-primary') : 'text-muted',
      )}
    >
      <span className="sr-only">{label}: </span>
      <span className="truncate">{value ? formatWhen(value, { now, allDay }) : 'Add date'}</span>
    </button>
  )

  return (
    <div className="flex min-w-0 items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        {value ? (
          <Tooltip content={formatRelative(value, now)}>
            <PopoverTrigger asChild>{trigger}</PopoverTrigger>
          </Tooltip>
        ) : (
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        )}
        <PopoverContent className="w-72" aria-label={`${label} date`}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (parsed) set(parsed)
            }}
          >
            <Input
              autoFocus
              aria-label={`${label}, in words`}
              placeholder="Tomorrow 9:00, next Fri, 15 Nov"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <p className="mt-1.5 min-h-4 text-meta font-normal text-muted" aria-live="polite">
              {text ? (parsed ? `${formatFull(parsed, { allDay })} · press Enter` : 'Not a date I understand') : ' '}
            </p>
          </form>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Button size="sm" onClick={() => set(at(0))}>
              Today
            </Button>
            <Button size="sm" onClick={() => set(at(1))}>
              Tomorrow
            </Button>
            <Button size="sm" onClick={() => set(at(7))}>
              Next week
            </Button>
          </div>
          <label className="mt-3 block text-meta text-secondary">
            Exact {allDay ? 'date' : 'date and time'}
            <Input
              type={allDay ? 'date' : 'datetime-local'}
              className="mt-1 [color-scheme:dark]"
              value={toLocalInput(value, allDay)}
              onChange={(e) => {
                const iso = fromLocalInput(e.target.value)
                if (iso) onChange(iso)
              }}
            />
          </label>
        </PopoverContent>
      </Popover>
      {value && (
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-label={`Clear ${label.toLowerCase()}`}
          className="flex size-7 shrink-0 items-center justify-center rounded-sm text-faint transition-colors hover:bg-surface-hover hover:text-secondary pointer-coarse:size-10"
        >
          <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
