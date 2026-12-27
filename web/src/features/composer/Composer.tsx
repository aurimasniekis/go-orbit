import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { closeCompletion, completionStatus } from '@codemirror/autocomplete'
import type { EditorView } from '@codemirror/view'
import { Camera, Code, Image, Mic, Paperclip } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { KbdCombo } from '@/components/ui/kbd'
import { Segmented } from '@/components/ui/segmented'
import { announce } from '@/lib/announce'
import { cn } from '@/lib/utils'
import { fetchMentions, fetchTags, labelKeysQuery } from './api'
import { AttachmentStrip } from './AttachmentStrip'
import { applyChanges, removalChanges, tokenChips, type TokenChip } from './chips'
import { takePrefill, useComposer, type ComposerIntent } from './composer-store'
import { analyse, repeatPlan } from './create'
import type { DatePhrase } from './dates'
import { ComposerEditor } from './editor/ComposerEditor'
import { kindChoice, type KindChoice } from './editor/extensions'
import { addFiles, dismissDate, draftStore, followViewKind, holdViewKind, MAX_ATTACHMENTS, pruneStaleUploads, setDateRole, setDraftKind, setDraftText, setRepeatBasis, startDraft, useDraft } from './state'
import { useLinkPreview } from './link-preview'
import { TokenChips } from './TokenChips'
import { useComposerSubmit } from './useCreateItem'

export interface ComposerProps {
  mobile: boolean
  intent: ComposerIntent
  /** Receives a function that closes an open autocomplete list (true when it did), for Escape. */
  onPopupCloser?: (fn: (() => boolean) | null) => void
}

const HINT_ID = 'composer-hint'

const KIND_OPTIONS: { value: 'task' | 'note'; label: string }[] = [
  { value: 'task', label: 'Task' },
  { value: 'note', label: 'Note' },
]

/** useNow ticks every minute so "Today 14:00" stays right while the composer is open. */
function useNow() {
  const [now, setNow] = React.useState(() => new Date())
  React.useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(id)
  }, [])
  return now
}

/**
 * Composer: write an item like a prompt. The first line is the title, the
 * rest Markdown notes; `key=value`, `#tags`, `@people`, links and dates such
 * as "fri 14:00" are understood as you type and mirrored as chips. Files are
 * pasted, dropped or picked and upload at once. ⌘↵ creates, ⇧⌘↵ creates and
 * keeps the composer open.
 */
