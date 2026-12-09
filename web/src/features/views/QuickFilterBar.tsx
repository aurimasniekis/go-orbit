import * as React from 'react'
import type { ChipTone } from '@/components/ui/chip'
import { Check, X } from 'lucide-react'
import { labelValue } from '@/features/items/labels'
import type { Item, LabelKey } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import type { QuickFilter } from './options'
import { applyQuickFilters, quickFilterId } from './quick-filters'

const tones = {
  neutral: 'data-[on]:border-strong data-[on]:bg-elevated data-[on]:text-primary',
  primary: 'data-[on]:border-accent/40 data-[on]:bg-accent-soft data-[on]:text-accent-fg',
  time: 'data-[on]:border-time/40 data-[on]:bg-time-soft data-[on]:text-time-fg',
  location: 'data-[on]:border-location/40 data-[on]:bg-location-soft data-[on]:text-location-fg',
  urgent: 'data-[on]:border-urgent/40 data-[on]:bg-urgent-soft data-[on]:text-urgent-fg',
  mcp: 'data-[on]:border-mcp/40 data-[on]:bg-mcp-soft data-[on]:text-mcp-fg',
  tag: 'data-[on]:border-strong data-[on]:bg-elevated data-[on]:text-primary',
  tint1: 'data-[on]:border-tint1/40 data-[on]:bg-tint1-soft data-[on]:text-tint1-fg',
  tint2: 'data-[on]:border-tint2/40 data-[on]:bg-tint2-soft data-[on]:text-tint2-fg',
  tint3: 'data-[on]:border-tint3/40 data-[on]:bg-tint3-soft data-[on]:text-tint3-fg',
  tint4: 'data-[on]:border-tint4/40 data-[on]:bg-tint4-soft data-[on]:text-tint4-fg',
  tint5: 'data-[on]:border-tint5/40 data-[on]:bg-tint5-soft data-[on]:text-tint5-fg',
  tint6: 'data-[on]:border-tint6/40 data-[on]:bg-tint6-soft data-[on]:text-tint6-fg',
} as const satisfies Record<ChipTone, string>

/**
 * QuickFilterBar: the chips a view offers under its header (options.quick_filters),
 * each a one-tap narrowing of what is already loaded. Chips of one label key
 * are alternatives; different keys combine. Counts show what each chip would
 * leave, given the other active chips.
 */
export function QuickFilterBar({ filters, active, onChange, items, labelKeys }: { filters: QuickFilter[]; active: ReadonlySet<string>; onChange: (next: ReadonlySet<string>) => void; items: Item[]; labelKeys: Map<string, LabelKey> }) {
  if (filters.length === 0) return null
  const toggle = (id: string) => {
    const n = new Set(active)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    onChange(n)
  }
  return (
    <div role="group" aria-label="Quick filters" className="-mx-4 -mt-2 mb-4 flex items-center gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
      {filters.map((q) => {
        const id = quickFilterId(q)
        const on = active.has(id)
        const lv = q.kind === 'label' ? labelValue(labelKeys.get(q.key), q.value) : null
        const tone = lv?.tone ?? 'tag'
        const name = q.kind === 'tag' ? `#${q.tag}` : lv!.name
        // What the list would be with this chip on (others as they are).
        const n = applyQuickFilters(items, filters, new Set([...active, id])).length
        return (
          <button
            key={id}
            type="button"
            aria-pressed={on}
            data-on={on || undefined}
            onClick={() => toggle(id)}
            className={cn(
              'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-default bg-surface px-3 text-meta text-secondary transition-colors duration-150 ease-orbit hover:border-strong hover:text-primary pointer-coarse:h-11',
              tones[tone],
            )}
          >
            {on && <Check className="size-3.5" strokeWidth={2} aria-hidden="true" />}
            {name}
            <span className="font-mono text-micro opacity-70 tabular">{n}</span>
          </button>
        )
      })}
      {active.size > 0 && (
        <button
          type="button"
          onClick={() => onChange(new Set())}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-meta text-muted transition-colors hover:bg-surface-hover hover:text-primary pointer-coarse:h-11"
        >
          <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          Clear all
        </button>
      )}
    </div>
  )
}

/** useQuickFilterState keeps the active chips per view for this visit (session storage). */
export function useQuickFilterState(viewKey: string): [ReadonlySet<string>, (next: ReadonlySet<string>) => void] {
  const key = `orbit.quick.${viewKey}`
  const [active, setActive] = React.useState<ReadonlySet<string>>(() => {
    try {
      const raw = sessionStorage.getItem(key)
      return new Set(raw ? (JSON.parse(raw) as string[]) : [])
    } catch {
      return new Set()
    }
  })
  const set = React.useCallback(
    (next: ReadonlySet<string>) => {
      setActive(next)
      try {
        sessionStorage.setItem(key, JSON.stringify([...next]))
      } catch {
        // Storage unavailable: the selection lasts until the page changes.
      }
    },
    [key],
  )
  return [active, set]
}
