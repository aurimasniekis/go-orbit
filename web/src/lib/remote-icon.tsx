import * as React from 'react'
import { Icon, iconLoaded, loadIcon } from '@iconify/react'
import type { LucideIcon } from 'lucide-react'
import { CircleDashed } from 'lucide-react'

type State = 'loading' | 'ok' | 'error'

/**
 * RemoteIcon renders an Iconify icon ("set:name") fetched by the browser from
 * the public Iconify API. While it loads it shows an empty svg of the same
 * size; if it cannot be loaded it shows the fallback icon.
 */
export function RemoteIcon({ name, className, ...rest }: { name: string; className?: string } & React.SVGProps<SVGSVGElement>) {
  const [state, setState] = React.useState<State>(() => (iconLoaded(name) ? 'ok' : 'loading'))
  React.useEffect(() => {
    if (iconLoaded(name)) {
      setState('ok')
      return
    }
    let live = true
    setState('loading')
    loadIcon(name).then(
      () => live && setState('ok'),
      () => live && setState('error'),
    )
    return () => {
      live = false
    }
  }, [name])
  if (state === 'ok') return <Icon icon={name} className={className} aria-hidden="true" data-icon={name} />
  if (state === 'error') return <CircleDashed className={className} strokeWidth={1.75} aria-hidden="true" data-icon-error={name} />
  return <svg viewBox="0 0 24 24" className={className} aria-hidden="true" data-icon-loading={name} {...(rest.width ? { width: rest.width } : {})} />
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
