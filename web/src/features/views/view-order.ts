import * as React from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { announce } from '@/lib/announce'
import { errorMessage } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import type { View } from '@/lib/api/types'
import { orderViews } from './view-api'

/** sortCustomViews is the stable custom-view order everywhere: position, then name (as the API lists them). */
export function sortCustomViews(views: View[]): View[] {
  return [...views].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

/** reorderIds is the custom views' order after moving one to another's place, or null when nothing moves. */
export function reorderIds(views: View[], fromId: string, toId: string): string[] | null {
  const list = sortCustomViews(views)
  const from = list.findIndex((v) => v.id === fromId)
  const to = list.findIndex((v) => v.id === toId)
  if (from < 0 || to < 0 || from === to) return null
  const [moved] = list.splice(from, 1)
  list.splice(to, 0, moved!)
  return list.map((v) => v.id)
}

/** withOrder shows custom views at positions 1..n in `ids` order (the optimistic copy of order-views). */
export function withOrder(all: View[], ids: string[]): View[] {
  const pos = new Map(ids.map((id, i) => [id, i + 1]))
  return all.map((v) => (!v.system && pos.has(v.id) ? { ...v, position: pos.get(v.id)! } : v))
}

/**
 * createOrderSaver saves the sidebar order with one order-views call per
 * move (your own views move for everyone, views shared with you for you
 * only). The cached list shows the new order at once; moves are sent one at a
 * time, and only the newest move's answer is applied, so a slow earlier answer
 * never puts an older order back. A refusal restores the order the server
 * last confirmed.
 */
export function createOrderSaver(qc: QueryClient) {
  let chain: Promise<unknown> = Promise.resolve()
  let generation = 0
  let confirmed: View[] | null | undefined
  return (ids: string[]): Promise<void> => {
    const gen = ++generation
    const before = qc.getQueryData<View[] | null>(qk.views)
    if (confirmed === undefined) confirmed = before
    void qc.cancelQueries({ queryKey: qk.views })
    if (before) qc.setQueryData<View[] | null>(qk.views, withOrder(before, ids))
    const run = async () => {
      try {
        const list = await orderViews(ids)
        confirmed = list
        if (gen === generation) qc.setQueryData<View[] | null>(qk.views, list)
      } catch (e) {
        if (gen === generation) {
          if (confirmed) qc.setQueryData<View[] | null>(qk.views, confirmed)
          announce(`The view order was not saved: ${errorMessage(e)}`, 'error')
        }
      } finally {
        if (gen === generation) {
          confirmed = undefined
          void qc.invalidateQueries({ queryKey: qk.views })
        }
      }
    }
    const next = chain.then(run, run)
    chain = next
    return next
  }
}

const savers = new WeakMap<QueryClient, (ids: string[]) => Promise<void>>()

/** useSaveViewOrder returns the shared order saver (see createOrderSaver). */
export function useSaveViewOrder(): (ids: string[]) => Promise<void> {
  const qc = useQueryClient()
  return React.useMemo(() => {
    let s = savers.get(qc)
    if (!s) {
      s = createOrderSaver(qc)
      savers.set(qc, s)
    }
    return s
  }, [qc])
}
