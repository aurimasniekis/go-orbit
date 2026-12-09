import type { Item } from '@/lib/api/types'
import type { QuickFilter } from './options'

/** quickFilterId is a stable id for a chip (selection state, React keys). */
export function quickFilterId(q: QuickFilter): string {
  return q.kind === 'tag' ? `t:${q.tag}` : `l:${q.key}=${q.value}`
}

/**
 * applyQuickFilters narrows the loaded items to the active chips: chips on
 * the same label key (or all tag chips) are alternatives (any of them), and
 * different keys must all match. No active chips leaves the list as it is.
 */
export function applyQuickFilters(items: Item[], all: QuickFilter[], active: ReadonlySet<string>): Item[] {
  const on = all.filter((q) => active.has(quickFilterId(q)))
  if (on.length === 0) return items
  const groups = new Map<string, QuickFilter[]>()
  for (const q of on) {
    const g = q.kind === 'tag' ? '#tags' : q.key
    groups.set(g, [...(groups.get(g) ?? []), q])
  }
  return items.filter((it) =>
    [...groups.values()].every((qs) => qs.some((q) => (q.kind === 'tag' ? it.tags.includes(q.tag) : it.labels[q.key] === q.value))),
  )
}
