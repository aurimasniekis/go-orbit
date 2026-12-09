import type * as React from 'react'
import type { ViewLayout } from '@/lib/api/types'
import { AisleLayout } from './aisle/AisleLayout'
import { BoardLayout } from './board/BoardLayout'
import { GalleryLayout } from './gallery/GalleryLayout'
import { GridLayout } from './grid/GridLayout'
import { ListLayout } from './list/ListLayout'
import { TableLayout } from './table/TableLayout'
import { TimelineLayout } from './timeline/TimelineLayout'
import type { LayoutProps } from './types'

export type { LayoutProps } from './types'

/**
 * Layout registry. One component per layout, all taking LayoutProps
 * (types.ts); ViewPage groups the items for the layout (layout-groups.ts)
 * and owns selection, keyboard and the inspector. To add a layout: add the
 * component here, its grouping to layout-groups.ts, its options to
 * options.ts, and a preview to the editor's layout picker.
 */
export const LAYOUTS: Partial<Record<ViewLayout, React.ComponentType<LayoutProps>>> = {
  list: ListLayout,
  board: BoardLayout,
  table: TableLayout,
  gallery: GalleryLayout,
  timeline: TimelineLayout,
  aisle: AisleLayout,
  grid: GridLayout,
}

export const ALL_LAYOUTS: ViewLayout[] = ['list', 'board', 'table', 'gallery', 'timeline', 'aisle', 'grid']

/** resolveLayout returns the layout that will actually render for a view's layout. */
export function resolveLayout(layout: ViewLayout | undefined): { layout: ViewLayout; Component: React.ComponentType<LayoutProps> } {
  const want = layout ?? 'list'
  const C = LAYOUTS[want]
  return C ? { layout: want, Component: C } : { layout: 'list', Component: ListLayout }
}

/** isImplemented tells the layout switcher which options can be chosen. */
export function isImplemented(layout: ViewLayout): boolean {
  return !!LAYOUTS[layout]
}
