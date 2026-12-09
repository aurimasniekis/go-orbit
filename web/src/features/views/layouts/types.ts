import type { ItemActions } from '@/features/items/mutations'
import type { Item, LabelKey, View, ViewLayout } from '@/lib/api/types'
import type { ChipFields, ItemGroup } from '../grouping'
import type { OptionsPatch, ViewOptions } from '../options'

/**
 * LayoutProps is everything a view layout needs. ViewPage loads and filters
 * the items, groups them for the layout (layout-groups.ts), owns selection,
 * the inspector and keyboard shortcuts; a layout only renders and reports
 * intent. Every layout in layouts/index.ts implements this interface.
 */
export interface LayoutProps {
  /** The view being shown (with this device's preferences and any unsaved draft applied); undefined while /views is unavailable. */
  view: View | undefined
  /** The layout actually rendered. */
  layout: ViewLayout
  /** Items in display order, grouped for this layout (columns, aisles, days…). One unnamed group when nothing groups. */
  groups: ItemGroup[]
  /** Flat items in keyboard order (the visible groups). */
  items: Item[]
  /** Every loaded item (after quick filters), collapsed groups included. */
  allItems: Item[]
  /** The view's group_by, e.g. "labels.urgency" (its label is hidden from chips). */
  groupBy: string
  labelKeys: Map<string, LabelKey>
  fields: ChipFields
  /** view.visible_fields in their saved order (table columns, card fields). */
  visibleFields: string[]
  /** Typed view options with defaults. */
  options: ViewOptions
  /** Change options (saved to the view when the user owns it, else kept on this device). */
  setOptions: (patch: OptionsPatch) => void
  /** The effective sort ("field:dir"). */
  sort: string
  /** The effective filter (for "+ Add" prefill). */
  filter: string
  /** Keyboard/inspector selection. */
  selectedId: string | undefined
  onSelect: (id: string) => void
  /** Open the inspector for an item. */
  onOpen: (id: string) => void
  /** Status toggle: complete or reopen (ViewPage keeps the item briefly after completion). */
  onToggleDone: (item: Item) => void
  actions: ItemActions
  /** Collapsed group keys and the toggle. */
  collapsed: ReadonlySet<string>
  onToggleGroup: (key: string) => void
  /** Pagination: more pages exist; fetchMore loads the next one. */
  hasMore: boolean
  fetchingMore: boolean
  fetchMore: () => void
  /** Clock for date wording (refreshed every minute). */
  now: Date
  /** Open the Edit View drawer with a change prefilled (the table's "Save sort to view"). */
  onEditView?: (patch: { sort?: string }) => void
}
