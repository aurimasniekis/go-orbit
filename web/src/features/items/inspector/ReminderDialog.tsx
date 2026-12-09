import * as React from 'react'
import { AlarmClock, CalendarClock } from 'lucide-react'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import type { Item } from '@/lib/api/types'
import { formatWhen } from '../dates'
import { useReminderActions } from '../reminder-actions'
import { formatReminderWhen, reminderSnoozeChoices, snoozeBody, snoozeTarget } from '../reminders'
import { snoozeOptions } from '../snooze'
import { PickTime } from './RemindersSection'
import { ReminderForm } from './ReminderForm'

export type ReminderDialogMode = 'remind' | 'snooze'

interface ReminderDialogProps {
  item: Item
  mode: ReminderDialogMode
  onClose: () => void
  /** Moves the item's due date (Snooze… on an item without reminders). */
  onMoveDue: (at: Date) => void
}

/**
 * ReminderDialog serves the item menu's "Remind me…" (add a reminder) and the
 * one "Snooze…" entry. Snooze acts on what the item has: an item with a
 * reminder still to fire (or one that fired) gets that reminder snoozed and
 * keeps its due date; an item without reminders has its due date moved. The
 * title and the sentence under it say which. Mount it only while open.
 */
export default function ReminderDialog({ item, mode, onClose, onMoveDue }: ReminderDialogProps) {
  const actions = useReminderActions()
  const [now] = React.useState(() => new Date())
  const target = mode === 'snooze' ? snoozeTarget(item) : null

  if (mode === 'remind') {
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent title="Remind me" description={item.title} size="sm">
          <ReminderForm
            item={item}
            now={now}
            onAdd={(input) => {
              onClose()
              void actions.add(item, input)
            }}
          />
        </DialogContent>
      </Dialog>
    )
  }

  if (target) {
    const snooze = (at: Date, body: Parameters<typeof actions.snooze>[3]) => {
      onClose()
      // A fired reminder goes through the item's snooze (the server picks the latest fired one).
      if (target.state === 'fired') void actions.snoozeItem(item, at, body)
      else void actions.snooze(item, target, at, body)
    }
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent title="Snooze reminder" description="Your reminder fires again at the time you pick. The due date stays as it is." size="sm">
          <div className="flex flex-col gap-4">
            <ChoiceList>
              {reminderSnoozeChoices(now).map((c) => (
                <Choice key={c.id} icon={AlarmClock} label={c.label} when={formatReminderWhen(c.at, now)} onClick={() => snooze(c.at, snoozeBody(c))} />
              ))}
            </ChoiceList>
            <PickTime now={now} submitLabel="Snooze" autoFocus={false} onPick={(at) => snooze(at, { until: at.toISOString() })} />
          </div>
        </DialogContent>
      </Dialog>
    )
  }

  const move = (at: Date) => {
    onClose()
    onMoveDue(at)
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Snooze item"
        description={`${item.due_at ? 'Moves the due date' : 'Sets a due date'} to the time you pick. No reminder is added; use Remind me… for a notification.`}
        size="sm"
      >
        <div className="flex flex-col gap-4">
          <ChoiceList>
            {snoozeOptions(now).map((o) => (
              <Choice key={o.id} icon={CalendarClock} label={o.label} when={formatWhen(o.at, { now })} onClick={() => move(o.at)} />
            ))}
          </ChoiceList>
          <PickTime now={now} submitLabel="Move" autoFocus={false} onPick={move} />
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ChoiceList({ children }: { children: React.ReactNode }) {
  return <div className="-mx-1 flex flex-col">{children}</div>
}

function Choice({ icon: Icon, label, when, onClick }: { icon: typeof AlarmClock; label: string; when: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-9 items-center gap-2.5 rounded-sm px-2 text-left text-[13px] text-secondary transition-colors hover:bg-elevated-hover hover:text-primary pointer-coarse:h-11"
    >
      <Icon className="size-4 text-muted" strokeWidth={1.75} aria-hidden="true" />
      <span className="flex-1">{label}</span>
      {/* The time is left out when the label already says it ("Tomorrow 9:00"). */}
      {when !== label && <span className="font-mono text-micro text-muted">{when}</span>}
    </button>
  )
}
