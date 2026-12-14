import * as React from 'react'
import { Icon, iconLoaded, loadIcon } from '@iconify/react'
import { CircleDashed } from 'lucide-react'

// Loaded lazily (see remote-icon.tsx): @iconify/react stays out of the entry chunk.

/**
 * RemoteIconRender draws an Iconify icon ("set:name") with @iconify/react, which
 * fetches it from the public Iconify API. A same-size empty svg shows while it
 * loads; an icon that cannot be loaded shows the dashed circle until the page is
 * reloaded (@iconify/react remembers a failed name for the life of the page).
 */
export default function RemoteIconRender({ name, className }: { name: string; className?: string }) {
  const [failed, setFailed] = React.useState(false)
  React.useEffect(() => {
    setFailed(false)
    if (iconLoaded(name)) return
    let live = true
    loadIcon(name).catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [name])
  if (failed) return <CircleDashed className={className} strokeWidth={1.75} aria-hidden="true" data-icon-error={name} />
  return <Icon icon={name} className={className} aria-hidden="true" data-icon={name} fallback={<svg viewBox="0 0 24 24" className={className} aria-hidden="true" data-icon-loading={name} />} />
}
