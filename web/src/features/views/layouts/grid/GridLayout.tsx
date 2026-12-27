import * as React from 'react'
import { AudioLines, FileText, Globe, StickyNote } from 'lucide-react'
import { ItemChips } from '@/features/items/components/ItemChips'
import { ItemMenu } from '@/features/items/components/ItemMenu'
import { ItemCheck } from '@/features/items/components/ItemCheck'
import { LinkPreview } from '@/features/items/components/LinkPreview'
import { firstImage } from '@/features/items/components/Thumb'
import { plainPreview } from '@/features/items/text'
import type { Attachment, Item } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import { GroupHeader, groupField } from '../list/GroupHeader'
import { cardClass, cardClick, hostOf, TitleLink, useKeepSelectedVisible } from '../shared'
import type { LayoutProps } from '../types'

/**
 * GridLayout: uniform cards in a responsive grid (2 columns on phones, as
 * many 232 px columns as fit above). Each card leads with a 16:10 tile: the
 * first image, else the first link's preview (title and site; its host until
 * the server has previewed it), else an icon for voice notes
 * and files, else a soft note tile. Then the title, two lines of body and
 * the chips.
 */
export function GridLayout(p: LayoutProps) {
  const ref = React.useRef<HTMLDivElement>(null)
  useKeepSelectedVisible(p.selectedId, ref)
  const named = !(p.groups.length === 1 && p.groups[0]!.name === '')
  const hideLabel = p.groupBy.startsWith('labels.') ? p.groupBy.slice(7) : undefined
  return (
    <div ref={ref} data-item-list="" role="region" aria-label="Items" className="pb-8">
      {p.groups.map((g, gi) => (
        <section key={g.key} aria-label={named ? g.name : undefined}>
          {named && <GroupHeader group={g} collapsed={p.collapsed.has(g.key)} first={gi === 0} onToggle={() => p.onToggleGroup(g.key)} field={groupField(p.groupBy, p.labelKeys)} />}
          {!(named && p.collapsed.has(g.key)) && (
            <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fill,minmax(232px,1fr))] sm:gap-3">
              {g.items.map((item) => (
                <GridCard key={item.id} item={item} p={p} selected={item.id === p.selectedId} hideLabel={hideLabel} />
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  )
}

const GridCard = React.memo(function GridCard({ item, p, selected, hideLabel }: { item: Item; p: LayoutProps; selected: boolean; hideLabel?: string }) {
  const preview = plainPreview(item.body_md, 200)
  return (
    // The card click mirrors the title link, which is the keyboard path.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <li data-item-id={item.id} data-selected={selected || undefined} onClick={cardClick(item, p.onSelect, p.onOpen)} className={cn(cardClass, 'flex flex-col overflow-hidden')}>
      <Tile item={item} />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-2.5 sm:p-3">
        <div className="flex items-start gap-1.5">
          {/* Phones drop a task's check for room; a note keeps its icon so it reads as one. */}
          <ItemCheck item={item} onToggle={() => p.onToggleDone(item)} className={cn('-mt-0.5 -ml-1', item.kind !== 'note' && 'max-sm:hidden')} />
          <TitleLink item={item} onOpen={p.onOpen} onSelect={p.onSelect} className="line-clamp-2 min-w-0 flex-1 break-words" />
          <ItemMenu item={item} actions={p.actions} onOpen={() => p.onOpen(item.id)} triggerClassName="-mt-1 -mr-1.5 text-faint hover:text-primary data-[state=open]:text-primary group-hover/card:text-secondary" />
        </div>
        {/* Two lines are kept even without notes so every card in a row lines up. */}
        {preview ? <p className="line-clamp-2 min-h-10 text-[13px] leading-5 text-muted">{preview}</p> : <div aria-hidden="true" className="min-h-10" />}
        <ItemChips item={item} labelKeys={p.labelKeys} labels={p.fields.labels} tags={p.fields.tags} source={p.fields.source} hideLabel={hideLabel} files={false} now={p.now} className="mt-auto pt-1 empty:hidden" />
      </div>
    </li>
  )
})

function Tile({ item }: { item: Item }) {
  const image = firstImage(item)
  if (image) return <ImageTile image={image} />
  const preview = item.links?.[0]
  if (preview && (preview.title || preview.site)) return <LinkPreview link={preview} variant="tile" />
  const link = preview ? { host: hostOf(preview.url)?.host ?? preview.url } : hostOf(`${item.title} ${item.body_md}`)
  const audio = item.attachments.some((a) => a.kind === 'audio')
  const file = item.attachments.find((a) => a.kind !== 'audio')
  let icon = <StickyNote className="size-5" strokeWidth={1.75} aria-hidden="true" />
  let label: string | null = null
  let tone = 'bg-elevated text-muted'
  if (link) {
    icon = <Globe className="size-5" strokeWidth={1.75} aria-hidden="true" />
    label = link.host
    tone = 'bg-accent-soft text-accent-fg'
  } else if (audio) {
    icon = <AudioLines className="size-5" strokeWidth={1.75} aria-hidden="true" />
    label = 'Voice note'
    tone = 'bg-mcp-soft text-mcp-fg'
  } else if (file) {
    icon = <FileText className="size-5" strokeWidth={1.75} aria-hidden="true" />
    label = file.filename
    tone = 'bg-time-soft text-time-fg'
  }
  return (
    <div className={cn('flex aspect-[16/10] flex-col items-center justify-center gap-1.5 border-b border-subtle px-3', tone)}>
      {icon}
      {label && <span className="max-w-full truncate font-mono text-micro">{label}</span>}
    </div>
  )
}

function ImageTile({ image }: { image: Attachment }) {
  const [state, setState] = React.useState<'loading' | 'ok' | 'error'>('loading')
  return (
    <div className="relative aspect-[16/10] overflow-hidden border-b border-subtle bg-elevated">
      {state === 'loading' && <span aria-hidden="true" className="absolute inset-0 animate-shimmer bg-[linear-gradient(90deg,var(--bg-elevated)_0%,var(--bg-elevated-hover)_50%,var(--bg-elevated)_100%)] bg-[length:200%_100%]" />}
      {state !== 'error' && (
        <img
          src={image.thumb_url ?? image.url}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setState('ok')}
          onError={() => setState('error')}
          className={cn('absolute inset-0 size-full object-cover transition-opacity duration-300 ease-orbit motion-reduce:transition-none', state === 'ok' ? 'opacity-100' : 'opacity-0')}
        />
      )}
    </div>
  )
}
