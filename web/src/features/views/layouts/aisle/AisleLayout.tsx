import * as React from 'react'
import { Check, ChevronRight, ListChecks, SunMedium } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { toneDot } from '@/components/ui/chip'
import { ItemChips } from '@/features/items/components/ItemChips'
import { ItemMenu } from '@/features/items/components/ItemMenu'
import { completeItem } from '@/features/items/api'
import { NoteMarker } from '@/features/items/components/ItemCheck'
import { storeServerItem } from '@/features/items/cache'
import { invalidateAfterWrite } from '@/features/items/mutations'
import { plainPreview } from '@/features/items/text'
import { announce } from '@/lib/announce'
import { isNote } from '@/features/items/notes'
import type { Item } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import { prefillFromFilter } from '../../filter/builder'
import { NONE_KEY, type ItemGroup } from '../../grouping'
import { addPrefill } from '../board/board'
import { DONE_OPEN_KEY } from '../layout-groups'
import { AddButton, useKeepSelectedVisible } from '../shared'
import type { LayoutProps } from '../types'
import { aisleModel, quantity } from './aisle'
import { useWakeLock } from './useWakeLock'

const WAKE_KEY = 'orbit.aisle.wake'

/**
 * AisleLayout: the shopping list. Items are grouped by aisle in the shop's
 * walking order (the label key's value order). A whole row is the tap target:
 * tapping checks the item off and it sinks into the collapsed Done group,
 * struck through. The header shows progress ("7 of 12"), clears the done
 * items (archives them, with undo) and can keep the screen awake.
 */
