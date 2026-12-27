import { Plus, X } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { keyName, labelValue } from '@/features/items/labels'
import type { LabelKey } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import { ENUM_VALUES, fieldKind, needsValue, newConditionId, OP_LABELS, opsFor, type Condition, type FilterModel, type Op } from '../filter/builder'

/** Builder field names (sentence case). */
export const BUILDER_FIELDS: { group: string; fields: { id: string; name: string }[] }[] = [
  {
    group: 'Item',
    fields: [
      { id: 'kind', name: 'Kind' },
      { id: 'status', name: 'Status' },
      { id: 'tags', name: 'Tags' },
      { id: 'title', name: 'Title' },
      { id: 'body', name: 'Notes' },
      { id: 'inbox', name: 'In the Inbox' },
      { id: 'owner', name: 'Owner' },
      { id: 'mentions', name: 'Mentions' },
      { id: 'source', name: 'Source' },
      { id: 'visibility', name: 'Visibility' },
    ],
  },
  {
    group: 'Dates',
    fields: [
      { id: 'due_at', name: 'Due' },
      { id: 'start_at', name: 'Starts' },
      { id: 'end_at', name: 'Ends' },
      { id: 'created_at', name: 'Created' },
      { id: 'updated_at', name: 'Updated' },
      { id: 'completed_at', name: 'Completed' },
    ],
  },
  {
    group: 'Has',
    fields: [
      { id: 'has_attachments', name: 'Has files' },
      { id: 'has_place', name: 'Has a place' },
      { id: 'has_reminders', name: 'Has reminders' },
      { id: 'all_day', name: 'All day' },
    ],
  },
]

const ownerLabels: Partial<Record<Op, string>> = { is: 'is me', is_not: 'is not me' }

function defaultValue(field: string, op: Op, labelKeys: Map<string, LabelKey>): Condition['value'] {
  if (!needsValue(op) || field === 'owner') return undefined
  if (op === 'any_of' || op === 'none_of') return []
  const kind = fieldKind(field, labelKeys)
  if (kind === 'enum') return ENUM_VALUES[field as keyof typeof ENUM_VALUES]?.[0]?.value
  if (kind === 'label-enum') return labelKeys.get(field.slice(7))?.values[0]?.value
  return ''
}

