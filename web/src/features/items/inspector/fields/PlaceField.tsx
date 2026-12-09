import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { Place } from '@/lib/api/types'
import { cn } from '@/lib/utils'

interface Draft {
  name: string
  address: string
  lat: string
  lng: string
}

const toDraft = (p: Place | null): Draft => ({ name: p?.name ?? '', address: p?.address ?? '', lat: p?.lat?.toString() ?? '', lng: p?.lng?.toString() ?? '' })

/** validatePlace checks a draft and returns the Place to save or a message. */
export function validatePlace(d: Draft): { place: Place | null; error?: string } {
  const name = d.name.trim()
  const address = d.address.trim()
  const hasLat = d.lat.trim() !== ''
  const hasLng = d.lng.trim() !== ''
  if (!name && !address && !hasLat && !hasLng) return { place: null }
  if (hasLat !== hasLng) return { place: null, error: 'Give both latitude and longitude, or neither.' }
  const place: Place = {}
  if (name) place.name = name
  if (address) place.address = address
  if (hasLat) {
    const lat = Number(d.lat.replace(',', '.'))
    const lng = Number(d.lng.replace(',', '.'))
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) return { place: null, error: 'Latitude is a number from -90 to 90.' }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) return { place: null, error: 'Longitude is a number from -180 to 180.' }
    place.lat = lat
    place.lng = lng
  }
  return { place }
}

/** PlaceField edits an item's place: name, address and optional coordinates. */
export function PlaceField({ value, onChange }: { value: Place | null; onChange: (p: Place | null) => void }) {
  const [open, setOpen] = React.useState(false)
  const [draft, setDraft] = React.useState<Draft>(() => toDraft(value))
  const [error, setError] = React.useState<string>()
  const id = React.useId()
  const summary = value ? value.name || value.address || (value.lat !== undefined ? `${value.lat.toFixed(4)}, ${value.lng?.toFixed(4)}` : '') : ''

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (o) {
          setDraft(toDraft(value))
          setError(undefined)
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'flex min-h-8 min-w-0 flex-col items-start justify-center rounded-md border border-transparent px-2 py-1 text-left text-[13px] transition-colors hover:border-default hover:bg-canvas data-[state=open]:border-default data-[state=open]:bg-canvas pointer-coarse:min-h-11',
            summary ? 'text-primary' : 'text-muted',
          )}
        >
          <span className="sr-only">Place: </span>
          <span className="max-w-full truncate">{summary || 'Add place'}</span>
          {value?.name && value.address && <span className="max-w-full truncate text-meta font-normal text-muted">{value.address}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80" aria-label="Place">
        <form
          className="flex flex-col gap-2.5"
          onSubmit={(e) => {
            e.preventDefault()
            const r = validatePlace(draft)
            if (r.error) {
              setError(r.error)
              return
            }
            onChange(r.place)
            setOpen(false)
          }}
        >
          <label className="text-meta text-secondary" htmlFor={`${id}-name`}>
            Name
            <Input id={`${id}-name`} autoFocus className="mt-1" placeholder="Trader Joe's" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <label className="text-meta text-secondary" htmlFor={`${id}-addr`}>
            Address
            <Input id={`${id}-addr`} className="mt-1" placeholder="Street, city" value={draft.address} onChange={(e) => setDraft({ ...draft, address: e.target.value })} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-meta text-secondary" htmlFor={`${id}-lat`}>
              Latitude
              <Input id={`${id}-lat`} inputMode="decimal" className="mt-1 font-mono" placeholder="54.6872" value={draft.lat} onChange={(e) => setDraft({ ...draft, lat: e.target.value })} />
            </label>
            <label className="text-meta text-secondary" htmlFor={`${id}-lng`}>
              Longitude
              <Input id={`${id}-lng`} inputMode="decimal" className="mt-1 font-mono" placeholder="25.2797" value={draft.lng} onChange={(e) => setDraft({ ...draft, lng: e.target.value })} />
            </label>
          </div>
          {error && (
            <p role="alert" className="text-meta font-normal text-urgent-fg">
              {error}
            </p>
          )}
          <div className="mt-1 flex items-center gap-2">
            {value && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  onChange(null)
                  setOpen(false)
                }}
              >
                Remove place
              </Button>
            )}
            <Button type="submit" variant="primary" size="sm" className="ml-auto">
              Save place
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}
