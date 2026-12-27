import * as React from 'react'
import { Download, FileText, Film, Images, Quote } from 'lucide-react'
import { NoteMarker } from '@/features/items/components/ItemCheck'
import { ItemChips } from '@/features/items/components/ItemChips'
import { LinkPreview } from '@/features/items/components/LinkPreview'
import { ItemMenu } from '@/features/items/components/ItemMenu'
import { AudioPlayer } from '@/features/items/inspector/AudioPlayer'
import { formatBytes, plainPreview } from '@/features/items/text'
import { formatWhen } from '@/features/items/dates'
import { isNote } from '@/features/items/notes'
import type { Attachment, Item } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import { GroupHeader, groupField } from '../list/GroupHeader'
import { cardClass, cardClick, TitleLink, useKeepSelectedVisible } from '../shared'
import type { LayoutProps } from '../types'
import { Lightbox, type LightboxEntry } from './Lightbox'
import { aspect, assignColumns, columnCount, estimateHeight } from './masonry'

const GAP = 12

/**
 * GalleryLayout: a Pinterest-style masonry wall. Images lead at their natural
 * aspect ratio (boxes are sized from the stored width/height, so nothing
 * jumps as thumbnails stream in), voice notes get the player, files show as
 * pills, and text-only notes become quote cards. 2 columns on phones up to 5
 * on wide screens; the card size option shifts that. Tapping an image opens
 * the lightbox, which steps through every image in the view.
 */
export function GalleryLayout(p: LayoutProps) {
  const ref = React.useRef<HTMLDivElement>(null)
  const [width, setWidth] = React.useState(0)
  useKeepSelectedVisible(p.selectedId, ref)
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e!.contentRect.width)))
    ro.observe(el)
    setWidth(Math.floor(el.getBoundingClientRect().width))
    return () => ro.disconnect()
  }, [])

  const n = width ? columnCount(width, p.options.gallery.size) : 2
  const colWidth = width ? (width - GAP * (n - 1)) / n : 240
  const named = !(p.groups.length === 1 && p.groups[0]!.name === '')

  const entries = React.useMemo<LightboxEntry[]>(
    () => p.items.flatMap((item) => item.attachments.filter((a) => a.kind === 'image').map((image) => ({ item, image }))),
    [p.items],
  )
  const [viewing, setViewing] = React.useState<number | null>(null)
  const openImage = React.useCallback((a: Attachment) => setViewing(Math.max(0, entries.findIndex((e) => e.image.id === a.id))), [entries])

  return (
    <div ref={ref} data-item-list="" role="region" aria-label="Items" className="pb-8">
      {p.groups.map((g, gi) => (
        <section key={g.key} aria-label={named ? g.name : undefined}>
          {named && <GroupHeader group={g} collapsed={p.collapsed.has(g.key)} first={gi === 0} onToggle={() => p.onToggleGroup(g.key)} field={groupField(p.groupBy, p.labelKeys)} />}
          {!(named && p.collapsed.has(g.key)) && width > 0 && (
            <Masonry items={g.items} columns={n} colWidth={colWidth}>
              {(item) => (
                <GalleryCard
                  key={item.id}
                  item={item}
                  selected={item.id === p.selectedId}
                  p={p}
                  colWidth={colWidth}
                  onImage={openImage}
                  hideLabel={p.groupBy.startsWith('labels.') ? p.groupBy.slice(7) : undefined}
                />
              )}
            </Masonry>
          )}
        </section>
      ))}
      <Lightbox entries={entries} index={viewing} onIndex={setViewing} onOpenItem={(id) => {
        p.onSelect(id)
        p.onOpen(id)
      }} />
    </div>
  )
}

function Masonry({ items, columns, colWidth, children }: { items: Item[]; columns: number; colWidth: number; children: (item: Item) => React.ReactNode }) {
  const cols = React.useMemo(() => assignColumns(items.map((it) => estimateHeight(it, colWidth)), columns, GAP), [items, columns, colWidth])
  return (
    <div className="flex items-start" style={{ gap: GAP }}>
      {cols.map((c, i) => (
        <div key={i} className="flex min-w-0 flex-1 flex-col" style={{ gap: GAP }}>
          {c.map((idx) => children(items[idx]!))}
        </div>
      ))}
    </div>
  )
}

