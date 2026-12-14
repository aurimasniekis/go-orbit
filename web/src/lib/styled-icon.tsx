import type * as React from 'react'
import type { LucideIcon, LucideProps } from 'lucide-react'
import { iconCSS, iconStyleKey, isDefaultIconStyle, normalizeIconStyle, type IconStyle } from './icon-style'
import { resolveIcon } from './icons'
import { RemoteIcon, remoteIconName } from './remote-icon'

const cache = new Map<string, LucideIcon>()

/**
 * resolveStyledIcon is resolveIcon with the entity's icon_style applied: a
 * component usable wherever a lucide icon is, stable for the same name and
 * style. Lucide icons get the colour and a CSS transform; Iconify icons get the
 * colour and Iconify's own rotate/hFlip/vFlip. The default style returns
 * exactly what resolveIcon returns.
 */
export function resolveStyledIcon(name: string | null | undefined, style: IconStyle | null | undefined): LucideIcon {
  const Base = resolveIcon(name)
  if (isDefaultIconStyle(style)) return Base
  const key = `${name ?? ''}|${iconStyleKey(style)}`
  let c = cache.get(key)
  if (!c) {
    const s = normalizeIconStyle(style)
    const remote = remoteIconName(Base)
    const css = iconCSS(s)
    const Comp: React.FC<LucideProps> = remote
      ? ({ className }) => <RemoteIcon name={remote} className={className} iconStyle={s} />
      : (props) => <Base {...props} style={{ ...props.style, ...css }} data-icon-style={iconStyleKey(s)} />
    Comp.displayName = `StyledIcon(${key})`
    c = Comp as unknown as LucideIcon
    cache.set(key, c)
  }
  return c
}

