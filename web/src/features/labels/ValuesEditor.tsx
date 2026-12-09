import * as React from 'react'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Check, GripVertical, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toneDot } from '@/components/ui/chip'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { LabelColor } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import { displayName, LABEL_COLORS, newUid, nextColor, valueFromName, type ValueDraft } from './model'

const plural = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`

/**
 * ValuesEditor edits a choice field's values in order (the order is the
 * group and sort order): drag or use the keyboard to reorder, a colour from
 * the token palette, a display name, and the stored value (fixed once
 * saved, since items carry it). Removing a value in use asks first. Values
 * found on items but not listed are offered with "Add to values".
 */
export function ValuesEditor({
  values,
  onChange,
  saved,
  counts,
  discovered,
  errors,
  disabled,
}: {
  values: ValueDraft[]
  onChange: (v: ValueDraft[]) => void
  /** Values already saved on the server (their stored value is fixed). */
  saved: ReadonlySet<string>
  counts: Map<string, number>
  discovered: { value: string; count: number }[]
  errors?: Record<string, string>
  disabled?: boolean
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const [removing, setRemoving] = React.useState<ValueDraft>()
  const [draft, setDraft] = React.useState('')
  const [draftError, setDraftError] = React.useState<string>()
  const ids = values.map((v) => v.uid)
  const name = (uid: string) => {
    const v = values.find((x) => x.uid === uid)
    return v ? v.name || v.value : 'value'
  }
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return
    onChange(arrayMove(values, ids.indexOf(String(e.active.id)), ids.indexOf(String(e.over.id))))
  }
  const patch = (uid: string, p: Partial<ValueDraft>) => onChange(values.map((v) => (v.uid === uid ? { ...v, ...p } : v)))
  const remove = (v: ValueDraft) => {
    if ((counts.get(v.value) ?? 0) > 0 && saved.has(v.value)) setRemoving(v)
    else onChange(values.filter((x) => x.uid !== v.uid))
  }
  const add = (raw: string) => {
    const n = raw.trim()
    if (!n) return
    const value = valueFromName(n)
    if (values.some((v) => v.value === value)) {
      setDraftError(`“${value}” is already a choice`)
      return
    }
    onChange([...values, { uid: newUid(), value, name: n, color: nextColor(values) }])
    setDraft('')
    setDraftError(undefined)
  }
  const addDiscovered = (list: { value: string }[]) =>
    onChange([...values, ...list.map((d, i) => ({ uid: newUid(), value: d.value, name: displayName(d.value), color: nextColor(values, i) }))])

  return (
    <div className="flex flex-col gap-2">
      {values.length === 0 && <p className="text-[13px] text-muted">No choices yet. Add the values this field can take; their order is the group and sort order.</p>}
      {values.length > 0 && (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={onDragEnd}
          accessibility={{
            announcements: {
              onDragStart: ({ active }) => `Picked up ${name(String(active.id))}.`,
              onDragOver: ({ active, over }) => (over ? `${name(String(active.id))} is now at position ${ids.indexOf(String(over.id)) + 1} of ${ids.length}.` : ''),
              onDragEnd: ({ active, over }) => (over ? `${name(String(active.id))} dropped at position ${ids.indexOf(String(over.id)) + 1}.` : 'Dropped.'),
              onDragCancel: ({ active }) => `Moving ${name(String(active.id))} was cancelled.`,
            },
          }}
        >
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            <ul aria-label="Choices" className="flex flex-col gap-1">
              {values.map((v) => (
                <ValueRow
                  key={v.uid}
                  v={v}
                  fixed={saved.has(v.value)}
                  count={counts.get(v.value) ?? 0}
                  error={errors?.[v.uid]}
                  disabled={disabled}
                  onPatch={(p) => patch(v.uid, p)}
                  onRemove={() => remove(v)}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}
      {!disabled && (
        // Not a <form>: the editor sits inside the field's form, and Enter here adds a choice instead of saving.
        <div className="flex flex-col gap-1">
          <div className="flex gap-1.5">
            <Input
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value)
                setDraftError(undefined)
              }}
              placeholder="New choice, e.g. High"
              aria-label="New choice"
              aria-invalid={draftError ? true : undefined}
              maxLength={80}
              enterKeyHint="done"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  add(draft)
                }
              }}
              className="flex-1"
            />
            <Button type="button" onClick={() => add(draft)} disabled={!draft.trim()}>
              <Plus aria-hidden="true" strokeWidth={1.75} /> Add
            </Button>
          </div>
          {draftError && <p className="text-meta font-normal text-urgent-fg">{draftError}</p>}
        </div>
      )}
      {!disabled && discovered.length > 0 && (
        <div className="mt-2 rounded-md border border-dashed border-default p-3" data-discovered="">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-[13px] text-secondary">In use on items but not a choice yet</p>
            {discovered.length > 1 && (
              <Button size="sm" variant="ghost" onClick={() => addDiscovered(discovered)}>
                Add all
              </Button>
            )}
          </div>
          <ul className="flex flex-col gap-1" aria-label="Values in use but not listed">
            {discovered.map((d) => (
              <li key={d.value} className="flex min-h-9 items-center gap-2 pointer-coarse:min-h-11">
                <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-primary">{d.value}</span>
                <span className="shrink-0 text-meta text-muted tabular">{plural(d.count)}</span>
                <Button size="sm" onClick={() => addDiscovered([d])} aria-label={`Add ${d.value} to values`}>
                  Add to values
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(undefined)}
        title={`Remove “${removing?.name || removing?.value || ''}”?`}
        description={
          removing
            ? `${plural(counts.get(removing.value) ?? 0)} you can see use this value. They keep “${removing.value}” as plain text, without its name or colour, until you add it back.`
            : undefined
        }
        confirmLabel="Remove choice"
        tone="danger"
        onConfirm={() => {
          if (removing) onChange(values.filter((x) => x.uid !== removing.uid))
        }}
      />
    </div>
  )
}

function ValueRow({ v, fixed, count, error, disabled, onPatch, onRemove }: { v: ValueDraft; fixed: boolean; count: number; error?: string; disabled?: boolean; onPatch: (p: Partial<ValueDraft>) => void; onRemove: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: v.uid, disabled })
  const label = v.name || v.value || 'new choice'
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('rounded-md border border-subtle bg-surface p-1', isDragging && 'relative z-10 border-default bg-elevated shadow-float')}
      data-choice={v.value}
    >
      <div className="flex min-h-9 items-center gap-1.5">
        {!disabled && (
          <button
            type="button"
            {...attributes}
            {...listeners}
            aria-label={`Reorder ${label}`}
            className="flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-muted hover:bg-surface-hover hover:text-primary active:cursor-grabbing pointer-coarse:size-11"
          >
            <GripVertical className="size-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
        <ColorPicker value={v.color} label={label} disabled={disabled} onChange={(color) => onPatch({ color })} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-2">
          <Input
            value={v.name}
            onChange={(e) => onPatch({ name: e.target.value })}
            aria-label={`Name of ${v.value || 'new choice'}`}
            placeholder={displayName(v.value)}
            maxLength={80}
            disabled={disabled}
            className="w-full min-w-0 sm:w-auto sm:flex-1"
          />
          {fixed ? (
            <span className="truncate px-1 font-mono text-micro text-muted sm:w-24 sm:shrink-0" title="The stored value; items carry it, so it cannot change">
              {v.value}
            </span>
          ) : (
            <Input
              value={v.value}
              onChange={(e) => onPatch({ value: e.target.value })}
              aria-label={`Stored value of ${v.name || 'new choice'}`}
              aria-invalid={error ? true : undefined}
              maxLength={200}
              disabled={disabled}
              className="w-full min-w-0 font-mono sm:w-24 sm:flex-none"
            />
          )}
        </div>
        {count > 0 && (
          <span className="w-7 shrink-0 text-right text-meta text-muted tabular" title={`${plural(count)} use this value`}>
            {count}
            <span className="sr-only">{count === 1 ? ' item' : ' items'}</span>
          </span>
        )}
        {!disabled && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${label}`}
            className="flex size-8 shrink-0 items-center justify-center rounded-sm text-muted transition-colors hover:bg-surface-hover hover:text-primary pointer-coarse:size-11"
          >
            <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </div>
      {error && <p className="px-2 pt-1 pb-0.5 text-meta font-normal text-urgent-fg">{error}</p>}
    </li>
  )
}

