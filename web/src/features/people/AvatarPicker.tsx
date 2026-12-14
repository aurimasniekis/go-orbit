import * as React from 'react'
import { Check } from 'lucide-react'
import { IconPickerDialog } from '@/components/icon-picker/IconPickerDialog'
import { resolveIcon } from '@/lib/icons'
import { cn } from '@/lib/utils'
import type { PersonColor } from './api'
import { AVATAR_ICONS, COLORS, PersonAvatar } from './PersonAvatar'

const ring = 'focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/25'

/** AvatarPicker chooses a colour token and an icon (or initials); the preview shows the result. */
export function AvatarPicker({
  name,
  color,
  icon,
  onColor,
  onIcon,
  disabled,
}: {
  name: string
  color: PersonColor
  icon: string
  onColor: (c: PersonColor) => void
  onIcon: (i: string) => void
  disabled?: boolean
}) {
  const [more, setMore] = React.useState(false)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <PersonAvatar name={name} color={color} icon={icon} size="xl" />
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
      <div role="radiogroup" aria-label="Icon" className="flex flex-wrap gap-1">
        {[...AVATAR_ICONS, ...(icon && !(AVATAR_ICONS as readonly string[]).includes(icon) ? [icon] : [])].map((n) => {
          const Icon = n ? resolveIcon(n) : undefined
          return (
            <button
              key={n || 'initials'}
              type="button"
              role="radio"
              aria-checked={icon === n}
              aria-label={n ? n.replace(/-/g, ' ') : 'Initials'}
              disabled={disabled}
              onClick={() => onIcon(n)}
              className={cn(
                'flex size-9 items-center justify-center rounded-md border border-default bg-canvas text-secondary transition-colors duration-150 ease-orbit hover:border-strong hover:text-primary disabled:opacity-50 pointer-coarse:size-11',
                'aria-checked:border-accent aria-checked:bg-accent-soft aria-checked:text-accent-fg',
                ring,
              )}
            >
              {Icon ? <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" /> : <span className="text-[11px] font-semibold">Aa</span>}
            </button>
          )
        })}
        <button
          type="button"
          disabled={disabled}
          onClick={() => setMore(true)}
          className={cn('flex h-9 items-center rounded-md border border-dashed border-default px-2.5 text-[13px] text-secondary hover:border-strong hover:text-primary disabled:opacity-50 pointer-coarse:h-11', ring)}
        >
          More icons…
        </button>
      </div>
      <IconPickerDialog open={more} onOpenChange={setMore} value={icon} onSelect={onIcon} />
    </div>
  )
}
