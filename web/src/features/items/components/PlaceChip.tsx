import { MapPin } from 'lucide-react'
import { Chip } from '@/components/ui/chip'
import type { Place } from '@/lib/api/types'
import { mapsUrl, placeLabel } from '../places'

/**
 * PlaceChip shows an item's place; it opens Google Maps in a new tab without
 * triggering the surrounding row. `link={false}` renders the plain chip, for
 * places inside another interactive control.
 */
export function PlaceChip({ place, link = true }: { place: Place; link?: boolean }) {
  const href = link ? mapsUrl(place) : undefined
  const label = placeLabel(place)
  const chip = (
    <Chip tone="location" icon={MapPin} title={place.address || undefined} className={href ? 'hover:underline' : undefined}>
      {href && <span className="sr-only">Open in Google Maps: </span>}
      {label}
    </Chip>
  )
  if (!href) return chip
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-place-link=""
      className="inline-flex max-w-full rounded-[6px] focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.stopPropagation()
      }}
    >
      {chip}
    </a>
  )
}
