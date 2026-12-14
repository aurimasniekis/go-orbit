import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, Plus, Tag, X } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { FieldNameMenu, useCanEditFields } from '@/features/labels/EditFieldMenu'
import { valueFromName, withValue } from '@/features/labels/model'
import { useLabelKeyWriter } from '@/features/labels/mutations'
import type { Item, LabelKey } from '@/lib/api/types'
import { resolveStyledIcon } from '@/lib/styled-icon'
import { cn } from '@/lib/utils'
import { Combobox } from '../../components/Combobox'
import { fromLocalInput, toLocalInput } from '../../dates'
import { colorTone, keyName, LABEL_KEY_RE, LABEL_VALUE_MAX, labelValue } from '../../labels'
import { labelValuesQuery } from '../../queries'
import { DetailRow, ghostField } from '../Section'
import { toneDot, toneText } from '@/components/ui/chip'

interface LabelFieldsProps {
  item: Item
  labelKeys: Map<string, LabelKey>
  keyList: LabelKey[]
  onSet: (key: string, value: string) => void
  onUnset: (key: string) => void
}

/**
 * LabelFields renders an item's labels as Details rows with an editor per
 * label key type (enum select with coloured values, text with suggestions,
 * number, date, duration) and an "Add label" picker. Values are shown by
 * their display name, never as key=value.
 */
export function LabelFields({ item, labelKeys, keyList, onSet, onUnset }: LabelFieldsProps) {
  const [draft, setDraft] = React.useState<string | null>(null)
  const keys = Object.keys(item.labels).sort((a, b) => (labelKeys.get(a)?.position ?? 1e9) - (labelKeys.get(b)?.position ?? 1e9) || a.localeCompare(b))
  if (draft && !keys.includes(draft)) keys.push(draft)

  return (
    <>
      {keys.map((k) => (
        <LabelRow
          key={k}
          labelKey={k}
          def={labelKeys.get(k)}
          value={item.labels[k] ?? ''}
          autoFocus={k === draft}
          onCommit={(v) => {
            if (k === draft) setDraft(null)
            if (v === '') {
              if (k in item.labels) onUnset(k)
            } else if (v !== item.labels[k]) onSet(k, v)
          }}
          onRemove={() => {
            if (k === draft) setDraft(null)
            if (k in item.labels) onUnset(k)
          }}
        />
      ))}
      <AddLabel existing={keys} keyList={keyList} onAdd={setDraft} />
    </>
  )
}

