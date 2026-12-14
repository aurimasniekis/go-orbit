import * as React from 'react'
import { Icon, iconLoaded, loadIcon } from '@iconify/react'
import { CircleDashed } from 'lucide-react'
import { iconColor, type IconStyle } from './icon-style'

// Loaded lazily (see remote-icon.tsx): @iconify/react stays out of the entry chunk.

/**
 * RemoteIconRender draws an Iconify icon ("set:name") with @iconify/react, which
 * fetches it from the public Iconify API. A same-size empty svg shows while it
 * loads; an icon that cannot be loaded shows the dashed circle until the page is
 * reloaded (@iconify/react remembers a failed name for the life of the page).
 * iconStyle (already normalized) sets the colour and Iconify's rotate/flip props.
 */
export default function RemoteIconRender({ name, className, iconStyle }: { name: string; className?: string; iconStyle?: IconStyle }) {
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
  const color = iconColor(iconStyle?.color)
  const style = color ? { color } : undefined
  if (failed) return <CircleDashed className={className} style={style} strokeWidth={1.75} aria-hidden="true" data-icon-error={name} />
  return (
    <Icon
      icon={name}
      className={className}
      style={style}
      // Iconify counts rotation in quarter turns.
      rotate={iconStyle?.rotate ? iconStyle.rotate / 90 : undefined}
      hFlip={iconStyle?.h_flip || undefined}
      vFlip={iconStyle?.v_flip || undefined}
      aria-hidden="true"
      data-icon={name}
      fallback={<svg viewBox="0 0 24 24" className={className} style={style} aria-hidden="true" data-icon-loading={name} />}
    />
  )
}
