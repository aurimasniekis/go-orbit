import type { Item, LabelKey, ViewLayout } from '@/lib/api/types'
import { groupItems, type ItemGroup } from '../grouping'
import type { ViewOptions } from '../options'
import { aisleModel, DONE_KEY } from './aisle/aisle'
import { boardColumns } from './board/board'
import { navOrder, timelineDays } from './timeline/timeline'

/** The Done group of an aisle list starts collapsed; this key in the collapsed set means "expanded". */
export const DONE_OPEN_KEY = 'aisle:done:open'

export interface GroupContext {
  groupBy: string
  options: ViewOptions
  labelKeys: Map<string, LabelKey>
  now: Date
}

/**
 * layoutGroups groups items the way the layout shows them, so keyboard order
 * (j/k) follows the screen: board columns, aisle sections then Done, the
 * timeline's date order; other layouts group by the view's group_by.
 */
export function layoutGroups(layout: ViewLayout, items: Item[], c: GroupContext): ItemGroup[] {
  switch (layout) {
    case 'board':
      return boardColumns(items, c.groupBy, c.options.board, c.labelKeys, c.now)
    case 'aisle': {
      const m = aisleModel(items, c.options.aisle.group_key, c.labelKeys, c.now)
      return m.done.items.length ? [...m.sections, m.done] : m.sections
    }
    case 'timeline':
      return [{ key: 'timeline', name: '', tone: 'neutral', items: navOrder(timelineDays(items, { field: c.options.timeline.date_field, now: c.now })) }]
    default:
      return groupItems(items, c.groupBy, c.labelKeys, c.now)
  }
}

/** navItems flattens the groups that are open, in order. */
export function navItems(layout: ViewLayout, groups: ItemGroup[], collapsed: ReadonlySet<string>): Item[] {
  return groups
    .filter((g) => {
      if (layout === 'aisle' && g.key === DONE_KEY) return collapsed.has(DONE_OPEN_KEY)
      return !(g.name && collapsed.has(g.key))
    })
    .flatMap((g) => g.items)
}
