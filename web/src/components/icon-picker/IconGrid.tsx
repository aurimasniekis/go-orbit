import * as React from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { AppIcon } from '@/components/AppIcon'
import { cn } from '@/lib/utils'

const CELL = 44

/** iconLabel turns "tabler:arrow-up" into "arrow up (tabler)" for assistive tech. */
export function iconLabel(value: string): string {
  const i = value.indexOf(':')
  const name = (i < 0 ? value : value.slice(i + 1)).replace(/-/g, ' ')
  return i < 0 ? name : `${name} (${value.slice(0, i)})`
}

/**
 * IconGrid is a virtualized, keyboard-navigable grid of icons. Focus stays on
 * the listbox; arrow keys move the active option (aria-activedescendant),
 * Enter or Space picks it.
 */
export function IconGrid({ items, value, onPick, label, className }: { items: string[]; value: string; onPick: (v: string) => void; label: string; className?: string }) {
  const id = React.useId()
  const ref = React.useRef<HTMLDivElement>(null)
  const [cols, setCols] = React.useState(7)
  const [active, setActive] = React.useState(0)

  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setCols(Math.max(1, Math.floor(el.clientWidth / CELL)))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const rows = Math.ceil(items.length / cols)
  const virt = useVirtualizer({ count: rows, getScrollElement: () => ref.current, estimateSize: () => CELL, overscan: 4 })

  // New list: start at the selected icon, or the first.
  React.useEffect(() => {
    const i = items.indexOf(value)
    setActive(i < 0 ? 0 : i)
    ref.current?.scrollTo({ top: 0 })
  }, [items]) // eslint-disable-line react-hooks/exhaustive-deps

  const move = (to: number) => {
    const n = Math.min(items.length - 1, Math.max(0, to))
    setActive(n)
    virt.scrollToIndex(Math.floor(n / cols))
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    const k = e.key
    const delta = k === 'ArrowRight' ? 1 : k === 'ArrowLeft' ? -1 : k === 'ArrowDown' ? cols : k === 'ArrowUp' ? -cols : k === 'PageDown' ? cols * 4 : k === 'PageUp' ? -cols * 4 : 0
    if (delta) {
      e.preventDefault()
      move(active + delta)
    } else if (k === 'Home') {
      e.preventDefault()
      move(0)
    } else if (k === 'End') {
      e.preventDefault()
      move(items.length - 1)
    } else if ((k === 'Enter' || k === ' ') && items[active]) {
      e.preventDefault()
      onPick(items[active]!)
    }
  }

  return (
    <div
      ref={ref}
      role="listbox"
      tabIndex={0}
      aria-label={label}
      aria-activedescendant={items[active] ? `${id}-${active}` : undefined}
      onKeyDown={onKeyDown}
      className={cn('relative min-h-0 overflow-y-auto rounded-md focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/25', className)}
    >
      <div style={{ height: virt.getTotalSize() }} className="relative w-full">
        {virt.getVirtualItems().map((row) => (
          <div key={row.key} role="presentation" style={{ transform: `translateY(${row.start}px)`, height: CELL }} className="absolute top-0 left-0 flex w-full">
            {items.slice(row.index * cols, row.index * cols + cols).map((v, c) => {
              const idx = row.index * cols + c
              const on = v === value
              return (
                // Keyboard handling lives on the listbox (aria-activedescendant), so options take no focus or key listener.
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
                <div
                  key={v}
                  id={`${id}-${idx}`}
                  role="option"
                  aria-selected={on}
                  aria-label={iconLabel(v)}
                  title={iconLabel(v)}
                  onClick={() => {
                    setActive(idx)
                    onPick(v)
                  }}
                  style={{ width: CELL, height: CELL }}
                  className={cn(
                    'flex shrink-0 cursor-pointer items-center justify-center rounded-md text-secondary transition-colors hover:bg-elevated-hover hover:text-primary',
                    on && 'bg-accent-soft text-accent-fg',
                    idx === active && 'outline-2 -outline-offset-2 outline-accent',
                  )}
                >
                  <AppIcon name={v} className="size-5" />
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