export function AisleLayout(p: LayoutProps) {
  const ref = React.useRef<HTMLDivElement>(null)
  const qc = useQueryClient()
  useKeepSelectedVisible(p.selectedId, ref)
  const { group_key: groupKey, qty_key: qtyKey } = p.options.aisle
  const model = React.useMemo(() => aisleModel(p.allItems, groupKey, p.labelKeys, p.now), [p.allItems, groupKey, p.labelKeys, p.now])
  const doneOpen = p.collapsed.has(DONE_OPEN_KEY)
  const base = React.useMemo(() => prefillFromFilter(p.filter), [p.filter])

  // Chips skip the aisle and the quantity (both already shown).
  const chipLabels = React.useMemo<ReadonlySet<string>>(() => {
    const keys = p.fields.labels === true ? new Set(p.allItems.flatMap((i) => Object.keys(i.labels))) : new Set(p.fields.labels)
    keys.delete(groupKey)
    keys.delete(qtyKey)
    return keys
  }, [p.fields.labels, p.allItems, groupKey, qtyKey])

  const [wake, setWake] = React.useState(() => {
    try {
      return localStorage.getItem(WAKE_KEY) === '1'
    } catch {
      return false
    }
  })
  const lock = useWakeLock(wake)
  const toggleWake = () => {
    const next = !wake
    setWake(next)
    try {
      localStorage.setItem(WAKE_KEY, next ? '1' : '0')
    } catch {
      // Private mode: the toggle still works for this visit.
    }
  }

  const [status, setStatus] = React.useState('')
  const { onOpen } = p
  const check = React.useCallback(
    (item: Item) => {
      // A note has nothing to check off: tapping it opens it.
      if (isNote(item)) {
        onOpen(item.id)
        return
      }
      const done = item.status === 'done'
      void p.actions.update(item, { status: done ? 'open' : 'done' })
      const checked = model.checked + (done ? -1 : 1)
      setStatus(`${item.title} ${done ? 'unchecked' : 'checked'}. ${checked} of ${model.total}.`)
    },
    [p.actions, onOpen, model.checked, model.total],
  )

  const clearDone = () => {
    const items = model.done.items
    if (!items.length) return
    for (const it of items) void p.actions.update(it, { status: 'archived' })
    toast(`Cleared ${items.length} ${items.length === 1 ? 'item' : 'items'}`, {
      action: {
        label: 'Undo',
        // Undo marks them done again (complete-item needs no If-Match).
        onClick: () =>
          void Promise.allSettled(items.map((it) => completeItem(it.id).then((res) => storeServerItem(qc, res)))).then((rs) => {
            invalidateAfterWrite(qc)
            if (rs.some((r) => r.status === 'rejected')) announce('Some items could not be restored.', 'error')
          }),
      },
    })
  }

  const pct = model.total ? Math.round((model.checked / model.total) * 100) : 0
  const allDone = model.total > 0 && model.checked === model.total

  return (
    <div ref={ref} data-item-list="" role="region" aria-label="Shopping list" className="pb-10">
      <div className="sticky-top sticky z-[2] -mx-2 mb-1 bg-canvas/95 px-2 pt-1 pb-3 backdrop-blur-sm">
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 text-[13px] text-secondary">
            <span className="font-mono text-primary tabular">{model.checked}</span> of <span className="font-mono text-primary tabular">{model.total}</span>
            {allDone ? ' · all done' : ''}
          </p>
          {lock.supported && (
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={wake}
              onClick={toggleWake}
              className={cn('pointer-coarse:h-11', wake && 'bg-accent-soft text-accent-fg hover:bg-accent-soft hover:text-accent-fg')}
              title={wake ? 'The screen stays on while this list is open' : 'Keep the screen on while shopping'}
            >
              <SunMedium aria-hidden="true" strokeWidth={1.75} /> {wake ? 'Screen on' : 'Keep screen on'}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={clearDone} disabled={model.checked === 0} className="pointer-coarse:h-11">
            <ListChecks aria-hidden="true" strokeWidth={1.75} /> Clear done
          </Button>
        </div>
        <div
          role="progressbar"
          aria-label="Checked off"
          aria-valuemin={0}
          aria-valuemax={model.total}
          aria-valuenow={model.checked}
          aria-valuetext={`${model.checked} of ${model.total}`}
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-elevated"
        >
          <div className={cn('h-full rounded-full transition-[width] duration-300 ease-orbit motion-reduce:transition-none', allDone ? 'bg-location' : 'bg-accent')} style={{ width: `${pct}%` }} />
        </div>
      </div>
      <p role="status" className="sr-only">
        {status}
      </p>

      {model.sections.length === 0 && model.done.items.length === 0 && (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-default px-4 py-8 text-center">
          <p className="text-[13px] text-muted">The list is empty. Add what you need and it sorts itself by aisle.</p>
          <AddButton prefill={addPrefill(null, base)} label="Add an item" className="max-w-60 justify-center" />
        </div>
      )}

      {model.sections.map((g, i) => (
        <Section key={g.key} g={g} first={i === 0} collapsed={p.collapsed.has(g.key)} onToggle={() => p.onToggleGroup(g.key)}>
          <ul className="flex flex-col">
            {g.items.map((item) => (
              <Row key={item.id} item={item} p={p} qty={quantity(item, qtyKey)} chipLabels={chipLabels} onCheck={check} />
            ))}
          </ul>
          <AddButton
            prefill={addPrefill({ kind: 'label', key: groupKey, value: g.key === NONE_KEY ? null : g.key.slice(2) }, base)}
            label={g.key === NONE_KEY ? 'Add' : `Add to ${g.name}`}
            className="h-11 rounded-none border-0 border-t border-solid border-subtle px-4 pointer-coarse:h-12"
          />
        </Section>
      ))}

      {model.done.items.length > 0 && (
        <Section g={model.done} first={model.sections.length === 0} collapsed={!doneOpen} onToggle={() => p.onToggleGroup(DONE_OPEN_KEY)}>
          <ul className="flex flex-col">
            {model.done.items.map((item) => (
              <Row key={item.id} item={item} p={p} qty={quantity(item, qtyKey)} chipLabels={chipLabels} onCheck={check} />
            ))}
          </ul>
        </Section>
      )}
    </div>
  )
}

function Section({ g, first, collapsed, onToggle, children }: { g: ItemGroup; first: boolean; collapsed: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <section aria-label={g.name} className={cn('overflow-hidden rounded-xl border border-subtle bg-surface', !first && 'mt-3')}>
      <h2 className="flex">
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={onToggle}
          className="flex h-12 min-w-0 flex-1 items-center gap-2 px-3 text-left text-section text-primary transition-colors outline-offset-[-2px] hover:bg-surface-hover"
        >
          <ChevronRight className={cn('size-3.5 text-muted transition-transform duration-150 ease-orbit motion-reduce:transition-none', !collapsed && 'rotate-90')} strokeWidth={1.75} aria-hidden="true" />
          <span aria-hidden="true" className={cn('size-2 rounded-full', toneDot[g.tone])} />
          <span className="truncate">{g.name}</span>
          <span className="font-mono text-micro text-muted tabular">
            {g.items.length}
            <span className="sr-only">{g.items.length === 1 ? ' item' : ' items'}</span>
          </span>
        </button>
      </h2>
      {!collapsed && <div className="border-t border-subtle">{children}</div>}
    </section>
  )
}

const Row = React.memo(function Row({ item, p, qty, chipLabels, onCheck }: { item: Item; p: LayoutProps; qty: string | null; chipLabels: ReadonlySet<string>; onCheck: (item: Item) => void }) {
  const done = item.status === 'done'
  const selected = item.id === p.selectedId
  const note = isNote(item)
  const preview = plainPreview(item.body_md, 90)
  return (
    <li
      data-item-id={item.id}
      data-selected={selected || undefined}
      className={cn('group/row relative flex items-stretch border-b border-subtle last:border-b-0', 'data-[selected]:bg-accent-soft data-[selected]:shadow-[inset_2px_0_0_var(--accent-primary)]')}
    >
      <button
        type="button"
        role={note ? undefined : 'checkbox'}
        aria-checked={note ? undefined : done}
        onClick={() => {
          p.onSelect(item.id)
          onCheck(item)
        }}
        className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2 pr-1 pl-3 text-left transition-colors duration-150 ease-orbit outline-offset-[-2px] hover:bg-surface-hover active:bg-surface-hover"
      >
        {note ? (
          <NoteMarker item={item} className="size-6" />
        ) : (
          <span
            aria-hidden="true"
            className={cn(
              'flex size-6 shrink-0 items-center justify-center rounded-full border-[1.5px] transition-[background-color,border-color,transform] duration-150 ease-orbit motion-reduce:transition-none',
              done ? 'scale-95 border-location bg-location text-canvas' : 'border-strong group-hover/row:border-secondary',
            )}
          >
            {done && <Check className="size-4" strokeWidth={2.25} />}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className={cn('block text-[15px] leading-6 break-words', done ? 'text-muted line-through decoration-faint' : 'text-primary')}>{item.title || 'Untitled'}</span>
          {(preview || chipLabels.size > 0 || item.repeat) && !done && (
            <span className="flex flex-col gap-1">
              {preview && <span className="block truncate text-[13px] leading-5 text-muted">{preview}</span>}
              <ItemChips item={item} labelKeys={p.labelKeys} labels={chipLabels} tags={false} source={false} files={false} due="auto" placeLink={false} reminders={false} now={p.now} className="empty:hidden" />
            </span>
          )}
        </span>
        {qty && (
          <span className={cn('shrink-0 rounded-full border border-subtle bg-elevated px-2.5 py-0.5 text-meta tabular', done ? 'text-faint' : 'text-secondary')}>
            <span className="sr-only">Quantity </span>
            {qty}
          </span>
        )}
      </button>
      <div className="flex shrink-0 items-center">
        <ItemMenu item={item} actions={p.actions} onOpen={() => p.onOpen(item.id)} triggerClassName="mr-1 size-11 text-faint hover:text-primary data-[state=open]:text-primary" />
      </div>
    </li>
  )
})
