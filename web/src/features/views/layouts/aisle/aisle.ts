import { groupItems, NONE_KEY, type ItemGroup } from '@/features/views/grouping'
import type { Item, LabelKey } from '@/lib/api/types'

/**
 * Aisle (shopping list) ordering: open items grouped by a label key in the
 * key's value order (the shop's walking order), items without it last as
 * "Other"; checked items sink to one "Done" group, most recently checked
 * first. Archived items were cleared and are left out.
 */

export const DONE_KEY = 'aisle:done'

export interface AisleModel {
  sections: ItemGroup[]
  done: ItemGroup
  total: number
  checked: number
}

export function aisleModel(items: Item[], groupKey: string, labelKeys: Map<string, LabelKey>, now: Date = new Date()): AisleModel {
  const live = items.filter((i) => i.status !== 'archived')
  const open = live.filter((i) => i.status !== 'done')
  const checked = live
    .filter((i) => i.status === 'done')
    .sort((a, b) => Date.parse(b.completed_at ?? b.updated_at) - Date.parse(a.completed_at ?? a.updated_at))
  const sections = open.length ? groupItems(open, `labels.${groupKey}`, labelKeys, now).map((g) => (g.key === NONE_KEY ? { ...g, name: 'Other' } : g)) : []
  return {
    sections,
    done: { key: DONE_KEY, name: 'Done', tone: 'location', items: checked },
    // Notes are listed with the rest but are not things to check off.
    total: live.filter((i) => i.kind !== 'note').length,
    checked: checked.length,
  }
}

/** aisleNavOrder is the keyboard order: sections top to bottom, then Done when expanded. */
export function aisleNavOrder(m: AisleModel, doneOpen: boolean): Item[] {
  return [...m.sections.flatMap((s) => s.items), ...(doneOpen ? m.done.items : [])]
}

/** quantity reads the quantity label ("3", "1 pint", "2x") for the row's badge. */
export function quantity(item: Item, qtyKey: string): string | null {
  const v = item.labels[qtyKey]?.trim()
  return v ? v : null
}