function GalleryCard({ item, selected, p, colWidth, onImage, hideLabel }: { item: Item; selected: boolean; p: LayoutProps; colWidth: number; onImage: (a: Attachment) => void; hideLabel?: string }) {
  const images = item.attachments.filter((a) => a.kind === 'image')
  const audio = item.attachments.find((a) => a.kind === 'audio')
  const files = item.attachments.filter((a) => a.kind !== 'image' && a.kind !== 'audio')
  const lead = images[0]
  const preview = plainPreview(item.body_md, 280)
  const link = !lead && !audio && files.length === 0 ? item.links?.[0] : undefined
  const quote = !lead && !audio && files.length === 0 && !link
  return (
    // The card click mirrors the title link, which is the keyboard path.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <article data-item-id={item.id} data-selected={selected || undefined} onClick={cardClick(item, p.onSelect, p.onOpen)} className={cn(cardClass, 'overflow-hidden')} aria-label={item.title}>
      {lead && <LeadImage image={lead} more={images.length - 1} width={colWidth} onOpen={() => onImage(lead)} />}
      {quote && (
        <div className="px-4 pt-4">
          <Quote className="size-4 text-accent-fg/70" strokeWidth={1.75} aria-hidden="true" />
          {preview ? <p className="mt-2 line-clamp-6 text-[15px] leading-6 text-secondary">{preview}</p> : null}
        </div>
      )}
      {link && <LinkPreview link={link} className="mx-3 mt-3" onClick={(e) => e.stopPropagation()} />}
      <div className={cn('flex flex-col gap-2 px-3 pt-2.5 pb-2.5', quote && 'px-4 pb-3')}>
        {audio && <AudioPlayer attachment={audio} className="-mx-0.5 mb-0.5 border-default bg-surface" />}
        {files.map((f) => (
          <FilePill key={f.id} file={f} />
        ))}
        <div className="flex items-start gap-2">
          {isNote(item) && <NoteMarker item={item} />}
          <TitleLink item={item} onOpen={p.onOpen} onSelect={p.onSelect} className={cn('line-clamp-2 min-w-0 flex-1 break-words', quote && 'text-[13px] text-secondary')} />
          <ItemMenu
            item={item}
            actions={p.actions}
            onOpen={() => p.onOpen(item.id)}
            triggerClassName="-mt-1 -mr-1.5 text-faint hover:text-primary data-[state=open]:text-primary group-hover/card:text-secondary"
          />
        </div>
        {!quote && preview && !lead && <p className="-mt-1 line-clamp-2 text-[13px] leading-5 text-muted">{preview}</p>}
        <ItemChips item={item} labelKeys={p.labelKeys} labels={p.fields.labels} tags={p.fields.tags} source={p.fields.source} files={false} hideLabel={hideLabel} due="always" place now={p.now} className="empty:hidden" />
        {quote && (
          <time dateTime={item.created_at} className="font-mono text-micro text-muted">
            {formatWhen(item.created_at, { now: p.now, allDay: true })}
          </time>
        )}
      </div>
    </article>
  )
}

/** LeadImage: a correctly sized box (no layout shift), shimmer until loaded, then a short blur-up. */
function LeadImage({ image, more, width, onOpen }: { image: Attachment; more: number; width: number; onOpen: () => void }) {
  const [state, setState] = React.useState<'loading' | 'ok' | 'error'>('loading')
  const ratio = aspect(image)
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={more > 0 ? `View image ${image.filename}, ${more} more` : `View image ${image.filename}`}
      className="relative block w-full overflow-hidden border-b border-subtle bg-elevated outline-offset-[-2px]"
      style={{ aspectRatio: `1 / ${ratio}`, maxHeight: width * 1.8 }}
    >
      {state !== 'ok' && <span aria-hidden="true" className={cn('absolute inset-0', state === 'loading' ? 'animate-shimmer bg-[linear-gradient(90deg,var(--bg-elevated)_0%,var(--bg-elevated-hover)_50%,var(--bg-elevated)_100%)] bg-[length:200%_100%]' : 'bg-elevated')} />}
      {state === 'error' ? (
        <span className="absolute inset-0 flex items-center justify-center text-muted">
          <Images className="size-5" strokeWidth={1.75} aria-hidden="true" />
        </span>
      ) : (
        <img
          src={image.thumb_url ?? image.url}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setState('ok')}
          onError={() => setState('error')}
          className={cn(
            'absolute inset-0 size-full object-cover transition-[opacity,filter,transform] duration-300 ease-orbit motion-reduce:transition-none',
            state === 'ok' ? 'scale-100 opacity-100 blur-none' : 'scale-[1.03] opacity-0 blur-md',
          )}
        />
      )}
      {more > 0 && (
        <span aria-hidden="true" className="absolute right-2 bottom-2 inline-flex h-6 items-center gap-1 rounded-full bg-canvas/80 px-2 font-mono text-micro text-primary backdrop-blur">
          <Images className="size-3" strokeWidth={1.75} aria-hidden="true" />+{more}
        </span>
      )}
    </button>
  )
}

function FilePill({ file }: { file: Attachment }) {
  const Icon = file.kind === 'video' ? Film : FileText
  return (
    <a
      href={file.kind === 'pdf' || file.kind === 'video' ? file.url : `${file.url}?download=1`}
      target={file.kind === 'pdf' || file.kind === 'video' ? '_blank' : undefined}
      rel="noreferrer"
      download={file.kind === 'file' ? file.filename : undefined}
      className="group/file flex min-h-11 items-center gap-2.5 rounded-md border border-default bg-surface px-2.5 py-1.5 text-primary transition-colors hover:border-strong hover:bg-surface-hover"
    >
      <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-sm', file.kind === 'pdf' ? 'bg-urgent-soft text-urgent-fg' : 'bg-elevated text-secondary')}>
        <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] leading-5">{file.filename}</span>
        <span className="block font-mono text-micro text-muted">{formatBytes(file.size_bytes)}</span>
      </span>
      <Download className="size-4 shrink-0 text-muted group-hover/file:text-secondary" strokeWidth={1.75} aria-hidden="true" />
    </a>
  )
}
