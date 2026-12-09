import * as React from 'react'
import { Plus } from 'lucide-react'
import type { Item } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import { openComposer } from '@/features/composer/composer-store'

/** itemHref is the item's inspector URL on this page (?item=), the link every card title carries. */
export function itemHref(id: string): string {
  const u = new URL(window.location.href)
  u.searchParams.set('item', id)
  return u.pathname + u.search
}

/**
 * TitleLink is a card's title: the keyboard and screen-reader path to the
 * inspector (the whole card is also clickable). Modified clicks open a tab.
 */
export function TitleLink({ item, onOpen, onSelect, className, children }: { item: Item; onOpen: (id: string) => void; onSelect: (id: string) => void; className?: string; children?: React.ReactNode }) {
  const done = item.status === 'done' || item.status === 'archived'
  return (
    <a
      href={itemHref(item.id)}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
        e.preventDefault()
        e.stopPropagation()
        onSelect(item.id)
        onOpen(item.id)
      }}
      className={cn('rounded-xs text-item text-primary outline-offset-1', done && 'text-muted line-through decoration-faint', className)}
    >
      {children ?? (item.title || 'Untitled')}
    </a>
  )
}

/** cardClick opens the inspector from a click anywhere on a card that is not a control. */
export function cardClick(item: Item, onSelect: (id: string) => void, onOpen: (id: string) => void) {
  return (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('a, button, input, select, textarea, audio, [role="menuitem"], [role="slider"], [data-no-open]')) return
    onSelect(item.id)
    onOpen(item.id)
  }
}

/** Card surface classes (DESIGN.md "Card"): radius 10, surface, hairline, selected wash. */
export const cardClass = cn(
  'group/card relative rounded-lg border border-subtle bg-surface transition-[background-color,border-color,box-shadow] duration-150 ease-orbit',
  'hover:border-default hover:bg-surface-hover',
  'data-[selected]:border-accent/60 data-[selected]:bg-accent-soft',
)

/** useKeepSelectedVisible scrolls the keyboard selection into view (j/k). */
export function useKeepSelectedVisible(selectedId: string | undefined, root: React.RefObject<HTMLElement | null>) {
  React.useEffect(() => {
    if (!selectedId) return
    const el = root.current?.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(selectedId)}"]`)
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selectedId, root])
}

/** AddButton is the dashed "+ Add" row at the foot of a column or section. */
export function AddButton({ prefill, label = 'Add', className }: { prefill: string | null; label?: string; className?: string }) {
  if (prefill === null) return null
  return (
    <button
      type="button"
      onClick={() => openComposer({ text: prefill })}
      className={cn(
        'flex h-9 w-full items-center gap-2 rounded-md border border-dashed border-default px-2.5 text-[13px] text-muted transition-colors duration-150 ease-orbit',
        'hover:border-strong hover:bg-surface-hover hover:text-primary pointer-coarse:h-11',
        className,
      )}
    >
      <Plus className="size-4" strokeWidth={1.75} aria-hidden="true" />
      {label}
    </button>
  )
}

/** hostOf returns the host of the first link in the text ("youtube.com"), for link tiles. */
export function hostOf(text: string): { host: string; url: string } | null {
  const m = /https?:\/\/[^\s)>\]]+/.exec(text)
  if (!m) return null
  try {
    const u = new URL(m[0])
    return { host: u.hostname.replace(/^www\./, ''), url: u.toString() }
  } catch {
    return null
  }
}
