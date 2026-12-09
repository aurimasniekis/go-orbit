import * as React from 'react'
import type { LucideIcon } from 'lucide-react'
import { X } from 'lucide-react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

/**
 * Chip variants. `neutral` sits on the elevated surface; the accents use the
 * soft wash with the lightened accent for text (DESIGN.md "Chip"); `tag` is
 * the lighter muted style for `#tags`. Label values map their colour token
 * name (neutral | primary | time | location | urgent | mcp) straight onto
 * `tone`; values without a colour get one of the muted `tint1`–`tint6`
 * (features/items/labels.ts labelValue).
 */
export const chipVariants = cva(
  'inline-flex h-[22px] max-w-full shrink-0 items-center gap-1 rounded-sm border px-1.5 text-meta whitespace-nowrap [&_svg]:size-3 [&_svg]:shrink-0',
  {
    variants: {
      tone: {
        neutral: 'border-subtle bg-elevated text-secondary',
        primary: 'border-accent/25 bg-accent-soft text-accent-fg',
        time: 'border-time/25 bg-time-soft text-time-fg',
        location: 'border-location/25 bg-location-soft text-location-fg',
        urgent: 'border-urgent/25 bg-urgent-soft text-urgent-fg',
        mcp: 'border-mcp/25 bg-mcp-soft text-mcp-fg',
        tint1: 'border-tint1/25 bg-tint1-soft text-tint1-fg',
        tint2: 'border-tint2/25 bg-tint2-soft text-tint2-fg',
        tint3: 'border-tint3/25 bg-tint3-soft text-tint3-fg',
        tint4: 'border-tint4/25 bg-tint4-soft text-tint4-fg',
        tint5: 'border-tint5/25 bg-tint5-soft text-tint5-fg',
        tint6: 'border-tint6/25 bg-tint6-soft text-tint6-fg',
        tag: 'border-transparent bg-transparent px-1 font-normal text-muted',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
)

export type ChipTone = NonNullable<VariantProps<typeof chipVariants>['tone']>

const tints = [1, 2, 3, 4, 5, 6] as const

/** Per-tone classes shared by every layout, so a value looks the same as a chip, a dot, a ring or a bar. */
export const toneDot: Record<ChipTone, string> = {
  neutral: 'bg-secondary',
  primary: 'bg-accent',
  time: 'bg-time',
  location: 'bg-location',
  urgent: 'bg-urgent',
  mcp: 'bg-mcp',
  tag: 'bg-muted',
  tint1: 'bg-tint1',
  tint2: 'bg-tint2',
  tint3: 'bg-tint3',
  tint4: 'bg-tint4',
  tint5: 'bg-tint5',
  tint6: 'bg-tint6',
}
export const toneRing: Record<ChipTone, string> = {
  neutral: 'ring-secondary/25',
  primary: 'ring-accent/25',
  time: 'ring-time/25',
  location: 'ring-location/25',
  urgent: 'ring-urgent/25',
  mcp: 'ring-mcp/25',
  tag: 'ring-muted/25',
  tint1: 'ring-tint1/25',
  tint2: 'ring-tint2/25',
  tint3: 'ring-tint3/25',
  tint4: 'ring-tint4/25',
  tint5: 'ring-tint5/25',
  tint6: 'ring-tint6/25',
}
/** Soft wash with readable text (timeline span bars). */
export const toneBar: Record<ChipTone, string> = {
  neutral: 'bg-elevated text-secondary',
  primary: 'bg-accent-soft text-accent-fg',
  time: 'bg-time-soft text-time-fg',
  location: 'bg-location-soft text-location-fg',
  urgent: 'bg-urgent-soft text-urgent-fg',
  mcp: 'bg-mcp-soft text-mcp-fg',
  tag: 'bg-elevated text-muted',
  tint1: 'bg-tint1-soft text-tint1-fg',
  tint2: 'bg-tint2-soft text-tint2-fg',
  tint3: 'bg-tint3-soft text-tint3-fg',
  tint4: 'bg-tint4-soft text-tint4-fg',
  tint5: 'bg-tint5-soft text-tint5-fg',
  tint6: 'bg-tint6-soft text-tint6-fg',
}
/** Text in the tone (a value shown without a chip, e.g. a select's current value). */
export const toneText: Record<ChipTone, string> = {
  neutral: 'text-primary',
  primary: 'text-accent-fg',
  time: 'text-time-fg',
  location: 'text-location-fg',
  urgent: 'text-urgent-fg',
  mcp: 'text-mcp-fg',
  tag: 'text-muted',
  tint1: 'text-tint1-fg',
  tint2: 'text-tint2-fg',
  tint3: 'text-tint3-fg',
  tint4: 'text-tint4-fg',
  tint5: 'text-tint5-fg',
  tint6: 'text-tint6-fg',
}

/** tintFor picks a tint for a value deterministically (FNV-1a of its lower-cased text). */
export function tintFor(value: string): ChipTone {
  let h = 0x811c9dc5
  for (const ch of value.trim().toLowerCase()) {
    h ^= ch.codePointAt(0)!
    h = Math.imul(h, 0x01000193)
  }
  return `tint${tints[(h >>> 0) % tints.length]}` as ChipTone
}

export interface ChipProps extends Omit<React.ComponentProps<'span'>, 'children'> {
  tone?: ChipTone
  children: React.ReactNode
  /** Leading lucide icon. */
  icon?: LucideIcon
  /** Leading colour dot in the tone's accent. */
  dot?: boolean
  /** Renders a remove button; its accessible name is "Remove <label>". */
  onRemove?: () => void
  /** Text for the remove button's name when children are not plain text. */
  removeLabel?: string
}

/** Chip shows one piece of item metadata: a label value, alert, place, source or tag. */
export function Chip({ tone = 'neutral', icon: Icon, dot, onRemove, removeLabel, className, children, ...props }: ChipProps) {
  const name = removeLabel ?? (typeof children === 'string' ? children : 'item')
  return (
    <span className={cn(chipVariants({ tone }), onRemove && 'pr-0.5', className)} {...props}>
      {dot && <span aria-hidden="true" data-slot="dot" className={cn('size-1.5 shrink-0 rounded-full', toneDot[tone])} />}
      {Icon && <Icon aria-hidden="true" strokeWidth={1.75} />}
      <span className="min-w-0 truncate">{children}</span>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${name}`}
          className="relative ml-0.5 inline-flex size-4 items-center justify-center rounded-xs opacity-70 transition-opacity hover:bg-current/10 hover:opacity-100 pointer-coarse:before:absolute pointer-coarse:before:-inset-3 pointer-coarse:before:content-['']"
        >
          <X className="size-3" aria-hidden="true" />
        </button>
      )}
    </span>
  )
}
