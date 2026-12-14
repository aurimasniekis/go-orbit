import * as React from 'react'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowDownWideNarrow, ArrowUpNarrowWide, GripVertical, Plus, Search, X } from 'lucide-react'
import { IconPickerDialog } from '@/components/icon-picker/IconPickerDialog'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Segmented } from '@/components/ui/segmented'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { keyName, labelValue, normaliseTag } from '@/features/items/labels'
import type { LabelKey, ViewLayout } from '@/lib/api/types'
import { iconNames, resolveIcon } from '@/lib/icons'
import { cn } from '@/lib/utils'
import { fieldName, TABLE_FIELDS } from '../layouts/table/columns'
import { readOptions, type OptionsPatch, type QuickFilter } from '../options'
import { quickFilterId } from '../quick-filters'
import { formatSort, parseSort, SORT_FIELDS } from '../sorting'

const sortedKeys = (m: Map<string, LabelKey>) => [...m.values()].sort((a, b) => a.position - b.position || a.key.localeCompare(b.key))

/** SectionTitle: the drawer's section headings. */
export function Section({ title, aside, children, className }: { title: string; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  const id = React.useId()
  return (
    <section aria-labelledby={id} className={cn('border-t border-subtle pt-4', className)}>
      <div className="mb-2.5 flex min-h-6 items-center justify-between gap-2">
        <h3 id={id} className="text-section text-primary">
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** Row: a label on the left and a control on the right. */
export function Row({ label, children, htmlFor }: { label: string; children: React.ReactNode; htmlFor?: string }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3">
      <label htmlFor={htmlFor} className="text-[13px] text-secondary">
        {label}
      </label>
      {children}
    </div>
  )
}

// ---- Icon picker ----------------------------------------------------------------

export function IconPicker({ value, onChange }: { value: string; onChange: (name: string) => void }) {
  const [open, setOpen] = React.useState(false)
  const [q, setQ] = React.useState('')
  const [more, setMore] = React.useState(false)
  const Icon = resolveIcon(value)
  const shown = iconNames.filter((n) => n.includes(q.trim().toLowerCase()))
  return (
    <>
    <IconPickerDialog open={more} onOpenChange={setMore} value={value} onSelect={onChange} />
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Icon: ${value || 'none'}. Change icon`}
          className="flex size-11 shrink-0 items-center justify-center rounded-md border border-default bg-canvas text-accent-fg transition-colors hover:border-strong hover:bg-surface-hover"
        >
          <Icon className="size-5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" strokeWidth={1.75} aria-hidden="true" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search icons" aria-label="Search icons" className="pl-8" autoFocus />
        </div>
        <div role="listbox" aria-label="Icons" className="mt-2 grid max-h-64 grid-cols-7 gap-0.5 overflow-y-auto">
          {shown.map((n) => {
            const I = resolveIcon(n)
            const on = n === value
            return (
              <button
                key={n}
                type="button"
                role="option"
                aria-selected={on}
                aria-label={n.replace(/-/g, ' ')}
                title={n.replace(/-/g, ' ')}
                onClick={() => {
                  onChange(n)
                  setOpen(false)
                }}
                className={cn('flex aspect-square items-center justify-center rounded-md text-secondary transition-colors hover:bg-elevated-hover hover:text-primary', on && 'bg-accent-soft text-accent-fg')}
              >
                <I className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </button>
            )
          })}
          {shown.length === 0 && <p className="col-span-7 px-2 py-4 text-center text-[13px] text-muted">No icon matches.</p>}
        </div>
        <Button
          variant="ghost"
          block
          className="mt-2"
          onClick={() => {
            setOpen(false)
            setMore(true)
          }}
        >
          More icons…
        </Button>
      </PopoverContent>
    </Popover>
    </>
  )
}

// ---- Group by -------------------------------------------------------------------

export function GroupBySelect({ value, onChange, labelKeys, layout, id }: { value: string; onChange: (v: string) => void; labelKeys: Map<string, LabelKey>; layout: ViewLayout; id?: string }) {
  const keys = sortedKeys(labelKeys)
  const enumKeys = keys.filter((k) => k.type === 'enum')
  const other = keys.filter((k) => k.type !== 'enum')
  return (
    <Select value={value || '__none'} onValueChange={(v) => onChange(v === '__none' ? '' : v)}>
      <SelectTrigger id={id} className="w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="__none">{layout === 'board' ? 'Status (default)' : 'Nothing'}</SelectItem>
        <SelectItem value="status">Status</SelectItem>
        <SelectItem value="due">Due date</SelectItem>
        <SelectItem value="source">Source</SelectItem>
        {enumKeys.length > 0 && (
          <SelectGroup>
            <div className="px-2.5 pt-2 pb-1 text-micro text-muted">Labels with values</div>
            {enumKeys.map((k) => (
              <SelectItem key={k.key} value={`labels.${k.key}`}>
                {keyName(k.key, k)}
              </SelectItem>
            ))}
          </SelectGroup>
        )}
        {other.length > 0 && (
          <SelectGroup>
            <div className="px-2.5 pt-2 pb-1 text-micro text-muted">Other labels</div>
            {other.map((k) => (
              <SelectItem key={k.key} value={`labels.${k.key}`}>
                {keyName(k.key, k)}
              </SelectItem>
            ))}
          </SelectGroup>
        )}
      </SelectContent>
    </Select>
  )
}

// ---- Sort -----------------------------------------------------------------------

const SORT_NAMES: Record<string, string> = {
  created_at: 'Created',
  updated_at: 'Updated',
  due_at: 'Due',
  start_at: 'Starts',
  title: 'Title',
  sort_key: 'Manual order',
}

/** SortEditor: the first rule is the view's (server) sort; the rest are tie-breakers kept in options.sort_more. */
export function SortEditor({ sort, more, onChange, labelKeys }: { sort: string; more: string[]; onChange: (sort: string, more: string[]) => void; labelKeys: Map<string, LabelKey> }) {
  const rules = [sort, ...more].filter(Boolean)
  const keys = sortedKeys(labelKeys)
  const set = (next: string[]) => onChange(next[0] ?? '', next.slice(1))
  const used = new Set(rules.map((r) => parseSort(r)?.field))
  const firstFree = [...SORT_FIELDS, ...keys.map((k) => `labels.${k.key}`)].find((f) => !used.has(f))
  return (
    <div className="flex flex-col gap-2">
      {rules.length === 0 && <p className="text-[13px] text-muted">Default order: newest first.</p>}
      {rules.map((r, i) => {
        const s = parseSort(r)!
        return (
          <div key={`${i}:${s.field}`} className="flex items-center gap-1.5">
            <span className="w-12 shrink-0 font-mono text-micro text-muted">{i === 0 ? 'sort by' : 'then'}</span>
            <Select value={s.field} onValueChange={(field) => set(rules.map((x, j) => (j === i ? formatSort({ field, desc: s.desc }) : x)))}>
              <SelectTrigger aria-label={i === 0 ? 'Sort by' : `Then by, rule ${i + 1}`} className="min-w-0 flex-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SORT_FIELDS.map((f) => (
                  <SelectItem key={f} value={f} disabled={used.has(f) && f !== s.field}>
                    {SORT_NAMES[f]}
                  </SelectItem>
                ))}
                {keys.length > 0 && (
                  <SelectGroup>
                    <div className="px-2.5 pt-2 pb-1 text-micro text-muted">Labels</div>
                    {keys.map((k) => (
                      <SelectItem key={k.key} value={`labels.${k.key}`} disabled={used.has(`labels.${k.key}`) && `labels.${k.key}` !== s.field}>
                        {keyName(k.key, k)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )}
              </SelectContent>
            </Select>
            <IconButton
              label={s.desc ? 'Descending. Switch to ascending' : 'Ascending. Switch to descending'}
              icon={s.desc ? <ArrowDownWideNarrow /> : <ArrowUpNarrowWide />}
              variant="secondary"
              tooltip={false}
              onClick={() => set(rules.map((x, j) => (j === i ? formatSort({ field: s.field, desc: !s.desc }) : x)))}
              className="pointer-coarse:size-11"
            />
            <IconButton label={`Remove sort rule ${i + 1}`} icon={<X />} size="icon-sm" tooltip={false} onClick={() => set(rules.filter((_, j) => j !== i))} className="pointer-coarse:size-11" />
          </div>
        )
      })}
      {firstFree && rules.length < 4 && (
        <Button variant="ghost" size="sm" className="self-start pointer-coarse:h-11" onClick={() => set([...rules, formatSort({ field: firstFree, desc: firstFree.endsWith('_at') })])}>
          <Plus aria-hidden="true" strokeWidth={1.75} /> {rules.length ? 'Add a tie-breaker' : 'Add sort'}
        </Button>
      )}
    </div>
  )
}

// ---- Visible fields ----------------------------------------------------------------

/** fieldCandidates are the fields a view can show (labels.<key> for each key). */
export function fieldCandidates(labelKeys: Map<string, LabelKey>): string[] {
  return ['status', 'labels', ...sortedKeys(labelKeys).map((k) => `labels.${k.key}`), ...TABLE_FIELDS.filter((f) => f !== 'status')]
}

function SortableField({ id, name, onRemove }: { id: string; name: string; onRemove: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('flex min-h-11 items-center gap-2 rounded-md border border-subtle bg-surface pr-1 pl-1', isDragging && 'relative z-10 border-default bg-elevated shadow-float')}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        data-sortable-handle=""
        aria-label={`Reorder ${name}`}
        className="flex size-9 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-muted hover:bg-surface-hover hover:text-primary active:cursor-grabbing pointer-coarse:size-11"
      >
        <GripVertical className="size-4" strokeWidth={1.75} aria-hidden="true" />
      </button>
      <span className="min-w-0 flex-1 truncate text-[13px] text-primary">{name}</span>
      <Switch checked onCheckedChange={() => onRemove()} aria-label={`Show ${name}`} className="mr-2" />
    </li>
  )
}

/** FieldsEditor: shown fields in order (drag to reorder) and the rest to switch on. */
export function FieldsEditor({ value, onChange, labelKeys }: { value: string[]; onChange: (v: string[]) => void; labelKeys: Map<string, LabelKey> }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const name = (f: string) => fieldName(f, labelKeys)
  const hidden = fieldCandidates(labelKeys).filter((f) => !value.includes(f))
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return
    onChange(arrayMove(value, value.indexOf(String(e.active.id)), value.indexOf(String(e.over.id))))
  }
  return (
    <div className="flex flex-col gap-3">
      {value.length === 0 && <p className="text-[13px] text-muted">Showing the default fields. Switch fields on to choose exactly what shows, in your order.</p>}
      {value.length > 0 && (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={onDragEnd}
          accessibility={{
            announcements: {
              onDragStart: ({ active }) => `Picked up ${name(String(active.id))}.`,
              onDragOver: ({ active, over }) => (over ? `${name(String(active.id))} is now at position ${value.indexOf(String(over.id)) + 1} of ${value.length}.` : ''),
              onDragEnd: ({ active, over }) => (over ? `${name(String(active.id))} dropped at position ${value.indexOf(String(over.id)) + 1}.` : 'Dropped.'),
              onDragCancel: ({ active }) => `Moving ${name(String(active.id))} was cancelled.`,
            },
          }}
        >
          <SortableContext items={value} strategy={verticalListSortingStrategy}>
            <ul aria-label="Shown fields" className="flex flex-col gap-1">
              {value.map((f) => (
                <SortableField key={f} id={f} name={name(f)} onRemove={() => onChange(value.filter((x) => x !== f))} />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}
      {hidden.length > 0 && (
        <ul aria-label="Hidden fields" className="flex flex-col">
          {hidden.map((f) => (
            <li key={f} className="flex min-h-11 items-center gap-2 pr-1 pl-12">
              <span className="min-w-0 flex-1 truncate text-[13px] text-muted">{name(f)}</span>
              <Switch checked={false} onCheckedChange={() => onChange([...value, f])} aria-label={`Show ${name(f)}`} className="mr-2" />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ---- Layout options ----------------------------------------------------------------

export function LayoutOptions({ layout, raw, groupBy, onChange, labelKeys }: { layout: ViewLayout; raw: Record<string, unknown>; groupBy: string; onChange: (p: OptionsPatch) => void; labelKeys: Map<string, LabelKey> }) {
  const o = readOptions(raw, { group_by: groupBy })
  const keys = sortedKeys(labelKeys)
  const ids = React.useId()
  const [tag, setTag] = React.useState('')
  switch (layout) {
    case 'board':
      return (
        <div className="flex flex-col">
          <Row label="Columns from">
            <Segmented
              label="Columns from"
              value={o.board.source}
              onValueChange={(source) => onChange({ board: { source } })}
              options={[
                { value: 'group', label: 'Group by' },
                { value: 'tags', label: 'Tags' },
              ]}
            />
          </Row>
          {o.board.source === 'tags' && (
            <div className="mb-2 flex flex-col gap-2">
              <div className="flex flex-wrap gap-1">
                {o.board.tags.map((t) => (
                  <span key={t} className="inline-flex h-7 items-center gap-1 rounded-full border border-default pr-1 pl-2.5 text-meta text-secondary">
                    #{t}
                    <button type="button" aria-label={`Remove column #${t}`} onClick={() => onChange({ board: { tags: o.board.tags.filter((x) => x !== t) } })} className="flex size-5 items-center justify-center rounded-full hover:bg-surface-hover hover:text-primary pointer-coarse:size-8">
                      <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
              <form
                className="flex gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault()
                  const t = normaliseTag(tag)
                  if (t && !o.board.tags.includes(t)) onChange({ board: { tags: [...o.board.tags, t] } })
                  setTag('')
                }}
              >
                <Input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="Add a tag column" aria-label="Tag column" autoCapitalize="off" />
                <Button type="submit" size="md" variant="secondary" disabled={!normaliseTag(tag)}>
                  Add
                </Button>
              </form>
            </div>
          )}
          <Row label="Hide empty columns" htmlFor={`${ids}-hide`}>
            <Switch id={`${ids}-hide`} checked={o.board.hide_empty} onCheckedChange={(v) => onChange({ board: { hide_empty: v } })} />
          </Row>
        </div>
      )
    case 'gallery':
      return (
        <Row label="Card size">
          <Segmented
            label="Card size"
            value={o.gallery.size}
            onValueChange={(size) => onChange({ gallery: { size } })}
            options={[
              { value: 'sm', label: 'Small' },
              { value: 'md', label: 'Medium' },
              { value: 'lg', label: 'Large' },
            ]}
          />
        </Row>
      )
    case 'timeline':
      return (
        <div className="flex flex-col">
          <Row label="Place items by" htmlFor={`${ids}-date`}>
            <Select value={o.timeline.date_field} onValueChange={(v) => onChange({ timeline: { date_field: v as 'auto' | 'start_at' | 'due_at' } })}>
              <SelectTrigger id={`${ids}-date`} className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Start, else due</SelectItem>
                <SelectItem value="start_at">Start date</SelectItem>
                <SelectItem value="due_at">Due date</SelectItem>
              </SelectContent>
            </Select>
          </Row>
          <Row label="Colour dots by" htmlFor={`${ids}-color`}>
            <Select value={o.timeline.color_by || '__none'} onValueChange={(v) => onChange({ timeline: { color_by: v === '__none' ? '' : v } })}>
              <SelectTrigger id={`${ids}-color`} className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none">{groupBy.startsWith('labels.') ? 'Group by label' : 'Accent'}</SelectItem>
                <SelectItem value="status">Status</SelectItem>
                <SelectItem value="source">Source</SelectItem>
                {keys
                  .filter((k) => k.type === 'enum')
                  .map((k) => (
                    <SelectItem key={k.key} value={`labels.${k.key}`}>
                      {keyName(k.key, k)}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Row>
        </div>
      )
    case 'aisle':
      return (
        <div className="flex flex-col">
          <Row label="Group into aisles by" htmlFor={`${ids}-aisle`}>
            <Select value={o.aisle.group_key} onValueChange={(v) => onChange({ aisle: { group_key: v } })}>
              <SelectTrigger id={`${ids}-aisle`} className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {keys.map((k) => (
                  <SelectItem key={k.key} value={k.key}>
                    {keyName(k.key, k)}
                  </SelectItem>
                ))}
                {!labelKeys.has(o.aisle.group_key) && <SelectItem value={o.aisle.group_key}>{o.aisle.group_key} (new)</SelectItem>}
              </SelectContent>
            </Select>
          </Row>
          <Row label="Quantity label" htmlFor={`${ids}-qty`}>
            <Select value={o.aisle.qty_key} onValueChange={(v) => onChange({ aisle: { qty_key: v } })}>
              <SelectTrigger id={`${ids}-qty`} className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {keys.map((k) => (
                  <SelectItem key={k.key} value={k.key}>
                    {keyName(k.key, k)}
                  </SelectItem>
                ))}
                {!labelKeys.has(o.aisle.qty_key) && <SelectItem value={o.aisle.qty_key}>{o.aisle.qty_key} (new)</SelectItem>}
              </SelectContent>
            </Select>
          </Row>
        </div>
      )
    case 'table':
      return (
        <Row label="Row density">
          <Segmented
            label="Row density"
            value={o.table.density}
            onValueChange={(density) => onChange({ table: { density } })}
            options={[
              { value: 'comfortable', label: 'Comfortable' },
              { value: 'compact', label: 'Compact' },
            ]}
          />
        </Row>
      )
    default:
      return <p className="text-[13px] text-muted">This layout has no extra options.</p>
  }
}

// ---- Quick filters ----------------------------------------------------------------

export function QuickFiltersEditor({ value, onChange, labelKeys }: { value: QuickFilter[]; onChange: (v: QuickFilter[]) => void; labelKeys: Map<string, LabelKey> }) {
  const enumKeys = sortedKeys(labelKeys).filter((k) => k.type === 'enum' && k.values.length > 0)
  const [key, setKey] = React.useState<string>(enumKeys[0]?.key ?? '__tag')
  const [tag, setTag] = React.useState('')
  const def = labelKeys.get(key)
  const has = (q: QuickFilter) => value.some((x) => quickFilterId(x) === quickFilterId(q))
  const add = (q: QuickFilter) => !has(q) && onChange([...value, q])
  return (
    <div className="flex flex-col gap-2.5">
      {value.length === 0 && <p className="text-[13px] text-muted">Chips under the header that narrow the view in one tap.</p>}
      {value.length > 0 && (
        <ul aria-label="Quick filter chips" className="flex flex-wrap gap-1">
          {value.map((q) => {
            const id = quickFilterId(q)
            const text = q.kind === 'tag' ? `#${q.tag}` : `${keyName(q.key, labelKeys.get(q.key))}: ${labelValue(labelKeys.get(q.key), q.value).name}`
            return (
              <li key={id} className="inline-flex h-7 items-center gap-1 rounded-full border border-default pr-1 pl-2.5 text-meta text-secondary">
                {text}
                <button type="button" aria-label={`Remove ${text}`} onClick={() => onChange(value.filter((x) => quickFilterId(x) !== id))} className="flex size-5 items-center justify-center rounded-full hover:bg-surface-hover hover:text-primary pointer-coarse:size-8">
                  <X className="size-3" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <Select value={key} onValueChange={setKey}>
          <SelectTrigger aria-label="Chip source" className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {enumKeys.map((k) => (
              <SelectItem key={k.key} value={k.key}>
                {keyName(k.key, k)}
              </SelectItem>
            ))}
            <SelectItem value="__tag">Tag</SelectItem>
          </SelectContent>
        </Select>
        {key === '__tag' ? (
          <form
            className="flex min-w-0 flex-1 gap-1.5"
            onSubmit={(e) => {
              e.preventDefault()
              const t = normaliseTag(tag)
              if (t) add({ kind: 'tag', tag: t })
              setTag('')
            }}
          >
            <Input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="tag" aria-label="Tag chip" autoCapitalize="off" />
            <Button type="submit" variant="secondary" disabled={!normaliseTag(tag)}>
              Add
            </Button>
          </form>
        ) : (
          <div className="flex flex-wrap gap-1">
            {(def?.values ?? []).map((v) => {
              const q: QuickFilter = { kind: 'label', key, value: v.value }
              const on = has(q)
              return (
                <button
                  key={v.value}
                  type="button"
                  aria-pressed={on}
                  onClick={() => (on ? onChange(value.filter((x) => quickFilterId(x) !== quickFilterId(q))) : add(q))}
                  className={cn('h-8 rounded-full border px-2.5 text-meta transition-colors pointer-coarse:h-10', on ? 'border-accent/40 bg-accent-soft text-accent-fg' : 'border-default text-secondary hover:border-strong hover:text-primary')}
                >
                  {v.name || v.value}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
