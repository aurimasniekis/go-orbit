import type { Place } from '@/lib/api/types'

/** placeLabel is the text a place chip shows: the name, else the address, else the coordinates; '' for an empty place. */
export function placeLabel(place: Place | null | undefined): string {
  if (!place) return ''
  if (place.name?.trim()) return place.name
  if (place.address?.trim()) return place.address
  return typeof place.lat === 'number' && typeof place.lng === 'number' ? `${place.lat}, ${place.lng}` : ''
}

/**
 * mapsUrl returns a Google Maps search URL for a place: coordinates when it has
 * them, else the address, else the name. It returns undefined for an empty place.
 */
export function mapsUrl(place: Place | null | undefined): string | undefined {
  if (!place) return undefined
  const query = typeof place.lat === 'number' && typeof place.lng === 'number' ? `${place.lat},${place.lng}` : place.address?.trim() || place.name?.trim() || ''
  if (!query) return undefined
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`
}
