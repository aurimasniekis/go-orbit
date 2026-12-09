import * as React from 'react'
import { Bell, Check, Send, Smartphone, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import type { Item } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import { formatFull, fromLocalInput } from '../dates'
import { useNotificationPrefs } from '../reminder-actions'
import {
  anchorOf,
  CHANNEL_IDS,
  CHANNEL_NAMES,
  defaultChannels,
  fireAtFor,
  formatReminderWhen,
  presetInput,
  REMINDER_PRESETS,
  type ChannelId,
  type ReminderAnchor,
  type ReminderInput,
} from '../reminders'
import { parseNatural } from './fields/DateField'

const CHANNEL_ICONS: Record<ChannelId, typeof Bell> = { telegram: Send, web_push: Smartphone, pulse: Zap }

interface ReminderFormProps {
  item: Pick<Item, 'id' | 'due_at' | 'start_at' | 'all_day'>
  /** Called with the reminder to create; the form closes after it. */
  onAdd: (input: ReminderInput) => void
  now?: Date
}

/**
 * ReminderForm is the "Add reminder" content (popover in the inspector,
 * dialog from the item menu): presets relative to the due or start time, an
 * exact date and time, a natural-language field, and the channels (defaulting
 * to the user's notification preferences).
 */
export function ReminderForm({ item, onAdd, now: nowProp }: ReminderFormProps) {
  const [fallbackNow] = React.useState(() => new Date())
  const now = nowProp ?? fallbackNow
  const prefs = useNotificationPrefs()
  const [channels, setChannels] = React.useState<ChannelId[] | null>(null)
  const effective = channels ?? defaultChannels(prefs.data)
  const [prefer, setPrefer] = React.useState<ReminderAnchor>('due_at')
  const anchor = anchorOf(item, prefer)
  const bothTimes = !!item.due_at && !!item.start_at
  const [words, setWords] = React.useState('')
  const [exact, setExact] = React.useState('')
  const parsed = React.useMemo(() => parseNatural(words, now), [words, now])
  const exactIso = exact ? fromLocalInput(exact) : null
  const noChannel = effective.length === 0
  const anchorWord = anchor === 'start_at' ? 'start' : 'due'
  const allPassed = REMINDER_PRESETS.every((p) => {
    const input = presetInput(p, item, anchor, effective)
    const fire = input ? fireAtFor(input, item) : null
    return fire !== null && new Date(fire).getTime() <= now.getTime()
  })

  const add = (input: ReminderInput | null) => {
    if (input && !noChannel) onAdd(input)
  }
  const absolute = (d: Date | string | null) => (d ? ({ at: typeof d === 'string' ? d : d.toISOString(), channels: effective } satisfies ReminderInput) : null)
  const toggle = (c: ChannelId) => setChannels((cur) => ((cur ?? effective).includes(c) ? (cur ?? effective).filter((x) => x !== c) : [...(cur ?? effective), c]))

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <p id="rem-presets" className="text-micro text-secondary">
            Relative to {anchor ? anchorWord : 'due'} time
          </p>
          {bothTimes && (
            <Segmented
              size="sm"
              label="Relative to"
              value={anchor === 'start_at' ? 'start_at' : 'due_at'}
              onValueChange={setPrefer}
              options={[
                { value: 'due_at', label: 'Due' },
                { value: 'start_at', label: 'Start' },
              ]}
            />
          )}
        </div>
        <div role="group" aria-labelledby="rem-presets" className="flex flex-col">
          {REMINDER_PRESETS.map((p) => {
            const input = presetInput(p, item, anchor, effective)
            const fire = input ? fireAtFor(input, item) : null
            const passed = fire !== null && new Date(fire).getTime() <= now.getTime()
            return (
              <button
                key={p.id}
                type="button"
                disabled={!input || noChannel || passed}
                onClick={() => add(input)}
                className="flex h-8 items-center gap-2 rounded-sm px-2 text-left text-[13px] text-secondary transition-colors hover:bg-elevated-hover hover:text-primary disabled:pointer-events-none disabled:opacity-45 pointer-coarse:h-11"
              >
                <span className="flex-1">{p.label}</span>
                {fire && <span className="font-mono text-micro text-secondary">{passed ? 'Passed' : formatReminderWhen(fire, now)}</span>}
              </button>
            )
          })}
        </div>
        {!anchor && <p className="mt-1.5 px-2 text-meta font-normal text-secondary">Set a due or start time to use these.</p>}
        {anchor && allPassed && <p className="mt-1.5 px-2 text-meta font-normal text-secondary">These times have passed. Pick a later time below.</p>}
      </div>

      <form
        className="flex flex-col gap-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          add(absolute(parsed))
        }}
      >
        <label htmlFor="rem-words" className="text-micro text-secondary">
          In words
        </label>
        <div className="flex gap-1.5">
          <Input id="rem-words" placeholder="Tomorrow 8am, Fri 17:30" value={words} onChange={(e) => setWords(e.target.value)} autoComplete="off" />
          <Button type="submit" disabled={!parsed || noChannel}>
            Add
          </Button>
        </div>
        <p className="text-meta font-normal text-secondary empty:hidden" aria-live="polite">
          {words ? (parsed ? formatFull(parsed) : 'Not a date I understand') : null}
        </p>
      </form>

      <form
        className="flex flex-col gap-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          add(absolute(exactIso))
        }}
      >
        <label htmlFor="rem-exact" className="text-micro text-secondary">
          Exact date and time
        </label>
        <div className="flex gap-1.5">
          <Input id="rem-exact" type="datetime-local" className="[color-scheme:dark]" value={exact} onChange={(e) => setExact(e.target.value)} />
          <Button type="submit" disabled={!exactIso || noChannel}>
            Add
          </Button>
        </div>
      </form>

      <fieldset>
        <legend className="mb-1.5 text-micro text-secondary">Send to</legend>
        <div className="flex flex-wrap gap-1.5">
          {CHANNEL_IDS.map((c) => {
            const on = effective.includes(c)
            const Icon = CHANNEL_ICONS[c]
            return (
              <button
                key={c}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(c)}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-meta transition-colors pointer-coarse:h-11 pointer-coarse:px-3.5',
                  on ? 'border-accent/30 bg-accent-soft text-accent-fg' : 'border-default bg-canvas text-secondary hover:text-secondary',
                )}
              >
                {on ? <Check className="size-3.5" strokeWidth={2} aria-hidden="true" /> : <Icon className="size-3.5" strokeWidth={1.75} aria-hidden="true" />}
                {CHANNEL_NAMES[c]}
              </button>
            )
          })}
        </div>
        <p className="mt-1.5 text-meta font-normal text-secondary" role={noChannel ? 'alert' : undefined}>
          {noChannel ? 'Pick at least one channel.' : 'Pulse only marks the event for automations.'}
        </p>
      </fieldset>
    </div>
  )
}
