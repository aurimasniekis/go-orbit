import * as React from 'react'
import { ArrowLeft, ArrowRight, CalendarOff, Hash, Repeat, RotateCcw, X } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select'
import type { Item } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import { useInspectorParam } from '../inspector-route'
import { isFinished, isNote } from '../notes'
import { BASIS_NAMES, describeRule, newRule, nextText, WEEKDAY_NAMES, WEEKDAYS, type RepeatBasis, type RepeatRule, type RepeatUnit } from '../repeat'
import { DetailRow, ghostField } from './Section'

type Preset = 'never' | 'day' | 'week' | 'month' | 'year' | 'custom'

const PRESETS: Record<Preset, string> = { never: 'Never', day: 'Daily', week: 'Weekly', month: 'Monthly', year: 'Yearly', custom: 'Custom' }
const UNIT_NAMES: Record<RepeatUnit, string> = { hour: 'hours', day: 'days', week: 'weeks', month: 'months', year: 'years' }

function presetOf(r: RepeatRule | null): Preset {
  if (!r) return 'never'
  return r.every === 1 && r.unit !== 'hour' && !r.weekdays?.length ? r.unit : 'custom'
}

const trigger = 'h-8 w-auto max-w-full border-transparent bg-transparent px-2 text-[13px] hover:bg-canvas pointer-coarse:h-11'

/**
 * RepeatRow sets how an item repeats (under Due). A finished item of a series
 * only shows its rule: the server takes a rule on unfinished items only. Below
 * are the links to the item before and after it.
 */