function ColorPicker({ value, label, disabled, onChange }: { value: LabelColor; label: string; disabled?: boolean; onChange: (c: LabelColor) => void }) {
  const [open, setOpen] = React.useState(false)
  const current = LABEL_COLORS.find((c) => c.color === value)?.name ?? 'Grey'
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={`Colour of ${label}: ${current}. Change colour`}
          className="flex size-8 shrink-0 items-center justify-center rounded-sm hover:bg-surface-hover disabled:pointer-events-none pointer-coarse:size-11"
        >
          <span aria-hidden="true" className={cn('size-3 rounded-full', toneDot[value])} />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-1.5">
        <div role="radiogroup" aria-label={`Colour of ${label}`} className="flex gap-1">
          {LABEL_COLORS.map((c) => (
            <button
              key={c.color}
              type="button"
              role="radio"
              aria-checked={c.color === value}
              aria-label={c.name}
              title={c.name}
              onClick={() => {
                onChange(c.color)
                setOpen(false)
              }}
              className={cn('flex size-8 items-center justify-center rounded-sm transition-colors hover:bg-elevated-hover pointer-coarse:size-11', c.color === value && 'bg-elevated')}
            >
              <span aria-hidden="true" className={cn('flex size-4 items-center justify-center rounded-full', toneDot[c.color])}>
                {c.color === value && <Check className="size-3 text-canvas" strokeWidth={1.75} aria-hidden="true" />}
              </span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
