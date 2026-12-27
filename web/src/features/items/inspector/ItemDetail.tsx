import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  Archive,
  ArchiveRestore,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  Check,
  CircleDot,
  Ellipsis,
  ExternalLink,
  Hash,
  Inbox,
  Link2,
  ListChecks,
  MapPin,
  RepeatOff,
  SearchX,
  Shapes,
  SkipForward,
  SquareCheck,
  StickyNote,
  Sun,
  Trash2,
  TriangleExclamationPoint,
  Undo2,
  Users,
  X,
} from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select'
import { Segmented } from '@/components/ui/segmented'
import { StatusToggle } from '@/components/ui/status-toggle'
import { Switch } from '@/components/ui/switch'
import { announce } from '@/lib/announce'
import type { Item, ItemStatus } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import { trashTiming } from '@/features/trash/timing'
import { removeItemFromLists } from '../cache'
import { ItemChips } from '../components/ItemChips'
import { NoteMarker } from '../components/ItemCheck'
import { itemLink } from '../components/ItemMenu'
import { firstImage, Thumb } from '../components/Thumb'
import { useItemActions } from '../mutations'
import { isNote } from '../notes'
import { isLiveRepeat, NOTE_NO_REPEAT } from '../repeat'
import { useLabelKeys } from '../queries'
import { NOTE_STATUS_ORDER, STATUS_META, STATUS_ORDER } from '../labels'
import { AttachmentsSection, useAttachmentUploader } from './AttachmentsSection'
import { BodyEditor } from './BodyEditor'
import { DateField } from './fields/DateField'
import { LabelFields } from './fields/LabelFields'
import { mapsUrl } from '../places'
import { PlaceField } from './fields/PlaceField'
import { TagsField } from './fields/TagsField'
import { CalendarSection } from './CalendarSection'
import { LinksSection } from './LinksSection'
import { RemindersSection } from './RemindersSection'
import { RepeatRow } from './RepeatRow'
import { DetailRow, Section } from './Section'
import { SourceSection } from './SourceSection'
import type { ItemEditor } from './useItemEditor'

interface ItemDetailProps {
  editor: ItemEditor
  onClose: () => void
  /** Desktop panel vs phone sheet (the sheet draws its own grab handle). */
  variant: 'panel' | 'sheet'
}

/**
 * ItemDetail is the inspector's content (DESIGN.md "Inspector"): editable
 * title, Markdown notes, Details with type-aware label editors, tags, place
 * and dates, then Reminders, Attachments, Calendar and Source. Everything
 * autosaves; "Saved" shows quietly, a conflict shows a banner.
 */
export default function ItemDetail({ editor, onClose, variant }: ItemDetailProps) {
  const item = editor.item
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Header editor={editor} onClose={onClose} variant={variant} />
      {editor.conflict && <ConflictBanner editor={editor} />}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {item ? (
          <Body item={item} editor={editor} />
        ) : editor.status === 'missing' ? (
          <EmptyState icon={SearchX} title="This item was deleted or is no longer shared with you." action={<Button onClick={onClose}>Close</Button>} />
        ) : editor.status === 'error' ? (
          <ErrorState title="Could not load this item" error={editor.error} />
        ) : (
          <DetailSkeleton />
        )}
      </div>
    </div>
  )
}