export default function Composer({ mobile, intent, onPopupCloser }: ComposerProps) {
  const text = useDraft((s) => s.text)
  const dismissed = useDraft((s) => s.dismissedDates)
  const roles = useDraft((s) => s.dateRoles)
  const uploads = useDraft((s) => s.uploads)
  const { data: labelKeys, dataUpdatedAt: keysAt } = useQuery(labelKeysQuery)
  const now = useNow()
  const [error, setError] = React.useState<string | null>(null)
  const [dragging, setDragging] = React.useState(false)
  const view = React.useRef<EditorView | null>(null)
  const [viewReady, setViewReady] = React.useState(false)
  const seq = useComposer((s) => s.seq)
  const submit = useComposerSubmit()

  const defaults = useComposer((s) => s.defaults)
  const chosenKind = useDraft((s) => s.kind)
  const viewKind = useDraft((s) => s.viewKind)
  const kind = chosenKind ?? viewKind ?? defaults.kind

  // A prefill (the palette's "Capture: …") replaces the text as an edit, so
  // ⌘Z brings back the draft it replaced. Without one, an untouched draft
  // starts with the view's text.
  const replaceText = React.useCallback((t: string, before?: KindChoice) => {
    const v = view.current
    if (!v || t === v.state.doc.toString()) return
    v.dispatch({
      changes: { from: 0, to: v.state.doc.length, insert: t },
      selection: { anchor: t.length },
      effects: before ? kindChoice.of({ from: before, to: {} }) : undefined,
    })
  }, [])
  React.useEffect(() => {
    if (!view.current) return
    const prefill = takePrefill()
    const { kind, viewKind } = draftStore.state
    // What replaces the draft follows this view, not an earlier draft's kind.
    if (prefill !== null) followViewKind()
    const start = startDraft(defaults.text)
    const t = prefill ?? start
    if (t !== null) replaceText(t, prefill !== null ? { kind, viewKind } : undefined)
  }, [seq, viewReady, defaults.text, replaceText])

  React.useEffect(() => holdViewKind(defaults.kind), [text, uploads.length, seq, defaults.kind])

  const repeatBases = useDraft((s) => s.repeatBases)
  const analysis = React.useMemo(() => analyse(text, now, dismissed, kind !== 'note'), [text, now, dismissed, kind])
  const repeat = repeatPlan(analysis, now, roles, repeatBases)
  const chips = React.useMemo(() => tokenChips(analysis.parsed.tokens), [analysis])
  const firstUrl = chips.find((c) => c.kind === 'url')?.value
  const preview = useLinkPreview(firstUrl)
  const date = analysis.date
  const dateRole = date ? (roles[date.key] ?? date.role) : 'due'
  const uploading = uploads.some((u) => u.status === 'uploading')

  React.useEffect(() => setError(null), [text, uploads.length])
  React.useEffect(() => {
    const ac = new AbortController()
    void pruneStaleUploads(ac.signal)
    return () => ac.abort()
  }, [])

  const onFiles = React.useCallback((files: File[]) => {
    if (!files.length) return
    const added = addFiles(files)
    if (added < files.length) announce(`An item takes up to ${MAX_ATTACHMENTS} attachments.`, 'error')
  }, [])

  const onSubmit = (keepOpen: boolean) => {
    const chosen = draftStore.state.kind
    const r = submit(keepOpen)
    if (!r.ok) setError(r.error)
    else if (keepOpen) {
      // The next item starts like the first.
      const start = startDraft(defaults.text)
      if (start !== null) {
        setDraftText(start)
        replaceText(start)
      }
      if (chosen) setDraftKind(chosen)
      view.current?.focus()
    }
    return true
  }

  const removeChip = (chip: TokenChip) => {
    const changes = removalChanges(draftStore.state.text, chip.ranges)
    const v = view.current
    if (v) v.dispatch({ changes, userEvent: 'delete' })
    else setDraftText(applyChanges(draftStore.state.text, changes))
  }

  const insertCodeBlock = () => {
    const v = view.current
    if (!v) return
    // A fence on its own lines below the cursor's line, so never on the title line.
    const line = v.state.doc.lineAt(v.state.selection.main.head)
    const blank = line.number > 1 && !line.text.trim()
    const from = blank ? line.from : line.to
    const insert = blank ? '```\n\n```' : '\n```\n\n```'
    v.dispatch({ changes: { from, to: line.to, insert }, selection: { anchor: from + insert.length - 4 }, scrollIntoView: true })
    v.focus()
  }

  const marksVersion = `${keysAt}:${kind}:${dismissed.join('\u0000')}`

  // Hidden pickers; the buttons below forward to them.
  const fileInput = React.useRef<HTMLInputElement>(null)
  const imageInput = React.useRef<HTMLInputElement>(null)
  const cameraInput = React.useRef<HTMLInputElement>(null)
  const audioInput = React.useRef<HTMLInputElement>(null)
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    onFiles(Array.from(e.target.files ?? []))
    e.target.value = ''
    view.current?.focus()
  }

  const onDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    setDragging(true)
  }
  const onDrop = (e: React.DragEvent) => {
    setDragging(false)
    if (e.defaultPrevented) return
    const files = Array.from(e.dataTransfer.files)
    if (!files.length) return
    e.preventDefault()
    onFiles(files)
  }

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={onDrop}
    >
      <div className={cn('flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain', mobile ? 'px-4 pt-1 pb-3' : 'px-5 pt-1 pb-4')}>
        <ComposerEditor
          context={{
            labelKeys: () => labelKeys,
            dismissedDates: () => draftStore.state.dismissedDates,
            now: () => new Date(),
            repeats: () => (draftStore.state.kind ?? draftStore.state.viewKind ?? defaults.kind) !== 'note',
          }}
          completions={{ labelKeys: () => labelKeys, tags: fetchTags, mentions: fetchMentions }}
          onSubmit={onSubmit}
          onFiles={onFiles}
          marksVersion={marksVersion}
          describedBy={HINT_ID}
          autoFocus
          className={mobile ? '[&_.cm-editor]:max-h-none' : undefined}
          onView={(v) => {
            view.current = v
            setViewReady(!!v)
            onPopupCloser?.(
              v
                ? () => {
                    if (!completionStatus(v.state)) return false
                    closeCompletion(v)
                    return true
                  }
                : null,
            )
          }}
        />
        <p id={HINT_ID} className="sr-only">
          The first line is the title. key=value sets a label, #tag adds a tag, @name mentions someone, and dates like tomorrow 9am set when it is due. Command
          Enter creates the item; Shift Command Enter creates it and keeps the composer open.
        </p>
        {!text.trim() && !uploads.length && <Examples />}
        <TokenChips
          chips={chips}
          date={date}
          dateRole={dateRole}
          repeat={analysis.repeat && repeat ? { phrase: analysis.repeat, plan: repeat } : undefined}
          onDismissRepeat={(key) => dismissDate(key)}
          onRepeatBasis={setRepeatBasis}
          now={now}
          labelKeys={labelKeys}
          onRemove={removeChip}
          onDismissDate={(d: DatePhrase) => dismissDate(d.key)}
          onToggleDateRole={(d: DatePhrase) => setDateRole(d.key, dateRole === 'due' ? 'start' : 'due')}
          preview={preview}
        />
        <AttachmentStrip uploads={uploads} />
        {intent === 'voice' && !uploads.some((u) => u.kind === 'audio') && mobile && (
          <p className="text-meta text-muted">Record or pick a voice note with the microphone below; it uploads right away.</p>
        )}
      </div>

      {error && (
        <p role="alert" className={cn('border-t border-subtle bg-urgent-soft py-2 text-meta text-urgent-fg', mobile ? 'px-4' : 'px-5')}>
          {error}
        </p>
      )}

      <div className={cn('flex shrink-0 flex-wrap items-center border-t border-subtle', mobile ? 'gap-0.5 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]' : 'gap-1 px-4 py-3')}>
        {mobile ? (
          <>
            <IconButton label="Take a photo" icon={<Camera />} onClick={() => cameraInput.current?.click()} tooltip={false} />
            <IconButton label="Record a voice note" icon={<Mic />} onClick={() => audioInput.current?.click()} tooltip={false} />
            <IconButton label="Attach a file" icon={<Paperclip />} onClick={() => fileInput.current?.click()} tooltip={false} />
          </>
        ) : (
          <>
            <IconButton label="Add image" icon={<Image />} onClick={() => imageInput.current?.click()} />
            <IconButton label="Add audio" icon={<Mic />} onClick={() => audioInput.current?.click()} />
            <IconButton label="Attach a file" icon={<Paperclip />} onClick={() => fileInput.current?.click()} />
            <IconButton label="Insert code block" icon={<Code />} onClick={insertCodeBlock} />
            <span className="ml-2 hidden items-center gap-1.5 text-micro text-muted lg:flex">
              <KbdCombo combo="shift+mod+enter" />
              keeps it open
            </span>
          </>
        )}
        {/* One group, so a narrow screen wraps it instead of overflowing. */}
        <div className="ml-auto flex items-center gap-1">
          <Segmented label="Kind" value={kind} onValueChange={setDraftKind} options={KIND_OPTIONS} className="pointer-coarse:[&_button]:h-11" />
          <Button variant="primary" size={mobile ? 'lg' : 'md'} className={mobile ? 'px-3' : undefined} onClick={() => onSubmit(false)} aria-disabled={uploading || undefined}>
            {uploading ? 'Uploading…' : 'Create'}
            {!mobile && <KbdCombo combo="mod+enter" className="[&_kbd]:border-transparent [&_kbd]:bg-canvas/25 [&_kbd]:text-on-accent" />}
          </Button>
        </div>
      </div>

      <input ref={fileInput} type="file" multiple hidden onChange={pick} tabIndex={-1} aria-hidden="true" />
      <input ref={imageInput} type="file" accept="image/*" multiple hidden onChange={pick} tabIndex={-1} aria-hidden="true" />
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden onChange={pick} tabIndex={-1} aria-hidden="true" />
      <input ref={audioInput} type="file" accept="audio/*" {...(mobile ? { capture: 'user' as const } : {})} hidden onChange={pick} tabIndex={-1} aria-hidden="true" />

      {dragging && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-2 flex items-center justify-center rounded-lg border border-dashed border-accent bg-accent-soft text-[13px] font-medium text-accent-fg">
          Drop files to attach
        </div>
      )}
    </div>
  )
}

/** Examples shows what the composer understands while it is empty (the hint above says the same to screen readers). */
function Examples() {
  const ex = [
    ['fri 14:00', 'bg-time-soft text-time-fg'],
    ['urgency=high', 'bg-urgent-soft text-urgent-fg'],
    ['#home', 'bg-location-soft text-location-fg'],
    ['@partner', 'bg-accent-soft text-accent-fg'],
  ] as const
  return (
    <p aria-hidden="true" className="flex flex-wrap items-center gap-1.5 text-meta text-muted">
      <span className="mr-0.5">Try</span>
      {ex.map(([t, c]) => (
        <span key={t} className={cn('rounded-xs px-1 font-mono text-micro leading-5', c)}>
          {t}
        </span>
      ))}
      <span className="ml-0.5">or paste an image.</span>
    </p>
  )
}
