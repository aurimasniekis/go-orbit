import * as React from 'react'
import { AlarmClock, Bell, BellOff, BellRing, Plus, Send, Smartphone, X, Zap } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { Chip } from '@/components/ui/chip'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip } from '@/components/ui/tooltip'
import type { Item } from '@/lib/api/types'
import { useIsMobile } from '@/lib/platform'
import { cn } from '@/lib/utils'
import { formatFull, formatRelative, fromLocalInput } from '../dates'
import { useReminderActions } from '../reminder-actions'
import {
  channelNames,
  describeReminder,
  formatReminderWhen,
  isTempReminder,
  reminderSnoozeChoices,
  snoozeBody,
  type ChannelId,
  type Reminder,
} from '../reminders'
import { ReminderForm } from './ReminderForm'
import { Section } from './Section'

const CHANNEL_ICONS: Record<ChannelId, typeof Bell> = { telegram: Send, web_push: Smartphone, pulse: Zap }

/** RemindersSection lists an item's reminders (DESIGN.md "Inspector") with Add, Snooze and Remove. */
export function RemindersSection({ item, now }: { item: Item; now: Date }) {
  const actions = useReminderActions()
  const mobile = useIsMobile()
  const [adding, setAdding] = React.useState(false)
  const reminders = item.reminders ?? []
  const finished = item.status === 'done' || item.status === 'archived'

  const addButton = (
    <Button size="sm" variant="ghost" className="-mr-2 pointer-coarse:h-11" onClick={mobile ? () => setAdding(true) : undefined}>
      <Plus aria-hidden="true" /> Add reminder
    </Button>
  )
  const form = (
    <ReminderForm
      item={item}
      now={now}
      onAdd={(input) => {
        setAdding(false)
        void actions.add(item, input)
      }}
    />
  )

  const section = (
    <Section icon={Bell} title="Reminders" action={mobile ? addButton : <PopoverTrigger asChild>{addButton}</PopoverTrigger>}>
      {reminders.length === 0 ? (
        <p className="text-[13px] leading-5 text-secondary">No reminders. Add one to get a nudge on Telegram or as a push.</p>
      ) : (
        <ul className="flex flex-col gap-1.5" aria-label="Reminders">
          {reminders.map((r) => (
            <ReminderRow key={r.id} item={item} reminder={r} now={now} />
          ))}
        </ul>
      )}
      {finished && reminders.length > 0 && <p className="mt-2 text-meta font-normal text-secondary">Done items do not send reminders; reopening re-arms the ones that have not fired.</p>}
    </Section>
  )

  // Phones: a bottom sheet over the inspector, with room for the presets and the keyboard.
  if (mobile) {
    return (
      <>
        {section}
        <Dialog open={adding} onOpenChange={setAdding}>
          <DialogContent title="Add reminder" description={item.title} size="sm">
            {form}
          </DialogContent>
        </Dialog>
      </>
    )
  }
  // Desktop: the form opens beside the inspector, anchored to the whole section, so the list stays in view.
  return (
    <Popover open={adding} onOpenChange={setAdding}>
      <PopoverAnchor asChild>{section}</PopoverAnchor>
      <PopoverContent side="left" align="start" className="max-h-[var(--radix-popover-content-available-height)] w-80 overflow-y-auto" aria-label="Add reminder">
        {form}
      </PopoverContent>
    </Popover>
  )
}

