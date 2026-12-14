import * as React from 'react'
import { Icon, getIcon, iconLoaded, loadIcon, type IconifyIcon } from '@iconify/react'
import { CircleDashed } from 'lucide-react'
import { sanitizeIconBody } from '@/lib/sanitize-svg'

// Loaded lazily (see remote-icon.tsx): @iconify/react and the sanitizer stay out of the entry chunk.

type State = { kind: 'loading' } | { kind: 'ok'; data: IconifyIcon } | { kind: 'error' }

/** cleanIcon reads a loaded icon and returns its data with a sanitized body, or null when it is not loaded. */
function cleanIcon(name: string): IconifyIcon | null {
  const data = iconLoaded(name) ? getIcon(name) : null
  return data ? { ...data, body: sanitizeIconBody(data.body) } : null
}

/**
 * RemoteIconRender draws an Iconify icon ("set:name") fetched by the browser
 * from the public Iconify API. The body is sanitized before it is rendered and
 * the icon is passed as data, never by name. A failed load is retried when the
 * component mounts again, when the browser comes back online and when the tab
 * becomes visible.
 */
export default function RemoteIconRender({ name, className }: { name: string; className?: string }) {
  const [state, setState] = React.useState<State>(() => {
    const data = cleanIcon(name)
    return data ? { kind: 'ok', data } : { kind: 'loading' }
  })
  const [attempt, setAttempt] = React.useState(0)
  React.useEffect(() => {
    const data = cleanIcon(name)
    if (data) {
      setState({ kind: 'ok', data })
      return
    }
    let live = true
    setState({ kind: 'loading' })
    loadIcon(name).then(
      () => {
        if (!live) return
        const d = cleanIcon(name)
        setState(d ? { kind: 'ok', data: d } : { kind: 'error' })
      },
      () => live && setState({ kind: 'error' }),
    )
    return () => {
      live = false
    }
  }, [name, attempt])
  const failed = state.kind === 'error'
  React.useEffect(() => {
    if (!failed) return
    const retry = () => {
      if (document.visibilityState !== 'hidden') setAttempt((n) => n + 1)
    }
    window.addEventListener('online', retry)
    document.addEventListener('visibilitychange', retry)
    return () => {
      window.removeEventListener('online', retry)
      document.removeEventListener('visibilitychange', retry)
    }
  }, [failed])
  if (state.kind === 'ok') return <Icon icon={state.data} className={className} aria-hidden="true" data-icon={name} />
  if (failed) return <CircleDashed className={className} strokeWidth={1.75} aria-hidden="true" data-icon-error={name} />
  return <svg viewBox="0 0 24 24" className={className} aria-hidden="true" data-icon-loading={name} />
}
