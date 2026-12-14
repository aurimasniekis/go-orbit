import type { IconRotation, IconStyle } from '@/lib/icon-style'
import { resolveStyledIcon } from '@/lib/styled-icon'

export type AppIconProps = {
  /** A stored icon value: a lucide name or an Iconify set:name. */
  name: string | null | undefined
  className?: string
  strokeWidth?: number
  /** The entity's icon_style. The props below override single fields of it (a picker previews with them). */
  iconStyle?: IconStyle | null
  /** A colour token (primary, urgent, …) or #rrggbb; "" for the text colour. */
  color?: string
  rotate?: IconRotation
  hFlip?: boolean
  vFlip?: boolean
}

/**
 * AppIcon renders a stored icon value at one size. A curated lucide name draws
 * synchronously; an Iconify `set:name` is fetched by the browser from the
 * Iconify API (a same-size placeholder while loading, the fallback icon on error).
 * iconStyle (and color/rotate/hFlip/vFlip) colour and transform either kind.
 */
export function AppIcon({ name, className = 'size-4', strokeWidth = 1.75, iconStyle, color, rotate, hFlip, vFlip }: AppIconProps) {
  const style: IconStyle = {
    ...iconStyle,
    ...(color !== undefined && { color }),
    ...(rotate !== undefined && { rotate }),
    ...(hFlip !== undefined && { h_flip: hFlip }),
    ...(vFlip !== undefined && { v_flip: vFlip }),
  }
  const I = resolveStyledIcon(name, style)
  return <I className={className} strokeWidth={strokeWidth} aria-hidden="true" />
}
