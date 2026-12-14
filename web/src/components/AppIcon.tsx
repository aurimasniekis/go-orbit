import { resolveIcon } from '@/lib/icons'

/**
 * AppIcon renders a stored icon value at one size. A curated lucide name draws
 * synchronously; an Iconify `set:name` is fetched by the browser from the
 * Iconify API (a same-size placeholder while loading, the fallback icon on error).
 */
export function AppIcon({ name, className = 'size-4', strokeWidth = 1.75 }: { name: string | null | undefined; className?: string; strokeWidth?: number }) {
  const I = resolveIcon(name)
  return <I className={className} strokeWidth={strokeWidth} aria-hidden="true" />
}
