import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, Search } from 'lucide-react'
import { AppIcon } from '@/components/AppIcon'
import { iconLabel } from '@/components/icon-picker/IconGrid'
import { IconStyleControls } from '@/components/icon-picker/IconStyleControls'
import { IconPickerDialog } from '@/components/icon-picker/IconPickerDialog'
import { Input } from '@/components/ui/input'
import { matchCurated, mergeResults, pushRecent, readRecent, searchIcons, useDebounced } from '@/lib/iconify'
import type { IconStyle } from '@/lib/icon-style'
import { iconNames } from '@/lib/icons'
import { cn } from '@/lib/utils'
import type { PersonColor } from './api'
import { AVATAR_ICONS, COLORS, PersonAvatar } from './PersonAvatar'

const ring = 'focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/25'

/** AvatarPicker chooses a colour token and an icon (or initials); the preview shows the result. */
export function AvatarPicker({
  name,
  color,
  icon,
  iconStyle,
  onColor,
  onIcon,
  onIconStyle,
  disabled,
}: {
  name: string
  color: PersonColor
  icon: string
  /** The icon's style (colour, rotation, flips); with onIconStyle the picker shows the style controls. */
  iconStyle?: IconStyle | null
  onColor: (c: PersonColor) => void
  onIcon: (i: string) => void
  onIconStyle?: (s: IconStyle) => void
  disabled?: boolean
}) {
  const [more, setMore] = React.useState(false)
  const [q, setQ] = React.useState('')
  const [recent, setRecent] = React.useState(readRecent)
  const dq = useDebounced(q.trim().toLowerCase(), 250)
  const searching = q.trim().length >= 2
  const remote = useQuery({
    queryKey: ['iconify', 'search', dq, ''],
    queryFn: ({ signal }) => searchIcons(dq, undefined, signal),
    enabled: dq.length >= 2,
    staleTime: 60_000,
    retry: 1,
  })
  const pick = (n: string) => {
    pushRecent(n)
    setRecent(readRecent())
    onIcon(n)
    // Initials have no icon to style; clear the style as "Remove icon" does for label keys.
    if (!n) onIconStyle?.({})
  }
  // Empty search: Recent first, then the built-in avatar icons (and the current
  // icon when it is neither). Typing searches every set, built-in matches first.
  const base: string[] = AVATAR_ICONS.filter(Boolean)
  const results = searching
    ? mergeResults(matchCurated(iconNames, q), dq === q.trim().toLowerCase() ? remote.data : undefined).slice(0, 56)
    : q.trim()
      ? matchCurated(iconNames, q)
      : [...new Set([...recent.slice(0, 12), '', ...base, ...(icon && !base.includes(icon) && !recent.includes(icon) ? [icon] : [])])]
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <PersonAvatar name={name} color={color} icon={icon} iconStyle={iconStyle} size="xl" />
        <div role="radiogroup" aria-label="Colour" className="flex flex-wrap gap-0.5">
          {COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={color === c.id}
              aria-label={c.label}
              disabled={disabled}
              onClick={() => onColor(c.id)}
              className={cn('relative flex size-9 items-center justify-center rounded-full disabled:opacity-50 pointer-coarse:size-11', ring)}
            >
              <span className={cn('flex size-5 items-center justify-center rounded-full', c.swatch)}>{color === c.id && <Check className="size-3 text-canvas" strokeWidth={2.5} aria-hidden="true" />}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" strokeWidth={1.75} aria-hidden="true" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search all icons" aria-label="Search icons" disabled={disabled} className="pl-8" />
      </div>
      {results.length === 0 && (
        <p role="status" className="text-[13px] text-muted">
          {searching && (dq !== q.trim().toLowerCase() || remote.isFetching) ? 'Searching…' : 'No icon matches.'}
        </p>
      )}
      {searching && remote.isError && (
        <p role="status" className="text-[12px] text-muted">
          Can't reach the Iconify icon service; showing built-in icons only.
        </p>
      )}
      <div role="radiogroup" aria-label="Icon" className="flex flex-wrap gap-1">
        {results.map((n) => {
          return (
            <button
              key={n || 'initials'}
              type="button"
              role="radio"
              aria-checked={icon === n}
              aria-label={n ? iconLabel(n) : 'Initials'}
              disabled={disabled}
              onClick={() => pick(n)}
              className={cn(
                'flex size-9 items-center justify-center rounded-md border border-default bg-canvas text-secondary transition-colors duration-150 ease-orbit hover:border-strong hover:text-primary disabled:opacity-50 pointer-coarse:size-11',
                'aria-checked:border-accent aria-checked:bg-accent-soft aria-checked:text-accent-fg',
                ring,
              )}
            >
              {n ? <AppIcon name={n} className="size-4" /> : <span className="text-[11px] font-semibold">Aa</span>}
            </button>
          )
        })}
      </div>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setMore(true)}
        className={cn('flex h-9 w-fit items-center rounded-md border border-dashed border-default px-2.5 text-[13px] text-secondary hover:border-strong hover:text-primary disabled:opacity-50 pointer-coarse:h-11', ring)}
      >
        More icons…
      </button>
      {onIconStyle && <IconStyleControls value={iconStyle} onChange={onIconStyle} disabled={disabled || !icon} />}
      <IconPickerDialog
        open={more}
        onOpenChange={setMore}
        value={icon}
        iconStyle={onIconStyle ? (iconStyle ?? {}) : undefined}
        onSelect={(n, s) => {
          pick(n)
          if (s) onIconStyle?.(s)
        }}
      />
    </div>
  )
}
