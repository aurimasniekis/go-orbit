import * as React from 'react'
import type { LucideIcon } from 'lucide-react'
import { iconColor, isDefaultIconStyle, normalizeIconStyle, type IconStyle } from './icon-style'

// The Iconify renderer (@iconify/react) is a separate chunk, fetched the first time an Iconify icon is shown.
const Render = React.lazy(() => import('./remote-icon-render'))

/**
 * RemoteIcon renders an Iconify icon ("set:name"): a same-size placeholder until its code and data are loaded.
 * iconStyle colours it and applies Iconify's own rotate/hFlip/vFlip transforms.
 */
export function RemoteIcon({ name, className, iconStyle }: { name: string; className?: string; iconStyle?: IconStyle | null }) {
  const s = isDefaultIconStyle(iconStyle) ? undefined : normalizeIconStyle(iconStyle)
  const color = iconColor(s?.color)
  return (
    <React.Suspense fallback={<svg viewBox="0 0 24 24" className={className} style={color ? { color } : undefined} aria-hidden="true" data-icon-loading={name} />}>
      <Render name={name} className={className} iconStyle={s} />
    </React.Suspense>
  )
}

const cache = new Map<string, LucideIcon>()

/** The Iconify name a component from remoteIconComponent draws. */
const names = new WeakMap<object, string>()

/** remoteIconComponent returns a stable component for one Iconify name, usable wherever a lucide icon is. */
export function remoteIconComponent(name: string): LucideIcon {
  let c = cache.get(name)
  if (!c) {
    // strokeWidth is accepted for call-site parity with lucide; Iconify sets draw with their own stroke.
    const Comp = ({ className }: { className?: string; strokeWidth?: number }) => <RemoteIcon name={name} className={className} />
    Comp.displayName = `RemoteIcon(${name})`
    c = Comp as unknown as LucideIcon
    names.set(c, name)
    cache.set(name, c)
  }
  return c
}

/** remoteIconName is the Iconify name behind a component from remoteIconComponent; undefined for any other icon. */
export function remoteIconName(c: unknown): string | undefined {
  return typeof c === 'function' || (typeof c === 'object' && c !== null) ? names.get(c as object) : undefined
}