function Header({ editor, onClose, variant }: { editor: ItemEditor; onClose: () => void; variant: 'panel' | 'sheet' }) {
  const item = editor.item
  const actions = useItemActions()
  return (
    <div className={cn('flex h-12 shrink-0 items-center gap-1 border-b border-subtle pr-2 pl-5', variant === 'sheet' && 'h-11')}>
      <SaveIndicator state={editor.save} />
      <div className="ml-auto flex items-center gap-0.5">
        {item && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label="Item actions" icon={<Ellipsis />} size="icon-sm" tooltip={false} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem
                onSelect={() =>
                  void navigator.clipboard?.writeText(itemLink(item.id)).then(
                    () => announce('Link copied'),
                    () => announce('Could not copy the link', 'error'),
                  )
                }
              >
                <Link2 strokeWidth={1.75} /> Copy link
              </DropdownMenuItem>
              {!item.trashed_at && (
                <>
                  {isLiveRepeat(item) && (
                    <>
                      <DropdownMenuItem onSelect={() => void editor.run(() => actions.skip(item, editor.run))}>
                        <SkipForward strokeWidth={1.75} /> Skip this time
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => editor.edit({ repeat: null }, { immediate: true, onSaved: () => announce('Stopped repeating', 'success') })}>
                        <RepeatOff strokeWidth={1.75} /> Stop repeating
                      </DropdownMenuItem>
                    </>
                  )}
                  {/* A repeating item cannot become a note; the Kind row says why. */}
                  {!isLiveRepeat(item) && (
                    <DropdownMenuItem onSelect={() => editor.edit({ kind: isNote(item) ? 'task' : 'note' }, { immediate: true })}>
                      {isNote(item) ? <SquareCheck strokeWidth={1.75} /> : <StickyNote strokeWidth={1.75} />} {isNote(item) ? 'Turn into task' : 'Turn into note'}
                    </DropdownMenuItem>
                  )}
                  {isNote(item) && (
                    <DropdownMenuItem onSelect={() => editor.edit({ status: item.status === 'archived' ? 'open' : 'archived' }, { immediate: true })}>
                      {item.status === 'archived' ? <ArchiveRestore strokeWidth={1.75} /> : <Archive strokeWidth={1.75} />} {item.status === 'archived' ? 'Unarchive' : 'Archive'}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    destructive
                    onSelect={() => {
                      void editor.flush().finally(() => actions.remove(item))
                      onClose()
                    }}
                  >
                    <Trash2 strokeWidth={1.75} /> Delete
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <IconButton label="Close" shortcut="escape" icon={<X />} size="icon-sm" onClick={onClose} tooltipSide="left" />
      </div>
    </div>
  )
}

function SaveIndicator({ state }: { state: ItemEditor['save'] }) {
  const [visible, setVisible] = React.useState(false)
  React.useEffect(() => {
    if (state === 'saved') {
      setVisible(true)
      const t = setTimeout(() => setVisible(false), 3000)
      return () => clearTimeout(t)
    }
    setVisible(state === 'saving' || state === 'error')
  }, [state])
  return (
    <p role="status" className={cn('flex items-center gap-1.5 text-meta transition-opacity duration-300', visible ? 'opacity-100' : 'opacity-0', state === 'error' ? 'text-urgent-fg' : 'text-muted')}>
      {state === 'saved' && <Check className="size-3.5 text-location-fg" strokeWidth={2} aria-hidden="true" />}
      {state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : state === 'error' ? 'Not saved' : ''}
    </p>
  )
}

function ConflictBanner({ editor }: { editor: ItemEditor }) {
  const [busy, setBusy] = React.useState(false)
  const run = (fn: () => Promise<void>) => {
    setBusy(true)
    void fn().finally(() => setBusy(false))
  }
  return (
    <div role="alert" className="shrink-0 border-b border-time/25 bg-time-soft px-5 py-3">
      <p className="flex items-start gap-2 text-[13px] leading-5 text-primary">
        <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0 text-time-fg" strokeWidth={1.75} aria-hidden="true" />
        This item changed somewhere else while you were editing. Your edits are not saved yet.
      </p>
      <div className="mt-2.5 flex gap-2 pl-6">
        <Button size="sm" disabled={busy} onClick={() => run(editor.reload)}>
          Reload theirs
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(editor.overwrite)}>
          Keep mine
        </Button>
      </div>
    </div>
  )
}

function Body({ item, editor }: { item: Item; editor: ItemEditor }) {
  const qc = useQueryClient()
  const labelKeys = useLabelKeys()
  const uploader = useAttachmentUploader(item.id)
  const [viewing, setViewing] = React.useState<number | null>(null)
  const cover = firstImage(item)
  const [now] = React.useState(() => new Date())
  const [dragging, setDragging] = React.useState(false)
  const edit = editor.edit
  const actions = useItemActions()
  // Status goes through the save queue like every other edit, so a second tap or typing during the request is no conflict.
  // For a repeating item the actions then say what comes next and offer Undo.
  const setStatus = (status: ItemStatus) => {
    edit(
      { status },
      {
        immediate: true,
        onSaved: item.repeat
          ? (res, later) => {
              // Another change of status is waiting: only the last one is worth a message.
              if (later?.status === undefined && res.status === status) actions.statusSaved(item, res, editor.run)
            }
          : undefined,
      },
    )
  }
  const stopRepeating = () => edit({ repeat: null }, { immediate: true, onSaved: () => announce('Stopped repeating', 'success') })

  return (
    // Drop files anywhere on the inspector, or paste an image.
    <div
      className="relative min-h-full pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes('Files')) setDragging(true)
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false)
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        setDragging(false)
        uploader.upload(e.dataTransfer.files)
      }}
      onPaste={(e) => {
        if (e.clipboardData.files.length) {
          e.preventDefault()
          uploader.upload(e.clipboardData.files)
        }
      }}
    >
      {dragging && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-accent bg-accent-soft text-[13px] font-medium text-accent-fg">
          Drop to attach
        </div>
      )}

      {item.trashed_at && <TrashedBanner item={item} now={now} />}

      {/* A trashed item is read-only until it is restored. */}
      <div inert={!!item.trashed_at}>
      {item.triaged_at === null && (
        <div className="mx-5 mt-4 flex items-center gap-2 rounded-md border border-mcp/25 bg-mcp-soft py-1.5 pr-1.5 pl-3 text-[13px] text-mcp-fg">
          <Inbox className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span className="flex-1">In your Inbox</span>
          <Button
            size="sm"
            variant="ghost"
            className="text-mcp-fg hover:bg-mcp/15 hover:text-mcp-fg"
            onClick={() => {
              edit({ triaged: true }, { immediate: true })
              removeItemFromLists(qc, item.id, (p) => p.view === 'inbox')
            }}
          >
            Mark as reviewed
          </Button>
        </div>
      )}

      <div className="flex items-start gap-3 px-5 pt-4 pb-2">
        {isNote(item) ? (
          <NoteMarker item={item} className="mt-1" />
        ) : (
          <StatusToggle
            status={item.status === 'archived' ? 'done' : item.status}
            label={item.status === 'done' ? `Reopen ${item.title}` : `Complete ${item.title}`}
            onToggle={(next) => setStatus(next)}
            className="mt-1"
          />
        )}
        <TitleEditor value={item.title} onChange={(title) => edit({ title })} onCommit={() => void editor.flush()} />
        {cover && (
          <button
            type="button"
            onClick={() => setViewing(0)}
            aria-label={`View ${cover.filename}`}
            className="mt-0.5 shrink-0 rounded-sm transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <Thumb attachment={cover} size={56} className="rounded-md" />
          </button>
        )}
      </div>
      {/* Due, place and files have their own rows below; only who captured it is worth repeating here. */}
      <ItemChips item={item} labelKeys={labelKeys.byKey} labels={new Set()} tags={false} due="none" place={false} files={false} reminders={false} className="px-5 pb-3 pl-13 empty:hidden" now={now} />

      <BodyEditor value={item.body_md} onChange={(body_md) => edit({ body_md })} onDone={() => void editor.flush()} />

      <Section icon={ListChecks} title="Details">
        <div className="flex flex-col">
          <DetailRow icon={Shapes} label="Kind">
            <Segmented
              label="Kind"
              value={item.kind}
              onValueChange={(kind) => {
                if (kind === 'note' && isLiveRepeat(item)) announce(NOTE_NO_REPEAT, 'info')
                else edit({ kind }, { immediate: true })
              }}
              options={KIND_OPTIONS}
              className="ml-2 pointer-coarse:[&_button]:h-11"
            />
          </DetailRow>
          {isLiveRepeat(item) && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1 pl-7">
              <p className="min-w-0 flex-1 basis-40 text-meta text-muted">A repeating item cannot become a note.</p>
              <Button size="sm" variant="ghost" className="pointer-coarse:h-11" onClick={stopRepeating}>
                <RepeatOff aria-hidden="true" strokeWidth={1.75} /> Stop repeating
              </Button>
            </div>
          )}
          <DetailRow icon={CircleDot} label="Status" htmlFor="insp-status">
            <Select value={item.status} onValueChange={(v) => setStatus(v as ItemStatus)}>
              <SelectTrigger id="insp-status" className="h-8 w-auto border-transparent bg-transparent px-2 text-[13px] hover:bg-canvas">
                {STATUS_META[item.status].name}
              </SelectTrigger>
              <SelectContent className="min-w-40">
                {(isNote(item) ? NOTE_STATUS_ORDER : STATUS_ORDER).map((s) => (
                  <SelectItem key={s} value={s}>
                    {STATUS_META[s].name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </DetailRow>
          <DetailRow icon={CalendarClock} label="Due">
            <DateField label="Due" value={item.due_at} allDay={item.all_day} now={now} warnPast={item.status !== 'done' && !isNote(item)} onChange={(due_at) => edit({ due_at }, { immediate: true })} />
          </DetailRow>
          <RepeatRow item={item} onChange={(repeat) => edit({ repeat }, { immediate: true })} now={now} />
          <DetailRow icon={CalendarDays} label="Starts">
            <DateField label="Start" value={item.start_at} allDay={item.all_day} now={now} onChange={(start_at) => edit({ start_at }, { immediate: true })} />
          </DetailRow>
          <DetailRow icon={CalendarRange} label="Ends">
            <DateField label="End" value={item.end_at} allDay={item.all_day} now={now} onChange={(end_at) => edit({ end_at }, { immediate: true })} />
          </DetailRow>
          <DetailRow icon={Sun} label="All day" htmlFor="insp-allday">
            <Switch id="insp-allday" className="ml-2" checked={item.all_day} onCheckedChange={(all_day) => edit({ all_day }, { immediate: true })} />
          </DetailRow>
          <DetailRow icon={MapPin} label="Place">
            <div className="flex min-w-0 items-center gap-1">
              <PlaceField value={item.place} onChange={(place) => edit({ place }, { immediate: true })} />
              {mapsUrl(item.place) && (
                <a
                  href={mapsUrl(item.place)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open place in Google Maps"
                  title="Open in Google Maps"
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:text-primary focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none pointer-coarse:size-11"
                  onClick={(e) => e.stopPropagation()}
                >
                  <ExternalLink className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </a>
              )}
            </div>
          </DetailRow>
          <DetailRow icon={Hash} label="Tags" htmlFor="insp-tags" className="items-start [&>svg]:mt-2.5 [&>label]:mt-2 pointer-coarse:[&>svg]:mt-3.5 pointer-coarse:[&>label]:mt-3">
            <TagsField id="insp-tags" tags={item.tags} onChange={(tags) => edit({ tags }, { immediate: true })} />
          </DetailRow>
          <DetailRow icon={Users} label="Household" htmlFor="insp-household">
            <Switch id="insp-household" className="ml-2" checked={item.visibility === 'household'} onCheckedChange={(on) => edit({ visibility: on ? 'household' : 'private' }, { immediate: true })} />
            <span className="ml-2 truncate text-meta font-normal text-muted">{item.visibility === 'household' ? 'Everyone at home sees it' : 'Only you'}</span>
          </DetailRow>
          <div className="mt-2 border-t border-subtle pt-2">
            <LabelFields
              item={item}
              labelKeys={labelKeys.byKey}
              keyList={labelKeys.list}
              onSet={(k, v) => edit({ set_labels: { [k]: v } }, { immediate: true })}
              onUnset={(k) => edit({ unset_labels: [k] }, { immediate: true })}
            />
          </div>
        </div>
      </Section>

      <LinksSection item={item} />

      <RemindersSection item={item} now={now} />

      <AttachmentsSection item={item} uploader={uploader} viewing={viewing} onViewing={setViewing} />

      <CalendarSection item={item} />

      <SourceSection item={item} now={now} />
      </div>
    </div>
  )
}

const KIND_OPTIONS: { value: Item['kind']; label: string }[] = [
  { value: 'task', label: 'Task' },
  { value: 'note', label: 'Note' },
]

/** TrashedBanner: the item is in the trash; Restore puts it back as it was. */
function TrashedBanner({ item, now }: { item: Item; now: Date }) {
  const actions = useItemActions()
  const [busy, setBusy] = React.useState(false)
  return (
    <div className="mx-5 mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-urgent/25 bg-urgent-soft py-2 pr-2 pl-3 text-[13px] text-primary">
      <p className="flex min-w-0 flex-1 basis-40 items-start gap-2 leading-5">
        <Trash2 className="mt-0.5 size-4 shrink-0 text-urgent-fg" strokeWidth={1.75} aria-hidden="true" />
        <span>
          This item is in the trash.
          <span className="block text-meta font-normal text-muted">{trashTiming(item, now)}</span>
        </span>
      </p>
      <Button
        size="md"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          void actions.restore(item).finally(() => setBusy(false))
        }}
      >
        <Undo2 aria-hidden="true" /> Restore
      </Button>
    </div>
  )
}

/** TitleEditor: the item title as an inline, auto-growing field; Enter finishes, newlines become spaces. */
function TitleEditor({ value, onChange, onCommit }: { value: string; onChange: (t: string) => void; onCommit: () => void }) {
  const [text, setText] = React.useState(value)
  const focused = React.useRef(false)
  const ref = React.useRef<HTMLTextAreaElement>(null)
  React.useEffect(() => {
    if (!focused.current) setText(value)
  }, [value])
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [text])
  return (
    <textarea
      ref={ref}
      aria-label="Title"
      rows={1}
      value={text}
      maxLength={500}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false
        if (!text.trim()) setText(value)
        onCommit()
      }}
      onChange={(e) => {
        const t = e.target.value.replace(/\s*\n+\s*/g, ' ')
        setText(t)
        if (t.trim()) onChange(t.trim())
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
      className="-mx-1.5 min-w-0 flex-1 resize-none overflow-hidden rounded-md border border-transparent bg-transparent px-1.5 text-title text-primary transition-colors outline-none hover:border-default focus:border-default focus:bg-canvas pointer-coarse:text-[20px]"
    />
  )
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-3 px-5 py-5" aria-busy="true" aria-label="Loading item">
      <Skeleton className="h-7 w-3/4" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-2/3" />
      <div className="mt-4 flex flex-col gap-2.5">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-6 w-full" />
        ))}
      </div>
    </div>
  )
}