export function RepeatRow({ item, onChange, now }: { item: Item; onChange: (repeat: RepeatRule | null) => void; now: Date }) {
  const rule = item.repeat
  const [custom, setCustom] = React.useState(false)
  if (isNote(item)) return null
  const finished = isFinished(item)
  const dated = !!(item.due_at || item.start_at)
  const series = item.previous_item_id || item.next_item_id
  if (finished && !rule && !series) return null
  const preset = custom && rule ? 'custom' : presetOf(rule)

  const set = (patch: Partial<RepeatRule>) => {
    if (!rule) return
    // Keeps the interval and weekday controls on screen while an edit passes through a preset.
    if (preset === 'custom') setCustom(true)
    onChange(newRule({ ...rule, ...patch }))
  }
  const choose = (p: Preset) => {
    setCustom(p === 'custom')
    if (p === 'never') return onChange(null)
    const base = { basis: rule?.basis, until: rule?.until }
    if (p === 'custom') {
      if (!rule) onChange(newRule({ ...base, every: 2, unit: 'week' }))
      return
    }
    onChange(newRule({ ...base, every: 1, unit: p }))
  }
  // All-day items have no moment to count from; hours count from nothing else.
  const bases: RepeatBasis[] = rule?.unit === 'hour' ? ['completion_time'] : item.all_day ? ['schedule', 'completion_date'] : ['schedule', 'completion_date', 'completion_time']
  const units: RepeatUnit[] = item.all_day ? ['day', 'week', 'month', 'year'] : ['hour', 'day', 'week', 'month', 'year']

  return (
    <>
      <DetailRow icon={Repeat} label="Repeat" htmlFor={finished ? undefined : 'insp-repeat'}>
        {finished ? (
          <span className="px-2 text-[13px] text-secondary">{rule ? describeRule(rule) : 'Part of a series'}</span>
        ) : (
          <Select value={preset} onValueChange={(v) => choose(v as Preset)} disabled={!rule && !dated}>
            <SelectTrigger id="insp-repeat" className={trigger}>
              {PRESETS[preset]}
            </SelectTrigger>
            <SelectContent className="min-w-40">
              {(Object.keys(PRESETS) as Preset[]).map((p) => (
                <SelectItem key={p} value={p}>
                  {PRESETS[p]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </DetailRow>
      {!finished && !rule && !dated && <p className="pb-1 pl-7 text-meta text-muted">Set a due or start date to repeat this item.</p>}

      {!finished && rule && (
        <>
          {preset === 'custom' && (
            <>
              <DetailRow icon={Hash} label="Every" htmlFor="insp-repeat-every">
                <EveryInput value={rule.every} onCommit={(every) => set({ every })} />
                <Select value={rule.unit} onValueChange={(v) => set({ unit: v as RepeatUnit })}>
                  <SelectTrigger aria-label="Unit" className={trigger}>
                    {UNIT_NAMES[rule.unit]}
                  </SelectTrigger>
                  <SelectContent className="min-w-32">
                    {units.map((u) => (
                      <SelectItem key={u} value={u}>
                        {UNIT_NAMES[u]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </DetailRow>
              {rule.unit === 'week' && rule.basis === 'schedule' && (
                <div role="group" aria-label="Weekdays" className="flex flex-wrap gap-1 py-1 pl-7">
                  {WEEKDAYS.map((d) => {
                    const on = !!rule.weekdays?.includes(d)
                    return (
                      <button
                        key={d}
                        type="button"
                        aria-pressed={on}
                        onClick={() => set({ weekdays: on ? rule.weekdays?.filter((x) => x !== d) : [...(rule.weekdays ?? []), d] })}
                        className={cn(
                          'h-8 min-w-10 rounded-md border px-1 text-meta transition-colors focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none pointer-coarse:h-11 pointer-coarse:min-w-11',
                          on ? 'border-accent bg-accent-soft text-accent-fg' : 'border-default text-secondary hover:bg-canvas',
                        )}
                      >
                        {WEEKDAY_NAMES[d]}
                      </button>
                    )
                  })}
                </div>
              )}
            </>
          )}
          <DetailRow icon={RotateCcw} label="Count from" htmlFor="insp-repeat-basis">
            <Select value={rule.basis ?? 'schedule'} onValueChange={(v) => set({ basis: v as RepeatBasis })}>
              <SelectTrigger id="insp-repeat-basis" className={trigger}>
                {BASIS_NAMES[rule.basis ?? 'schedule']}
              </SelectTrigger>
              <SelectContent className="min-w-48">
                {bases.map((b) => (
                  <SelectItem key={b} value={b}>
                    {BASIS_NAMES[b]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </DetailRow>
          <DetailRow icon={CalendarOff} label="Last date" htmlFor="insp-repeat-until">
            <UntilInput value={rule.until ?? ''} onCommit={(until) => set({ until: until || null })} />
            {rule.until && <IconButton label="Remove the last date" icon={<X />} size="icon-sm" className="pointer-coarse:size-11" tooltip={false} onClick={() => set({ until: null })} />}
          </DetailRow>
          <p className="py-1 pl-7 text-meta text-muted" data-repeat-next="">
            {nextText(item, now)}
          </p>
        </>
      )}
      {series && <SeriesLinks item={item} />}
    </>
  )
}

function SeriesLinks({ item }: { item: Item }) {
  const { open } = useInspectorParam()
  return (
    <div className="flex flex-wrap gap-2 py-1 pl-7">
      {item.previous_item_id && (
        <Button size="sm" variant="ghost" className="pointer-coarse:h-11" onClick={() => open(item.previous_item_id!)}>
          <ArrowLeft aria-hidden="true" strokeWidth={1.75} /> Previous one
        </Button>
      )}
      {item.next_item_id && (
        <Button size="sm" variant="ghost" className="pointer-coarse:h-11" onClick={() => open(item.next_item_id!)}>
          Next one <ArrowRight aria-hidden="true" strokeWidth={1.75} />
        </Button>
      )}
    </div>
  )
}

/** commitOnEnter leaves the field, which saves it. */
const commitOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (e.key === 'Enter') e.currentTarget.blur()
}

/** EveryInput saves on leaving the field, so a half-typed number is never sent. */
function EveryInput({ value, onCommit }: { value: number; onCommit: (n: number) => void }) {
  const [text, setText] = React.useState(String(value))
  React.useEffect(() => setText(String(value)), [value])
  return (
    <input
      id="insp-repeat-every"
      type="number"
      inputMode="numeric"
      min={1}
      max={366}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={commitOnEnter}
      onBlur={() => {
        const n = Number(text)
        if (Number.isInteger(n) && n >= 1 && n <= 366 && n !== value) onCommit(n)
        else setText(String(value))
      }}
      className={cn(ghostField, 'w-20 shrink-0 border-default')}
    />
  )
}

/** UntilInput saves on leaving the field: a date input reports years such as 0002 while being typed. */
function UntilInput({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [text, setText] = React.useState(value)
  React.useEffect(() => setText(value), [value])
  return (
    <input
      id="insp-repeat-until"
      type="date"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={commitOnEnter}
      onBlur={() => {
        if (text !== value) onCommit(text)
      }}
      className={cn(ghostField, 'w-auto')}
    />
  )
}