function LabelRow({ labelKey, def, value, autoFocus, onCommit, onRemove }: { labelKey: string; def: LabelKey | undefined; value: string; autoFocus: boolean; onCommit: (v: string) => void; onRemove: () => void }) {
  const name = keyName(labelKey, def)
  const id = React.useId()
  const type = def?.type ?? 'text'
  // With items.write the name is a menu ("Edit field…"), so editors carry their own accessible name.
  const menu = useCanEditFields()
  let editor: React.ReactNode
  if (type === 'enum' && def && def.values.length > 0) editor = <EnumEditor id={id} label={name} def={def} value={value} autoFocus={autoFocus} onCommit={onCommit} />
  else if (type === 'number')
    editor = <TextEditor id={id} label={name} value={value} autoFocus={autoFocus} onCommit={onCommit} inputMode="decimal" mono placeholder="0" validate={(v) => (v === '' || Number.isFinite(Number(v)) ? null : 'Enter a number')} />
  else if (type === 'date') editor = <DateEditor id={id} label={name} value={value} autoFocus={autoFocus} onCommit={onCommit} />
  else if (type === 'duration')
    editor = <TextEditor id={id} label={name} value={value} autoFocus={autoFocus} onCommit={onCommit} mono placeholder="1h 30m" validate={(v) => (v === '' || /^(\d+(\.\d+)?\s*(w|d|h|m|min|s)\s*)+$/i.test(v) ? null : 'Use a duration like 45m or 1h 30m')} />
  else editor = <TextValueEditor id={id} labelKey={labelKey} label={name} value={value} autoFocus={autoFocus} onCommit={onCommit} />

  return (
    <DetailRow icon={def?.icon ? resolveStyledIcon(def.icon, def.icon_style) : Tag} label={menu ? <FieldNameMenu labelKey={labelKey} name={name} /> : name} htmlFor={menu ? undefined : id} className="group/label">
      {editor}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${name}`}
        className="flex size-7 shrink-0 items-center justify-center rounded-sm text-faint transition-colors hover:bg-surface-hover hover:text-secondary pointer-coarse:size-10"
      >
        <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
      </button>
    </DetailRow>
  )
}

const CREATE = '\u0000create'

function EnumEditor({ id, label, def, value, autoFocus, onCommit }: { id: string; label: string; def: LabelKey; value: string; autoFocus: boolean; onCommit: (v: string) => void }) {
  const values = def.values.some((v) => v.value === value) || !value ? def.values : [...def.values, { value, name: value, color: 'neutral' as const }]
  const cur = labelValue(def, value)
  const canCreate = useCanEditFields()
  const [creating, setCreating] = React.useState(false)
  if (creating) return <CreateValue id={id} label={label} def={def} onDone={(v) => (setCreating(false), v && onCommit(v))} />
  return (
    <Select value={value || undefined} onValueChange={(v) => (v === CREATE ? setCreating(true) : onCommit(v))} defaultOpen={autoFocus && !value}>
      <SelectTrigger id={id} aria-label={label} className={cn('h-8 w-auto min-w-0 border-transparent bg-transparent px-2 text-[13px] hover:bg-canvas', value && toneText[cur.tone])}>
        {value ? (
          <span className="flex items-center gap-2">
            <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', toneDot[cur.tone])} />
            {cur.name}
          </span>
        ) : (
          <SelectValue placeholder="Choose…" />
        )}
      </SelectTrigger>
      <SelectContent className="min-w-40">
        {values.map((v) => {
          const tone = colorTone(v.color)
          return (
            <SelectItem key={v.value} value={v.value}>
              <span className="flex items-center gap-2">
                <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', toneDot[tone])} />
                {v.name || v.value}
              </span>
            </SelectItem>
          )
        })}
        {canCreate && (
          <>
            <SelectSeparator />
            <SelectItem value={CREATE} className="text-muted">
              <span className="flex items-center gap-2">
                <Plus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                Create value…
              </span>
            </SelectItem>
          </>
        )}
      </SelectContent>
    </Select>
  )
}

/**
 * CreateValue adds a choice to an enum field inline (the inspector's "Create
 * value…"): it saves the field with the new value appended (If-Match on its
 * revision; the lists show it at once and roll back on failure), then sets it
 * on the item. A name that matches an existing choice just picks it.
 */
function CreateValue({ id, label, def, onDone }: { id: string; label: string; def: LabelKey; onDone: (value: string | null) => void }) {
  const writer = useLabelKeyWriter()
  const [text, setText] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const submit = async () => {
    const n = text.trim()
    if (!n) return onDone(null)
    const value = valueFromName(n)
    const existing = def.values.find((v) => v.value === value || (v.name || '').toLowerCase() === n.toLowerCase())
    if (existing) return onDone(existing.value)
    setBusy(true)
    const r = await writer.update(def, withValue(def, value, n))
    setBusy(false)
    if (r.ok) onDone(value)
    else setError('The value was not added.')
  }
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex min-w-0 items-center gap-1">
        <input
          id={id}
          autoFocus
          value={text}
          disabled={busy}
          maxLength={80}
          aria-label={`New ${label} value`}
          aria-invalid={error ? true : undefined}
          placeholder={`New ${label.toLowerCase()} value`}
          onChange={(e) => {
            setText(e.target.value)
            setError(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void submit()
            }
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              onDone(null)
            }
          }}
          className={cn(ghostField, 'border-default bg-canvas', error && 'border-urgent/70')}
        />
        <button
          type="button"
          onClick={() => void submit()}
          disabled={busy || !text.trim()}
          aria-label={`Add ${text.trim() || 'value'} to ${label}`}
          className="flex size-7 shrink-0 items-center justify-center rounded-sm text-accent-fg transition-colors hover:bg-surface-hover disabled:text-faint pointer-coarse:size-10"
        >
          <Check className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
      {error && <p className="px-2 pt-0.5 text-meta font-normal text-urgent-fg">{error}</p>}
    </div>
  )
}

interface TextEditorProps {
  id: string
  label: string
  value: string
  autoFocus: boolean
  onCommit: (v: string) => void
  validate?: (v: string) => string | null
  mono?: boolean
  placeholder?: string
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode']
}

function TextEditor({ id, label, value, autoFocus, onCommit, validate, mono, placeholder, inputMode }: TextEditorProps) {
  const [text, setText] = React.useState(value)
  const [error, setError] = React.useState<string | null>(null)
  const focused = React.useRef(false)
  React.useEffect(() => {
    if (!focused.current) setText(value)
  }, [value])
  const commit = () => {
    const v = text.trim().slice(0, LABEL_VALUE_MAX)
    const err = validate?.(v) ?? null
    setError(err)
    if (!err) onCommit(v)
  }
  return (
    <div className="min-w-0 flex-1">
      <input
        id={id}
        aria-label={label}
        autoFocus={autoFocus}
        value={text}
        inputMode={inputMode}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        onFocus={() => (focused.current = true)}
        onBlur={() => {
          focused.current = false
          commit()
        }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
          }
          if (e.key === 'Escape') {
            setText(value)
            setError(null)
          }
        }}
        className={cn(ghostField, mono && 'font-mono', error && 'border-urgent/70')}
      />
      {error && (
        <p id={`${id}-err`} className="px-2 pt-0.5 text-meta font-normal text-urgent-fg">
          {error}
        </p>
      )}
    </div>
  )
}

function DateEditor({ id, label, value, autoFocus, onCommit }: { id: string; label: string; value: string; autoFocus: boolean; onCommit: (v: string) => void }) {
  // Date labels are stored as YYYY-MM-DD; older values in another form are shown as typed.
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : toLocalInput(value, true)
  return (
    <input
      id={id}
      aria-label={label}
      type="date"
      autoFocus={autoFocus}
      value={iso}
      onChange={(e) => {
        if (e.target.value === '' || fromLocalInput(e.target.value)) onCommit(e.target.value)
      }}
      className={cn(ghostField, 'w-auto font-mono [color-scheme:dark]')}
    />
  )
}

function TextValueEditor({ id, labelKey, label, value, autoFocus, onCommit }: { id: string; labelKey: string; label: string; value: string; autoFocus: boolean; onCommit: (v: string) => void }) {
  const [text, setText] = React.useState(value)
  const focused = React.useRef(false)
  React.useEffect(() => {
    if (!focused.current) setText(value)
  }, [value])
  const facets = useQuery({ ...labelValuesQuery(labelKey), enabled: focused.current || autoFocus })
  const needle = text.trim().toLowerCase()
  const options = (facets.data ?? [])
    .filter((f) => f.value !== text && (!needle || f.value.toLowerCase().includes(needle)))
    .slice(0, 8)
    .map((f) => ({ value: f.value, hint: f.count }))
  return (
    <Combobox
      id={id}
      label={label}
      autoFocus={autoFocus}
      openOnFocus
      value={text}
      onValueChange={setText}
      options={options}
      onPick={(v) => {
        setText(v)
        onCommit(v)
      }}
      onCommit={(v) => onCommit(v.trim().slice(0, LABEL_VALUE_MAX))}
      onFocus={() => {
        focused.current = true
        void facets.refetch()
      }}
      onBlur={() => {
        focused.current = false
        const v = text.trim().slice(0, LABEL_VALUE_MAX)
        if (v !== value) onCommit(v)
      }}
      placeholder="Value"
      className="min-w-0 flex-1"
      inputClassName={cn(ghostField, 'h-8')}
    />
  )
}

function AddLabel({ existing, keyList, onAdd }: { existing: string[]; keyList: LabelKey[]; onAdd: (key: string) => void }) {
  const [open, setOpen] = React.useState(false)
  const [text, setText] = React.useState('')
  const needle = text.trim().toLowerCase()
  const options = keyList
    .filter((k) => !existing.includes(k.key) && (!needle || k.key.includes(needle) || k.name.toLowerCase().includes(needle)))
    .slice(0, 8)
    .map((k) => ({ value: k.key, label: k.name || k.key, hint: k.key !== (k.name || '').toLowerCase() ? k.key : undefined }))
  const candidate = needle.replace(/[\s-]+/g, '_')
  const valid = LABEL_KEY_RE.test(candidate)
  const add = (k: string) => {
    onAdd(k)
    setOpen(false)
    setText('')
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="mt-0.5 -ml-1 flex h-8 items-center gap-2 rounded-md px-1 text-[13px] text-muted transition-colors hover:text-primary pointer-coarse:h-11">
          <Plus className="size-4" strokeWidth={1.75} aria-hidden="true" />
          Add label
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72" aria-label="Add label">
        <Combobox
          label="Label"
          autoFocus
          openOnFocus
          value={text}
          onValueChange={setText}
          options={options}
          onPick={add}
          onCommit={() => valid && !existing.includes(candidate) && add(candidate)}
          placeholder="Project, urgency, store…"
        />
        <p className="mt-2 text-meta font-normal text-muted">
          {needle && !options.some((o) => o.value === candidate)
            ? valid
              ? `Enter adds a new label “${candidate}”.`
              : 'Label names use lower-case letters, digits and _, starting with a letter.'
            : 'Pick a label, or type a new one.'}
        </p>
      </PopoverContent>
    </Popover>
  )
}
