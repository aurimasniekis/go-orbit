import { User } from 'lucide-react'
import { initials } from '@/components/ui/avatar'
import { resolveIcon } from '@/lib/icons'
import { cn } from '@/lib/utils'
import type { PersonColor } from './api'

export const COLORS: { id: PersonColor; label: string; swatch: string; tone: string }[] = [
  { id: 'primary', label: 'Indigo', swatch: 'bg-accent', tone: 'border-accent/25 bg-accent-soft text-accent-fg' },
  { id: 'mcp', label: 'Violet', swatch: 'bg-mcp', tone: 'border-mcp/25 bg-mcp-soft text-mcp-fg' },
  { id: 'location', label: 'Green', swatch: 'bg-location', tone: 'border-location/25 bg-location-soft text-location-fg' },
  { id: 'time', label: 'Amber', swatch: 'bg-time', tone: 'border-time/25 bg-time-soft text-time-fg' },
  { id: 'urgent', label: 'Rose', swatch: 'bg-urgent', tone: 'border-urgent/25 bg-urgent-soft text-urgent-fg' },
  { id: 'neutral', label: 'Grey', swatch: 'bg-secondary', tone: 'border-subtle bg-elevated text-secondary' },
]

/** A short, curated set of avatar icons (all in the allow-list in lib/icons.ts). "" means initials. */
export const AVATAR_ICONS = ['', 'bot', 'home', 'sparkles', 'terminal', 'webhook', 'zap', 'plug', 'code', 'globe', 'rocket', 'lamp', 'bell', 'box'] as const

const sizes = { md: 'size-8 [&_svg]:size-4 text-[12px]', lg: 'size-10 [&_svg]:size-4 text-[13px]', xl: 'size-12 [&_svg]:size-5 text-base' }

/** PersonAvatar is a round badge in the person's colour token, with a lucide icon or initials. Decorative: pair it with the name. */
export function PersonAvatar({ name, color, icon, size = 'lg', className }: { name: string; color: PersonColor; icon?: string; size?: keyof typeof sizes; className?: string }) {
  const tone = (COLORS.find((c) => c.id === color) ?? COLORS[0]!).tone
  const Icon = icon ? resolveIcon(icon) : undefined
  return (
    <span aria-hidden="true" className={cn('inline-flex shrink-0 items-center justify-center rounded-full border font-semibold select-none', sizes[size], tone, className)}>
      {Icon ? <Icon strokeWidth={1.75} /> : name.trim() ? initials(name) : <User strokeWidth={1.75} />}
    </span>
  )
}
