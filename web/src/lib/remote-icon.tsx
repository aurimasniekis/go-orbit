import * as React from 'react'
import type { LucideIcon } from 'lucide-react'

// The Iconify renderer (and the sanitizer) is a separate chunk, fetched the first time an Iconify icon is shown.
const Render = React.lazy(() => import('./remote-icon-render'))

/** RemoteIcon renders an Iconify icon ("set:name"): a same-size placeholder until its code and data are loaded. */
export function RemoteIcon({ name, className }: { name: string; className?: string }) {
  return (
    <React.Suspense fallback={<svg viewBox="0 0 24 24" className={className} aria-hidden="true" data-icon-loading={name} />}>
      <Render name={name} className={className} />
    </React.Suspense>
  )
}

const cache = new Map<string, LucideIcon>()

/** remoteIconComponent returns a stable component for one Iconify name, usable wherever a lucide icon is. */
export function remoteIconComponent(name: string): LucideIcon {
  let c = cache.get(name)
  if (!c) {
    // strokeWidth is accepted for call-site parity with lucide; Iconify sets draw with their own stroke.
    const Comp = ({ className }: { className?: string; strokeWidth?: number }) => <RemoteIcon name={name} className={className} />
    Comp.displayName = `RemoteIcon(${name})`
    c = Comp as unknown as LucideIcon
    cache.set(name, c)
  }
  return c
}