/** FilterBuilder: rows of field · operator · value, joined by all or any. */
export function FilterBuilder({ model, onChange, labelKeys }: { model: FilterModel; onChange: (m: FilterModel) => void; labelKeys: Map<string, LabelKey> }) {
  const setRow = (id: string, c: Partial<Condition>) => onChange({ ...model, conditions: model.conditions.map((r) => (r.id === id ? { ...r, ...c } : r)) })
  const remove = (id: string) => onChange({ ...model, conditions: model.conditions.filter((r) => r.id !== id) })
  const add = () => onChange({ ...model, conditions: [...model.conditions, { id: newConditionId(), field: 'status', op: 'is_not', value: 'done' }] })
  const labelFields = [...labelKeys.values()].sort((a, b) => a.position - b.position || a.key.localeCompare(b.key))

  return (
    <div className="flex flex-col gap-2">
      {model.conditions.length > 1 && (
        <div className="flex items-center gap-2 text-[13px] text-secondary">
          Match
          <Segmented
            label="Match"
            size="sm"
            value={model.match}
            onValueChange={(m) => onChange({ ...model, match: m })}
            options={[
              { value: 'all', label: 'All' },
              { value: 'any', label: 'Any' },
            ]}
          />
          of these
        </div>
      )}
      {model.conditions.length === 0 && <p className="rounded-md border border-dashed border-default px-3 py-3 text-[13px] text-muted">No conditions: every item you can see is in this view.</p>}
      <ul className="flex flex-col gap-2">
        {model.conditions.map((c, i) => {
          const kind = fieldKind(c.field, labelKeys)
          const ops = opsFor(kind, c.field)
          return (
            <li key={c.id} className="group/row rounded-md border border-subtle bg-surface p-2" data-condition="">
              <div className="flex items-center gap-1.5">
                <span className="w-9 shrink-0 text-center font-mono text-micro text-muted">{i === 0 ? 'where' : model.match === 'all' ? 'and' : 'or'}</span>
                <Select
                  value={c.field}
                  onValueChange={(field) => {
                    const op = opsFor(fieldKind(field, labelKeys), field)[0] ?? 'is'
                    setRow(c.id, { field, op, value: defaultValue(field, op, labelKeys) })
                  }}
                >
                  <SelectTrigger aria-label={`Condition ${i + 1} field`} className="min-w-0 flex-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BUILDER_FIELDS.map((g) => (
                      <SelectGroup key={g.group}>
                        <div className="px-2.5 pt-2 pb-1 text-micro text-muted">{g.group}</div>
                        {g.fields.map((f) => (
                          <SelectItem key={f.id} value={f.id}>
                            {f.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ))}
                    {labelFields.length > 0 && (
                      <SelectGroup>
                        <div className="px-2.5 pt-2 pb-1 text-micro text-muted">Labels</div>
                        {labelFields.map((k) => (
                          <SelectItem key={k.key} value={`labels.${k.key}`}>
                            {keyName(k.key, k)}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    )}
                    {c.field.startsWith('labels.') && !labelKeys.has(c.field.slice(7)) && <SelectItem value={c.field}>{c.field.slice(7)}</SelectItem>}
                  </SelectContent>
                </Select>
                <IconButton label={`Remove condition ${i + 1}`} icon={<X />} size="icon-sm" tooltip={false} onClick={() => remove(c.id)} className="pointer-coarse:size-11" />
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-[42px]">
                <Select
                  value={c.op}
                  onValueChange={(v) => {
                    const op = v as Op
                    const keepList = (op === 'any_of' || op === 'none_of') === Array.isArray(c.value)
                    setRow(c.id, { op, value: needsValue(op) && keepList && c.value !== undefined ? c.value : defaultValue(c.field, op, labelKeys) })
                  }}
                >
                  <SelectTrigger aria-label={`Condition ${i + 1} operator`} className="w-auto min-w-32 flex-none">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ops.map((o) => (
                      <SelectItem key={o} value={o}>
                        {(c.field === 'owner' && ownerLabels[o]) || OP_LABELS[o]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {needsValue(c.op) && c.field !== 'owner' && <ValueEditor c={c} index={i} labelKeys={labelKeys} onChange={(value) => setRow(c.id, { value })} />}
              </div>
              {c.field.startsWith('labels.') && (c.op === 'is_not' || c.op === 'is_other') && (
                <p className="mt-1 pl-[42px] text-meta text-muted">
                  {c.op === 'is_not' ? 'Also matches' : 'Only matches'} items {c.op === 'is_not' ? 'with no' : 'with'} {keyName(c.field.slice(7), labelKeys.get(c.field.slice(7))).toLowerCase()} set.
                </p>
              )}
            </li>
          )
        })}
      </ul>
      <Button variant="ghost" size="sm" onClick={add} className="self-start pointer-coarse:h-11">
        <Plus aria-hidden="true" strokeWidth={1.75} /> Add condition
      </Button>
    </div>
  )
}

function ValueEditor({ c, index, labelKeys, onChange }: { c: Condition; index: number; labelKeys: Map<string, LabelKey>; onChange: (v: Condition['value']) => void }) {
  const kind = fieldKind(c.field, labelKeys)
  const label = `Condition ${index + 1} value`
  let options: { value: string; name: string; tone?: string }[] | null = null
  if (kind === 'enum') options = ENUM_VALUES[c.field as keyof typeof ENUM_VALUES] ?? []
  if (kind === 'label-enum') {
    const def = labelKeys.get(c.field.slice(7))
    options = (def?.values ?? []).map((v) => ({ value: v.value, name: labelValue(def, v.value).name, tone: labelValue(def, v.value).tone }))
  }

  if (options && (c.op === 'any_of' || c.op === 'none_of')) {
    const chosen = Array.isArray(c.value) ? c.value : []
    return (
      <div role="group" aria-label={label} className="flex min-w-0 flex-1 flex-wrap gap-1">
        {options.map((o) => {
          const on = chosen.includes(o.value)
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? chosen.filter((x) => x !== o.value) : [...chosen, o.value])}
              className={cn(
                'h-7 rounded-full border px-2.5 text-meta transition-colors pointer-coarse:h-9',
                on ? 'border-accent/40 bg-accent-soft text-accent-fg' : 'border-default text-secondary hover:border-strong hover:text-primary',
              )}
            >
              {o.name}
            </button>
          )
        })}
      </div>
    )
  }
  if (options) {
    const v = typeof c.value === 'string' ? c.value : ''
    return (
      <Select value={v} onValueChange={onChange}>
        <SelectTrigger aria-label={label} className="min-w-32 flex-1">
          <SelectValue placeholder="Choose…" />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.name}
            </SelectItem>
          ))}
          {v && !options.some((o) => o.value === v) && <SelectItem value={v}>{v}</SelectItem>}
        </SelectContent>
      </Select>
    )
  }
  if (c.op === 'before' || c.op === 'on_or_after') {
    return <Input type="date" aria-label={label} value={typeof c.value === 'string' ? c.value : ''} onChange={(e) => onChange(e.target.value)} className="min-w-36 flex-1" />
  }
  if (kind === 'label-number' || c.op === 'gt' || c.op === 'lt') {
    return (
      <Input
        type="number"
        inputMode="decimal"
        aria-label={label}
        value={typeof c.value === 'number' ? String(c.value) : typeof c.value === 'string' ? c.value : ''}
        onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
        className="w-28 flex-1"
      />
    )
  }
  const text = Array.isArray(c.value) ? c.value.join(', ') : c.value === undefined ? '' : String(c.value)
  return (
    <Input
      aria-label={label}
      value={text}
      placeholder={kind === 'set' ? (c.field === 'tags' ? 'groceries' : 'handle') : 'Text'}
      onChange={(e) => onChange(kind === 'set' ? e.target.value.replace(/^[#@]/, '').trim().toLowerCase() : e.target.value)}
      className="min-w-32 flex-1"
      autoCapitalize="off"
    />
  )
}
