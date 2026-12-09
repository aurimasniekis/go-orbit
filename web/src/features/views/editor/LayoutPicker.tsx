import type { ViewLayout } from '@/lib/api/types'
import { cn } from '@/lib/utils'

const NAMES: Record<ViewLayout, { name: string; hint: string }> = {
  list: { name: 'List', hint: 'Rows, grouped' },
  board: { name: 'Board', hint: 'Columns to drag between' },
  table: { name: 'Table', hint: 'Columns you edit in place' },
  gallery: { name: 'Gallery', hint: 'Images first, masonry' },
  timeline: { name: 'Timeline', hint: 'Days on a rail' },
  aisle: { name: 'Aisle', hint: 'A checklist by aisle' },
  grid: { name: 'Grid', hint: 'Even cards' },
}

export const LAYOUT_ORDER: ViewLayout[] = ['list', 'board', 'table', 'gallery', 'timeline', 'aisle', 'grid']

export function layoutName(l: ViewLayout): string {
  return NAMES[l].name
}

/** LayoutPicker: a radio grid of layouts, each with a small drawing of its shape. */
export function LayoutPicker({ value, onChange }: { value: ViewLayout; onChange: (l: ViewLayout) => void }) {
  return (
    <div role="radiogroup" aria-label="Layout" className="grid grid-cols-3 gap-2 min-[420px]:grid-cols-4">
      {LAYOUT_ORDER.map((l) => {
        const on = l === value
        return (
          <button
            key={l}
            type="button"
            role="radio"
            aria-checked={on}
            title={NAMES[l].hint}
            onClick={() => onChange(l)}
            onKeyDown={(e) => {
              const i = LAYOUT_ORDER.indexOf(value)
              const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
              if (!d) return
              e.preventDefault()
              const next = LAYOUT_ORDER[(i + d + LAYOUT_ORDER.length) % LAYOUT_ORDER.length]!
              onChange(next)
              ;(e.currentTarget.parentElement?.querySelector(`[data-layout="${next}"]`) as HTMLElement | null)?.focus()
            }}
            tabIndex={on ? 0 : -1}
            data-layout={l}
            className={cn(
              'flex flex-col items-stretch gap-1.5 rounded-md border p-1.5 text-left transition-colors duration-150 ease-orbit',
              on ? 'border-accent/60 bg-accent-soft' : 'border-subtle bg-surface hover:border-default hover:bg-surface-hover',
            )}
          >
            <Preview layout={l} on={on} />
            <span className={cn('px-0.5 text-meta', on ? 'text-accent-fg' : 'text-secondary')}>{NAMES[l].name}</span>
          </button>
        )
      })}
    </div>
  )
}

/** Preview: a tiny drawing of the layout in token colours. */
export function Preview({ layout, on, className }: { layout: ViewLayout; on?: boolean; className?: string }) {
  const bar = on ? 'bg-accent/45' : 'bg-strong'
  const soft = on ? 'bg-accent/20' : 'bg-elevated-hover'
  const box = cn('relative h-11 overflow-hidden rounded-sm border border-subtle bg-canvas p-1', className)
  switch (layout) {
    case 'list':
      return (
        <div aria-hidden="true" className={cn(box, 'flex flex-col justify-center gap-1')}>
          {[70, 55, 80, 45].map((w, i) => (
            <div key={i} className="flex items-center gap-1">
              <span className={cn('size-1.5 shrink-0 rounded-full border', on ? 'border-accent' : 'border-strong')} />
              <span className={cn('h-1 rounded-full', bar)} style={{ width: `${w}%` }} />
            </div>
          ))}
        </div>
      )
    case 'board':
      return (
        <div aria-hidden="true" className={cn(box, 'flex gap-1')}>
          {[3, 2, 1].map((n, c) => (
            <div key={c} className="flex flex-1 flex-col gap-0.5 rounded-[3px] bg-elevated p-0.5">
              {Array.from({ length: n }, (_, i) => (
                <span key={i} className={cn('h-2 rounded-[2px]', i === 0 ? bar : soft)} />
              ))}
            </div>
          ))}
        </div>
      )
    case 'table':
      return (
        <div aria-hidden="true" className={cn(box, 'flex flex-col gap-0.5 p-0')}>
          <div className={cn('h-2', soft)} />
          {[0, 1, 2, 3].map((r) => (
            <div key={r} className="flex gap-1 px-1">
              <span className={cn('h-1 w-2/5 rounded-full', bar)} />
              <span className="h-1 w-1/5 rounded-full bg-elevated-hover" />
              <span className="h-1 w-1/5 rounded-full bg-elevated-hover" />
            </div>
          ))}
        </div>
      )
    case 'gallery':
      return (
        <div aria-hidden="true" className={cn(box, 'flex gap-1')}>
          {[
            [60, 30],
            [35, 55],
            [50, 40],
          ].map((col, c) => (
            <div key={c} className="flex flex-1 flex-col gap-1">
              {col.map((h, i) => (
                <span key={i} className={cn('rounded-[2px]', i === 0 ? bar : soft)} style={{ height: `${h}%` }} />
              ))}
            </div>
          ))}
        </div>
      )
    case 'timeline':
      return (
        <div aria-hidden="true" className={cn(box, 'flex flex-col justify-center gap-1 pl-3')}>
          <span className="absolute top-1 bottom-1 left-[9px] w-px bg-strong" />
          {[65, 40, 75].map((w, i) => (
            <div key={i} className="relative flex items-center gap-1">
              <span className={cn('absolute -left-[5px] size-1.5 rounded-full', on ? 'bg-accent' : 'bg-secondary')} />
              <span className={cn('ml-1 h-2 rounded-[2px]', i === 1 ? soft : bar)} style={{ width: `${w}%` }} />
            </div>
          ))}
        </div>
      )
    case 'aisle':
      return (
        <div aria-hidden="true" className={cn(box, 'flex flex-col justify-center gap-1')}>
          <span className="h-0.5 w-full rounded-full bg-elevated-hover">
            <span className={cn('block h-full w-2/3 rounded-full', on ? 'bg-accent' : 'bg-location')} />
          </span>
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-1">
              <span className={cn('size-2 shrink-0 rounded-full border', i === 2 ? 'border-location bg-location' : on ? 'border-accent' : 'border-strong')} />
              <span className={cn('h-1 flex-1 rounded-full', i === 2 ? soft : bar)} />
              <span className="h-1 w-1.5 rounded-full bg-elevated-hover" />
            </div>
          ))}
        </div>
      )
    case 'grid':
      return (
        <div aria-hidden="true" className={cn(box, 'grid grid-cols-3 gap-1')}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <span key={i} className={cn('rounded-[2px]', i % 2 ? soft : bar)} />
          ))}
        </div>
      )
  }
}
