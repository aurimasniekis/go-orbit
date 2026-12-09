import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowUpDown, ChevronLeft, Hash, Paperclip, Tags } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Chip } from '@/components/ui/chip'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Segmented } from '@/components/ui/segmented'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select'
import { keyName, labelValue } from '@/features/items/labels'
import { labelValuesQuery, tagsQuery } from '@/features/items/queries'
import type { LabelKey } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import { effectiveSort, SORTS, sortOptions, type SearchState, type SortKey, type StatusFilter } from './search-state'

interface SearchFiltersProps {
  state: SearchState
  onChange: (patch: Partial<SearchState>) => void
  labelKeys: LabelKey[]
  labelKeyMap: Map<string, LabelKey>
}

const pill =
  'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors pointer-coarse:h-11 pointer-coarse:px-3.5 [&_svg]:size-4 [&_svg]:shrink-0'
const pillOff = 'border-default bg-surface text-secondary hover:border-strong hover:text-primary data-[state=open]:border-strong data-[state=open]:text-primary'

/** SearchFilters is the chip row under the field (status, attachments, label value, tag, sort) and the chosen label and tag chips. */
export function SearchFilters({ state, onChange, labelKeys, labelKeyMap }: SearchFiltersProps) {
  const labelEntries = Object.entries(state.labels)
  return (
    <div className="flex flex-col gap-2.5">
      <div
        className="flex items-center gap-2 max-sm:-mx-4 max-sm:overflow-x-auto max-sm:px-4 max-sm:pb-1 max-sm:[scrollbar-width:none] sm:flex-wrap [&>*]:shrink-0"
        role="group"
        aria-label="Filters"
      >
        <Segmented<StatusFilter>
          label="Status"
          value={state.status}
          onValueChange={(status) => onChange({ status })}
          options={[
            { value: 'open', label: 'Open' },
            { value: 'done', label: 'Done' },
            { value: 'all', label: 'All' },
          ]}
          className="pointer-coarse:[&_button]:h-10 pointer-coarse:[&_button]:px-3.5"
        />
        <button type="button" aria-pressed={state.attachments} onClick={() => onChange({ attachments: !state.attachments })} className={cn(pill, state.attachments ? 'border-accent/30 bg-accent-soft text-accent-fg' : pillOff)}>
          <Paperclip strokeWidth={1.75} aria-hidden="true" /> Has attachment
        </button>
        <LabelPicker labelKeys={labelKeys} onPick={(k, v) => onChange({ labels: { ...state.labels, [k]: v } })} />
        <TagPicker chosen={state.tags} onPick={(t) => onChange({ tags: state.tags.includes(t) ? state.tags : [...state.tags, t] })} />
        <div className="ml-auto flex items-center gap-2 max-sm:ml-0 max-sm:pr-4">
          <ArrowUpDown className="size-4 text-secondary" strokeWidth={1.75} aria-hidden="true" />
          <Select value={effectiveSort(state)} onValueChange={(v) => onChange({ sort: v as SortKey })}>
            <SelectTrigger aria-label="Sort by" className="h-8 w-auto min-w-36 text-[13px] pointer-coarse:text-base">
              {SORTS.find((s) => s.value === effectiveSort(state))?.label}
            </SelectTrigger>
            <SelectContent align="end">
              {sortOptions(state).map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {(labelEntries.length > 0 || state.tags.length > 0) && (
        <ul className="flex flex-wrap items-center gap-1.5" aria-label="Active filters">
          {labelEntries.map(([k, v]) => {
            const def = labelKeyMap.get(k)
            const lv = labelValue(def, v)
            return (
              <li key={`l:${k}`}>
                <Chip tone={lv.tone} dot={lv.tone !== 'neutral'} removeLabel={`${keyName(k, def)}: ${lv.name}`} onRemove={() => onChange({ labels: Object.fromEntries(labelEntries.filter(([x]) => x !== k)) })} className="pointer-coarse:h-8">
                  <span className="text-secondary">{keyName(k, def)}: </span>
                  {lv.name}
                </Chip>
              </li>
            )
          })}
          {state.tags.map((t) => (
            <li key={`t:${t}`}>
              <Chip tone="neutral" removeLabel={`tag ${t}`} onRemove={() => onChange({ tags: state.tags.filter((x) => x !== t) })} className="pointer-coarse:h-8">{`#${t}`}</Chip>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const optionClass =
  'flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-[13px] text-secondary transition-colors hover:bg-elevated-hover hover:text-primary pointer-coarse:h-11'

/** LabelPicker: pick a label key, then one of its values in use (facets). */
function LabelPicker({ labelKeys, onPick }: { labelKeys: LabelKey[]; onPick: (key: string, value: string) => void }) {
  const [open, setOpen] = React.useState(false)
  const [key, setKey] = React.useState<LabelKey | null>(null)
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) setKey(null)
      }}
    >
      <PopoverTrigger asChild>
        <button type="button" className={cn(pill, pillOff)}>
          <Tags strokeWidth={1.75} aria-hidden="true" /> Label
        </button>
      </PopoverTrigger>
      <PopoverContent className="max-h-[min(var(--radix-popover-content-available-height),22rem)] w-64 overflow-y-auto p-1.5" aria-label="Filter by label">
        {key ? (
          <LabelValues
            def={key}
            onBack={() => setKey(null)}
            onPick={(v) => {
              onPick(key.key, v)
              setOpen(false)
              setKey(null)
            }}
          />
        ) : labelKeys.length === 0 ? (
          <p className="px-2 py-3 text-[13px] text-secondary">No labels yet. Add key=value to an item to create one.</p>
        ) : (
          <ul>
            {labelKeys.map((k) => (
              <li key={k.key}>
                <button type="button" className={optionClass} onClick={() => setKey(k)}>
                  {k.name || keyName(k.key, k)}
                  <span className="ml-auto font-mono text-micro text-secondary">{k.item_count}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}

function LabelValues({ def, onBack, onPick }: { def: LabelKey; onBack: () => void; onPick: (v: string) => void }) {
  const q = useQuery(labelValuesQuery(def.key))
  return (
    <div>
      <button type="button" onClick={onBack} className="mb-1 flex h-8 w-full items-center gap-1 rounded-sm px-1.5 text-[13px] font-medium text-primary hover:bg-elevated-hover pointer-coarse:h-11">
        <ChevronLeft className="size-4 text-secondary" strokeWidth={1.75} aria-hidden="true" /> {keyName(def.key, def)}
      </button>
      {q.isPending ? (
        <p className="px-2 py-2 text-[13px] text-secondary">Loading…</p>
      ) : (q.data ?? []).length === 0 ? (
        <p className="px-2 py-2 text-[13px] text-secondary">No item uses this label yet.</p>
      ) : (
        <ul>
          {q.data!.map((f) => (
            <li key={f.value}>
              <button type="button" className={optionClass} onClick={() => onPick(f.value)}>
                {labelValue(def, f.value).name}
                <span className="ml-auto font-mono text-micro text-secondary">{f.count}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** TagPicker: type to narrow the tags in use, pick one. */
function TagPicker({ chosen, onPick }: { chosen: string[]; onPick: (tag: string) => void }) {
  const [open, setOpen] = React.useState(false)
  const [prefix, setPrefix] = React.useState('')
  const q = useQuery({ ...tagsQuery(prefix.trim().replace(/^#+/, '').toLowerCase()), enabled: open })
  const tags = (q.data ?? []).filter((t) => !chosen.includes(t.tag))
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) setPrefix('')
      }}
    >
      <PopoverTrigger asChild>
        <button type="button" className={cn(pill, pillOff)}>
          <Hash strokeWidth={1.75} aria-hidden="true" /> Tag
        </button>
      </PopoverTrigger>
      <PopoverContent className="max-h-[min(var(--radix-popover-content-available-height),22rem)] w-64 overflow-y-auto p-1.5" aria-label="Filter by tag">
        <Input aria-label="Find a tag" placeholder="Find a tag" value={prefix} onChange={(e) => setPrefix(e.target.value)} autoFocus autoComplete="off" className="mb-1 pointer-coarse:text-base" />
        {q.isPending ? (
          <p className="px-2 py-2 text-[13px] text-secondary">Loading…</p>
        ) : tags.length === 0 ? (
          <p className="px-2 py-2 text-[13px] text-secondary">{prefix ? 'No tag starts with that.' : 'No tags yet.'}</p>
        ) : (
          <ul>
            {tags.map((t) => (
              <li key={t.tag}>
                <button
                  type="button"
                  className={optionClass}
                  onClick={() => {
                    onPick(t.tag)
                    setOpen(false)
                    setPrefix('')
                  }}
                >
                  #{t.tag}
                  <span className="ml-auto font-mono text-micro text-secondary">{t.count}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}

export function ClearFiltersButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="secondary" onClick={onClick}>
      Clear filters
    </Button>
  )
}
