import * as React from 'react'
import { AlarmClock, Archive, ArchiveRestore, Bell, Check, Ellipsis, Inbox, Link2, PanelRightOpen, RepeatOff, RotateCcw, SkipForward, SquareCheck, StickyNote, Trash2 } from 'lucide-react'
import { IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { announce } from '@/lib/announce'
import type { Item } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import type { ItemActions } from '../mutations'
import { isNote } from '../notes'
import { isLiveRepeat } from '../repeat'
import { snoozeTarget } from '../reminders'
import type { ReminderDialogMode } from '../inspector/ReminderDialog'

const ReminderDialog = React.lazy(() => import('../inspector/ReminderDialog'))

/** ItemReminderDialog mounts the lazy Remind me / Snooze dialog for an item (the menu and the row swipe share it). */
export function ItemReminderDialog({ item, actions, mode, onClose }: { item: Item; actions: ItemActions; mode: ReminderDialogMode; onClose: () => void }) {
  return (
    // Portalled clicks still bubble through React to the row, which would open the inspector.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <span className="contents" onClick={(e) => e.stopPropagation()}>
      <React.Suspense fallback={null}>
        <ReminderDialog item={item} mode={mode} onClose={onClose} onMoveDue={(at) => void actions.update(item, { due_at: at.toISOString(), all_day: false })} />
      </React.Suspense>
    </span>
  )
}

interface ItemMenuProps {
  item: Item
  actions: ItemActions
  onOpen?: () => void
  onDeleted?: () => void
  className?: string
  align?: 'start' | 'end'
  /** Controlled open state (the swipe "More" action opens it). */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  triggerClassName?: string
  /** Extra menu items after "Open" (e.g. the board's "Move to…"). */
  extra?: React.ReactNode
}

/** itemLink is the shareable URL of an item: the current page with ?item=. */
export function itemLink(id: string): string {
  const u = new URL(window.location.href)
  u.searchParams.set('item', id)
  return u.toString()
}

/** ItemMenu is the row and inspector `…` menu: open, done/reopen (archive for a note), task/note, triage, snooze, copy link, delete. */
export function ItemMenu({ item, actions, onOpen, onDeleted, className, align = 'end', open, onOpenChange, triggerClassName, extra }: ItemMenuProps) {
  const done = item.status === 'done'
  const note = isNote(item)
  const archived = item.status === 'archived'
  const [dialog, setDialog] = React.useState<ReminderDialogMode | null>(null)
  return (
    <>
      <DropdownMenu open={open} onOpenChange={onOpenChange}>
        <DropdownMenuTrigger asChild>
          <IconButton label={`More actions for ${item.title}`} icon={<Ellipsis />} size="icon-sm" tooltip={false} className={cn('pointer-coarse:size-11', triggerClassName)} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align={align} className={cn('w-60', className)} onCloseAutoFocus={(e) => e.preventDefault()}>
          {onOpen && (
            <DropdownMenuItem onSelect={onOpen} shortcut="enter">
              <PanelRightOpen strokeWidth={1.75} /> Open
            </DropdownMenuItem>
          )}
          {extra}
          {note ? (
            <DropdownMenuItem onSelect={() => void (archived ? actions.reopen(item) : actions.update(item, { status: 'archived' }))}>
              {archived ? <ArchiveRestore strokeWidth={1.75} /> : <Archive strokeWidth={1.75} />} {archived ? 'Unarchive' : 'Archive'}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => void actions.toggleDone(item)} shortcut="x">
              {done ? <RotateCcw strokeWidth={1.75} /> : <Check strokeWidth={1.75} />} {done ? 'Reopen' : 'Mark done'}
            </DropdownMenuItem>
          )}
          {isLiveRepeat(item) && (
            <>
              <DropdownMenuItem onSelect={() => void actions.skip(item)}>
                <SkipForward strokeWidth={1.75} /> Skip this time
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void actions.stopRepeating(item)}>
                <RepeatOff strokeWidth={1.75} /> Stop repeating
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem onSelect={() => void actions.update(item, { kind: note ? 'task' : 'note' })}>
            {note ? <SquareCheck strokeWidth={1.75} /> : <StickyNote strokeWidth={1.75} />} {note ? 'Turn into task' : 'Turn into note'}
          </DropdownMenuItem>
          {item.triaged_at === null ? (
            <DropdownMenuItem onSelect={() => void actions.triage(item)} shortcut="e">
              <Inbox strokeWidth={1.75} /> Move out of Inbox
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => void actions.untriage(item)}>
              <Inbox strokeWidth={1.75} /> Move to Inbox
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setDialog('snooze')}>
            <AlarmClock strokeWidth={1.75} /> Snooze…
            <span className="ml-auto pl-3 text-micro text-muted">{snoozeTarget(item) ? 'reminder' : 'due date'}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog('remind')}>
            <Bell strokeWidth={1.75} /> Remind me…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              void navigator.clipboard?.writeText(itemLink(item.id)).then(
                () => announce('Link copied'),
                () => announce('Could not copy the link', 'error'),
              )
            }}
          >
            <Link2 strokeWidth={1.75} /> Copy link
          </DropdownMenuItem>
          <DropdownMenuItem destructive onSelect={() => actions.remove(item, { onRemoved: onDeleted })}>
            <Trash2 strokeWidth={1.75} /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog && <ItemReminderDialog item={item} actions={actions} mode={dialog} onClose={() => setDialog(null)} />}
    </>
  )
}
