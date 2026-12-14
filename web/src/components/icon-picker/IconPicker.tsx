import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { AppIcon } from '@/components/AppIcon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { matchCurated, mergeResults, pushRecent, readRecent, searchIcons, useDebounced } from '@/lib/iconify'
import { iconNames } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { iconLabel } from './IconGrid'
import type { IconStyle } from '@/lib/icon-style'
import { IconPickerDialog } from './IconPickerDialog'
import { IconStyleControls } from './IconStyleControls'

/** Below this many recent icons the empty popover adds Orbit suggestions. */
const FEW_RECENT = 12
const SHOWN_MAX = 84

/**
 * IconPicker is the quick icon popover. Empty, it shows recently used icons
 * (any set) and, when there are few, Orbit's built-in icons as suggestions.
 * Typing searches every Iconify set, built-in matches first. "More icons…"
 * opens the full browser.
 */
export function IconPicker({ value, onChange, iconStyle, onStyleChange }: { value: string; onChange: (name: string) => void; iconStyle?: IconStyle | null; onStyleChange?: (s: IconStyle) => void }) {
  const [open, setOpen] = React.useState(false)
  const [q, setQ] = React.useState('')
  const [more, setMore] = React.useState(false)
  const [recent, setRecent] = React.useState<string[]>([])
  const dq = useDebounced(q.trim().toLowerCase(), 250)
  const searching = q.trim().length >= 2
  const remote = useQuery({
    queryKey: ['iconify', 'search', dq, ''],
    queryFn: ({ signal }) => searchIcons(dq, undefined, signal),
    enabled: open && dq.length >= 2,
    staleTime: 60_000,
    retry: 1,
  })

  const choose = (n: string) => {
    pushRecent(n)
    onChange(n)
    setOpen(false)
  }
  const onOpenChange = (o: boolean) => {
    setOpen(o)
    if (o) {
      setQ('')
      setRecent(readRecent())
    }
  }

  let groups: { label: string; items: string[] }[]
  if (q.trim() && !searching) {
    groups = [{ label: 'Icons', items: matchCurated(iconNames, q) }]
  } else if (searching) {
    groups = [{ label: 'Results', items: mergeResults(matchCurated(iconNames, q), dq === q.trim().toLowerCase() ? remote.data : undefined).slice(0, SHOWN_MAX) }]
  } else {
    const sugg = recent.length < FEW_RECENT ? iconNames.filter((n) => !recent.includes(n)).slice(0, SHOWN_MAX - recent.length) : []
    groups = [
      { label: 'Recent', items: recent },
      { label: 'Suggestions', items: sugg },
    ].filter((g) => g.items.length > 0)
  }
  const none = groups.every((g) => g.items.length === 0)
  const loading = searching && (dq !== q.trim().toLowerCase() || remote.isFetching)

  return (
    <>
      <IconPickerDialog
        open={more}
        onOpenChange={setMore}
        value={value}
        iconStyle={onStyleChange ? (iconStyle ?? {}) : undefined}
        onSelect={(n, s) => {
          onChange(n)
          if (s) onStyleChange?.(s)
        }}
      />
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Icon: ${value || 'none'}. Change icon`}
            className="flex size-11 shrink-0 items-center justify-center rounded-md border border-default bg-canvas text-accent-fg transition-colors hover:border-strong hover:bg-surface-hover"
          >
            <AppIcon name={value} className="size-5" iconStyle={iconStyle} />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-80 p-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" strokeWidth={1.75} aria-hidden="true" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search all icons" aria-label="Search icons" className="pl-8" autoFocus />
          </div>
          <div role="listbox" aria-label="Icons" className={cn('mt-2 overflow-y-auto', onStyleChange ? 'max-h-44' : 'max-h-64')}>
            {groups.map((g) => (
              <div key={g.label} role="group" aria-label={g.label}>
                <div aria-hidden="true" className="px-1 pt-1 pb-0.5 text-micro text-muted">
                  {g.label}
                </div>
                <div className="grid grid-cols-7 gap-0.5">
                  {g.items.map((n) => (
                    <button
                      key={n}
                      type="button"
                      role="option"
                      aria-selected={n === value}
                      aria-label={iconLabel(n)}
                      title={iconLabel(n)}
                      onClick={() => choose(n)}
                      className={cn('flex aspect-square items-center justify-center rounded-md text-secondary transition-colors hover:bg-elevated-hover hover:text-primary', n === value && 'bg-accent-soft text-accent-fg')}
                    >
                      <AppIcon name={n} className="size-4" />
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {none && (
            <p role="status" className="px-2 py-4 text-center text-[13px] text-muted">
              {loading ? 'Searching…' : 'No icon matches.'}
            </p>
          )}
          {searching && remote.isError && (
            <p role="status" className="px-2 pt-2 text-[12px] text-muted">
              Can't reach the Iconify icon service; showing built-in icons only.
            </p>
          )}
          {onStyleChange && <IconStyleControls value={iconStyle} onChange={onStyleChange} className="mt-2 border-t border-subtle pt-2" />}
          <Button
            variant="ghost"
            block
            className="mt-2"
            onClick={() => {
              setOpen(false)
              setMore(true)
            }}
          >
            More icons…
          </Button>
        </PopoverContent>
      </Popover>
    </>
  )
}
