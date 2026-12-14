import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, Search } from 'lucide-react'
import { AppIcon } from '@/components/AppIcon'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { fetchSetIcons, fetchSets, matchCurated, mergeResults, pushRecent, readRecent, searchIcons, useDebounced, type IconSet } from '@/lib/iconify'
import { compactIconStyle, iconStyleKey, type IconStyle } from '@/lib/icon-style'
import { iconNames } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { IconGrid } from './IconGrid'
import { IconStyleControls } from './IconStyleControls'

const ORBIT = '@orbit'
const ALL = '@all'
const SUGGESTED_MAX = 84

const rowClass = 'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-[13px] transition-colors hover:bg-surface-hover aria-pressed:bg-accent-soft aria-pressed:text-accent-fg pointer-coarse:min-h-11'

/**
 * IconPickerDialog is the full icon browser: the curated Orbit set, every
 * Iconify collection, search across all sets or inside one, a large preview and
 * recent icons. It fetches from the public Iconify API; if that is unreachable
 * the curated set stays usable.
 */
export function IconPickerDialog({
  open,
  onOpenChange,
  value,
  iconStyle,
  onSelect,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  value: string
  /** The icon's current style. Given (even as {}), the dialog shows the style controls and onSelect gets the chosen style. */
  iconStyle?: IconStyle | null
  onSelect: (name: string, style?: IconStyle) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Choose an icon" size="xl" className="md:top-[6vh] md:max-h-[88vh] max-md:h-[92dvh]">
        {open && (
          <Body
            value={value}
            iconStyle={iconStyle}
            onCancel={() => onOpenChange(false)}
            onSelect={(n, s) => {
              pushRecent(n)
              onSelect(n, s)
              onOpenChange(false)
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function Body({ value, iconStyle, onCancel, onSelect }: { value: string; iconStyle?: IconStyle | null; onCancel: () => void; onSelect: (n: string, s?: IconStyle) => void }) {
  const styleable = iconStyle !== undefined
  const [pickedStyle, setPickedStyle] = React.useState<IconStyle>(() => compactIconStyle(iconStyle))
  const styleChanged = styleable && iconStyleKey(pickedStyle) !== iconStyleKey(iconStyle)
  const [setId, setSetId] = React.useState<string>(ALL)
  const [setFilter, setSetFilter] = React.useState('')
  const [category, setCategory] = React.useState('')
  const [q, setQ] = React.useState('')
  const [picked, setPicked] = React.useState(value)
  const [setsOpen, setSetsOpen] = React.useState(false)
  const [recent] = React.useState(readRecent)
  const dq = useDebounced(q.trim().toLowerCase(), 250)

  const sets = useQuery({ queryKey: ['iconify', 'sets'], queryFn: ({ signal }) => fetchSets(signal), staleTime: Infinity, retry: 1 })
  const remoteSet = setId !== ORBIT && setId !== ALL
  const content = useQuery({ queryKey: ['iconify', 'set', setId], queryFn: ({ signal }) => fetchSetIcons(setId, signal), enabled: remoteSet, staleTime: Infinity, retry: 1 })
  const search = useQuery({
    queryKey: ['iconify', 'search', dq, remoteSet ? setId : ''],
    queryFn: ({ signal }) => searchIcons(dq, remoteSet ? setId : undefined, signal),
    enabled: dq.length >= 2 && setId !== ORBIT,
    staleTime: 60_000,
    retry: 1,
  })

  const byPrefix = React.useMemo(() => new Map((sets.data ?? []).map((s) => [s.prefix, s])), [sets.data])
  const current: IconSet | undefined = remoteSet ? byPrefix.get(setId) : undefined
  const categories = remoteSet ? Object.keys(content.data?.categories ?? {}).filter(Boolean).sort() : []

  const shown = React.useMemo<string[]>(() => {
    if (setId === ORBIT) return matchCurated(iconNames, dq)
    if (dq.length >= 2) return setId === ALL ? mergeResults(matchCurated(iconNames, dq), search.data) : (search.data ?? [])
    if (setId === ALL) return dq ? matchCurated(iconNames, dq) : recent.length > 0 ? recent : iconNames.slice(0, SUGGESTED_MAX)
    const c = content.data
    if (!c) return []
    return category ? (c.categories[category] ?? []) : c.all
  }, [setId, dq, search.data, content.data, category, recent])

  const filteredSets = (sets.data ?? []).filter((s) => {
    const f = setFilter.trim().toLowerCase()
    return !f || s.name.toLowerCase().includes(f) || s.prefix.includes(f) || s.category.toLowerCase().includes(f)
  })
  const setCategories = [...new Set((sets.data ?? []).map((s) => s.category).filter(Boolean))].sort()
  const [setCat, setSetCat] = React.useState('')
  const listedSets = filteredSets.filter((s) => !setCat || s.category === setCat)

  const choose = (id: string) => {
    setSetId(id)
    setCategory('')
    setSetsOpen(false)
  }
  const offline = sets.isError
  const loading = (remoteSet && content.isPending && !content.isError) || (dq.length >= 2 && setId !== ORBIT && search.isFetching)
  const remoteFailed = (remoteSet && content.isError) || (dq.length >= 2 && setId !== ORBIT && search.isError)
  const pickedLabel = picked || 'No icon'
  const showingRecent = setId === ALL && !dq && recent.length > 0
  const showingSuggested = setId === ALL && !dq && recent.length === 0
  const setName = setId === ORBIT ? 'Orbit' : setId === ALL ? 'Recent & all icons' : (current?.name ?? setId)

  return (
    <div className="flex min-h-[60vh] flex-col gap-3 md:h-[68vh] md:flex-row">
      <nav aria-label="Icon sets" className={cn('flex min-h-0 flex-col gap-2 md:w-64 md:shrink-0 md:border-r md:border-subtle md:pr-3', setsOpen ? 'max-md:flex-1' : 'max-md:hidden')}>
        <Input value={setFilter} onChange={(e) => setSetFilter(e.target.value)} placeholder="Filter sets" aria-label="Filter sets" />
        {setCategories.length > 0 && (
          <div role="group" aria-label="Set categories" className="no-scrollbar flex gap-1 overflow-x-auto pb-1">
            {['', ...setCategories.slice(0, 12)].map((c) => (
              <button key={c || 'all'} type="button" aria-pressed={setCat === c} onClick={() => setSetCat(c)} className="shrink-0 rounded-full border border-default px-2.5 py-1 text-[12px] text-secondary aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-fg pointer-coarse:min-h-9">
                {c || 'All'}
              </button>
            ))}
          </div>
        )}
        <ul aria-label="Sets" className="min-h-0 flex-1 overflow-y-auto">
          <li>
            <button type="button" aria-pressed={setId === ALL} onClick={() => choose(ALL)} className={rowClass}>
              <span className="font-medium">Recent &amp; all icons</span>
            </button>
          </li>
          <li>
            <button type="button" aria-pressed={setId === ORBIT} onClick={() => choose(ORBIT)} className={rowClass}>
              <span className="font-medium">Orbit</span>
              <span className="text-[12px] text-muted">{iconNames.length}</span>
            </button>
          </li>
          {sets.isPending && <li className="px-2.5 py-3 text-[13px] text-muted">Loading sets…</li>}
          {listedSets.map((s) => (
            <li key={s.prefix}>
              <button type="button" aria-pressed={setId === s.prefix} onClick={() => choose(s.prefix)} className={rowClass}>
                <span className="min-w-0 truncate">{s.name}</span>
                <span className="shrink-0 text-[12px] text-muted">{s.total}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col gap-3', setsOpen && 'max-md:hidden')}>
        <button type="button" onClick={() => setSetsOpen(true)} aria-label={`Set: ${setName}. Change set`} className="flex h-10 items-center justify-between rounded-md border border-default px-3 text-[13px] md:hidden">
          <span>{setName}</span>
          <ChevronDown className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </button>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" strokeWidth={1.75} aria-hidden="true" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={setId === ORBIT ? 'Search Orbit' : remoteSet ? `Search ${setName}` : 'Search all icons'} aria-label="Search icons" className="pl-8" autoFocus />
        </div>

        {offline && <p role="status" className="rounded-md bg-elevated px-3 py-2 text-[13px] text-secondary">Can't reach the Iconify icon service, so only your recent icons and the built-in Orbit icons are available right now.</p>}
        {remoteFailed && !offline && <p role="status" className="rounded-md bg-elevated px-3 py-2 text-[13px] text-secondary">Couldn't load icons from the Iconify icon service. Try again or pick another set.</p>}

        {current && (
          <div className="flex items-center gap-3 text-[12px] text-muted">
            <span className="flex gap-1.5 text-secondary">{current.samples.map((s) => <AppIcon key={s} name={`${current.prefix}:${s}`} className="size-4" />)}</span>
            <span className="min-w-0 truncate">{[current.author, current.license, `${current.total} icons`].filter(Boolean).join(' · ')}</span>
          </div>
        )}
        {categories.length > 0 && dq.length < 2 && (
          <div role="group" aria-label="Icon categories" className="no-scrollbar flex gap-1 overflow-x-auto pb-1">
            {['', ...categories].map((c) => (
              <button key={c || 'all'} type="button" aria-pressed={category === c} onClick={() => setCategory(c)} className="shrink-0 rounded-full border border-default px-2.5 py-1 text-[12px] text-secondary aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-fg pointer-coarse:min-h-9">
                {c || 'All'}
              </button>
            ))}
          </div>
        )}
        {recent.length > 0 && setId !== ALL && (
          <div>
            <div className="mb-1 text-micro text-muted">Recent</div>
            <div role="group" aria-label="Recent icons" className="flex flex-wrap gap-0.5">
              {recent.slice(0, 12).map((n) => (
                <button key={n} type="button" aria-label={n} title={n} aria-pressed={picked === n} onClick={() => setPicked(n)} className="flex size-9 items-center justify-center rounded-md text-secondary hover:bg-elevated-hover aria-pressed:bg-accent-soft aria-pressed:text-accent-fg pointer-coarse:size-11">
                  <AppIcon name={n} className="size-4" />
                </button>
              ))}
            </div>
          </div>
        )}

        {showingRecent && <div className="text-micro text-muted">Recent</div>}
        {showingSuggested && <div className="text-micro text-muted">Suggestions</div>}
        <div className="min-h-0 flex-1">
          {shown.length > 0 ? (
            <IconGrid items={shown} value={picked} onPick={setPicked} label={showingRecent ? 'Recent icons' : showingSuggested ? 'Suggested icons' : setId === ALL ? 'Icon results' : `${setName} icons`} className="h-full max-md:h-64" />
          ) : (
            <p role="status" className="px-2 py-6 text-center text-[13px] text-muted">
              {loading ? 'Loading icons…' : setId === ALL && dq.length < 2 ? 'No icon matches yet. Keep typing to search every set.' : remoteFailed || offline ? '' : 'No icon matches.'}
            </p>
          )}
        </div>

        {styleable && <IconStyleControls value={pickedStyle} onChange={setPickedStyle} className="border-t border-subtle pt-3" />}
        <div className="flex items-center gap-3 border-t border-subtle pt-3">
          <span className="flex size-14 shrink-0 items-center justify-center rounded-md border border-default bg-canvas text-accent-fg" aria-hidden="true">
            <AppIcon name={picked} className="size-8" iconStyle={pickedStyle} />
          </span>
          <div className="min-w-0 flex-1" aria-live="polite">
            <div className="text-[12px] text-muted">Selected</div>
            <div className="truncate font-mono text-[13px]" data-testid="icon-picked">{pickedLabel}</div>
          </div>
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
          <Button variant="primary" disabled={!picked || (picked === value && !styleChanged)} onClick={() => onSelect(picked, styleable ? pickedStyle : undefined)}>Select</Button>
        </div>
      </div>
    </div>
  )
}
