import { useQuery } from '@tanstack/react-query'
import { viewsQuery } from '@/lib/api/queries'
import type { View } from '@/lib/api/types'
import { SMART_VIEWS, type SmartViewDef } from './smart-views'
import { sortCustomViews } from './view-order'

export interface SmartViewEntry extends SmartViewDef {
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

/** useViews merges the built-in smart views with /views (counts and custom views), degrading when the endpoint is missing. */
export function useViews(): NavViews {
  const q = useQuery(viewsQuery)
  const items = q.data ?? null
  if (!items) {
    return { smart: SMART_VIEWS, custom: [], status: q.isPending ? 'loading' : 'unavailable' }
  }
  const smart = SMART_VIEWS.map((def) => {
    const view = items.find((v) => v.system && v.slug === def.slug)
    return view ? { ...def, name: view.name || def.name, count: view.item_count, view } : def
  })
  const custom = sortCustomViews(items.filter((v) => !v.system))
  return { smart, custom, status: 'ready' }
}
