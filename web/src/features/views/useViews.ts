import { useQuery } from '@tanstack/react-query'
import { viewsQuery } from '@/lib/api/queries'
import type { IconStyle } from '@/lib/icon-style'
import type { View } from '@/lib/api/types'
import { SMART_VIEWS, type SmartViewDef } from './smart-views'
import { sortCustomViews } from './view-order'

export interface SmartViewEntry extends Omit<SmartViewDef, 'icon'> {
  /** The server's icon for the built-in view, else the default one. */
  icon: string
  /** How the icon is drawn (colour, rotation, flips); unset means the default. */
  icon_style?: IconStyle
  /** Open item count, when the API provides it. */
  count?: number
  view?: View
}

export interface NavViews {
  smart: SmartViewEntry[]
  custom: View[]
  /** `unavailable` when /views is not served (yet): smart views show without counts. */
  status: 'loading' | 'ready' | 'unavailable'
}

/** mergeSmartViews overlays the server's built-in views (name, icon, icon style, count) on the static smart view list. */
export function mergeSmartViews(items: View[]): SmartViewEntry[] {
  return SMART_VIEWS.map((def) => {
    const view = items.find((v) => v.system && v.slug === def.slug)
    return view ? { ...def, name: view.name || def.name, icon: view.icon || def.icon, icon_style: view.icon_style, count: view.item_count, view } : def
  })
}

/** useViews merges the built-in smart views with /views (counts and custom views), degrading when the endpoint is missing. */
export function useViews(): NavViews {
  const q = useQuery(viewsQuery)
  const items = q.data ?? null
  if (!items) {
    return { smart: SMART_VIEWS, custom: [], status: q.isPending ? 'loading' : 'unavailable' }
  }
  const smart = mergeSmartViews(items)
  const custom = sortCustomViews(items.filter((v) => !v.system))
  return { smart, custom, status: 'ready' }
}