function ReminderRow({ item, reminder: r, now }: { item: Item; reminder: Reminder; now: Date }) {
  const actions = useReminderActions()
  const d = describeReminder(r, now)
  const pending = isTempReminder(r)
  const Bellish = d.state === 'fired' ? BellRing : d.state === 'cancelled' || d.state === 'unscheduled' ? BellOff : Bell
  const [menu, setMenu] = React.useState(false)
  const [picking, setPicking] = React.useState(false)
  const fireIso = r.next_fire_at ?? r.fire_at
  const names = channelNames(r.channels)

  return (
    <li data-reminder-id={r.id} data-state={r.state} className={cn('flex items-start gap-2.5 rounded-md border border-subtle bg-canvas py-2 pr-1 pl-3', pending && 'opacity-70')}>
      <Bellish className={cn('mt-0.5 size-4 shrink-0', d.state === 'fired' ? 'text-location-fg' : d.state === 'scheduled' || d.state === 'snoozed' ? 'text-time-fg' : 'text-secondary')} strokeWidth={1.75} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {fireIso ? (
          <Tooltip content={`${formatFull(fireIso)} · ${formatRelative(fireIso, now)}`}>
            <p className="text-[13px] leading-5 text-primary">{d.summary}</p>
          </Tooltip>
        ) : (
          <p className="text-[13px] leading-5 text-primary">{d.summary}</p>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-1">
          <Chip tone={d.tone}>{d.stateText}</Chip>
          {names.map((c) => (
            <Chip key={c.id} tone="neutral" icon={CHANNEL_ICONS[c.id]}>
              {c.name}
            </Chip>
          ))}
        </div>
      </div>
      <div className="flex shrink-0 items-center">
        {d.canSnooze && (
          <Popover open={picking} onOpenChange={setPicking}>
            <DropdownMenu open={menu} onOpenChange={setMenu}>
              <PopoverAnchor asChild>
                <span className="inline-flex">
                  <DropdownMenuTrigger asChild>
                    <IconButton label="Snooze reminder" icon={<AlarmClock />} size="icon-sm" disabled={pending} className="pointer-coarse:size-11" tooltip={false} />
                  </DropdownMenuTrigger>
                </span>
              </PopoverAnchor>
              <DropdownMenuContent align="end" className="w-56" onCloseAutoFocus={(e) => e.preventDefault()}>
                <DropdownMenuLabel>Snooze until</DropdownMenuLabel>
                {reminderSnoozeChoices(now).map((c) => (
                  <DropdownMenuItem key={c.id} onSelect={() => void actions.snooze(item, r, c.at, snoozeBody(c))}>
                    {c.label}
                    <span className="ml-auto pl-3 font-mono text-micro text-secondary">{formatReminderWhen(c.at, now)}</span>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuItem onSelect={() => setPicking(true)}>Pick time…</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <PopoverContent align="end" className="w-72" aria-label="Snooze until a time">
              <PickTime
                now={now}
                submitLabel="Snooze"
                onPick={(at) => {
                  setPicking(false)
                  void actions.snooze(item, r, at, { until: at.toISOString() })
                }}
              />
            </PopoverContent>
          </Popover>
        )}
        <IconButton label="Remove reminder" icon={<X />} size="icon-sm" disabled={pending} onClick={() => void actions.remove(item, r)} className="pointer-coarse:size-11" tooltip={false} />
      </div>
    </li>
  )
}

/** PickTime is a date-and-time field with a submit button, for "Pick time…" in the snooze choices. */
export function PickTime({ onPick, submitLabel, now, autoFocus = true }: { onPick: (at: Date) => void; submitLabel: string; now: Date; autoFocus?: boolean }) {
  const [value, setValue] = React.useState('')
  const iso = value ? fromLocalInput(value) : null
  const at = iso ? new Date(iso) : null
  const past = !!at && at.getTime() <= now.getTime()
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault()
        if (at && !past) onPick(at)
      }}
    >
      <label htmlFor="snooze-pick" className="text-micro text-secondary">
        Date and time
      </label>
      <div className="flex gap-1.5">
        <Input id="snooze-pick" type="datetime-local" autoFocus={autoFocus} className="[color-scheme:dark]" value={value} onChange={(e) => setValue(e.target.value)} />
        <Button type="submit" variant="primary" disabled={!at || past}>
          {submitLabel}
        </Button>
      </div>
      <p className="min-h-4 text-meta font-normal text-secondary" aria-live="polite">
        {past ? 'That time has passed.' : at ? formatReminderWhen(at, now) : ' '}
      </p>
    </form>
  )
}
