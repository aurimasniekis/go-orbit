import * as React from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { announce } from '@/lib/announce'
import { ApiError, errorMessage } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import type { View, ViewInput } from '@/lib/api/types'
import { etagFor } from '@/features/items/api'
import { applyInput, getView, putView, toInput } from './view-api'

/**
 * Quick view changes made from the page (layout switch, table columns, the
 * sidebar order): applied to the cached list at once, then saved in order,
 * one request per view at a time, each based on the revision the previous
 * one returned. A conflict (someone else saved the view) re-reads the view
 * and applies the same change on top once; any other failure puts the last
 * saved copy back and says why.
 */

export interface ViewWriter {
  /** patch changes one view; `change` is applied to the latest saved copy. */
  patch: (id: string, change: (input: ViewInput, view: View) => ViewInput) => Promise<View | undefined>
  /** store puts a server copy into the cache (after a save elsewhere). */
  store: (view: View) => void
}

function cachedList(qc: QueryClient): View[] | null | undefined {
  return qc.getQueryData<View[] | null>(qk.views)
}

export function setCachedView(qc: QueryClient, view: View) {
  qc.setQueryData<View[] | null>(qk.views, (list) => (list ? list.map((v) => (v.id === view.id ? view : v)) : list))
}

export function createViewWriter(qc: QueryClient): ViewWriter {
  const saved = new Map<string, View>()
  const pending = new Map<string, number>()
  const chains = new Map<string, Promise<unknown>>()

  const store = (view: View) => {
    saved.set(view.id, view)
    setCachedView(qc, view)
  }

  function patch(id: string, change: (input: ViewInput, view: View) => ViewInput): Promise<View | undefined> {
    const current = cachedList(qc)?.find((v) => v.id === id)
    if (!current) return Promise.resolve(undefined)
    if (!pending.get(id)) saved.set(id, current)
    pending.set(id, (pending.get(id) ?? 0) + 1)
    // Optimistic: the cached copy shows the change now.
    setCachedView(qc, applyInput(current, change(toInput(current), current)))

    const run = async (): Promise<View | undefined> => {
      let base = saved.get(id) ?? current
      try {
        let res: View
        try {
          res = await putView(id, change(toInput(base), base), etagFor(base.revision))
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 412)) throw e
          base = await getView(id)
          res = await putView(id, change(toInput(base), base), etagFor(base.revision))
        }
        saved.set(id, res)
        return res
      } catch (e) {
        announce(e instanceof ApiError && e.status === 409 ? 'Only the owner can change this view.' : errorMessage(e), 'error')
        return undefined
      } finally {
        const left = (pending.get(id) ?? 1) - 1
        pending.set(id, left)
        if (left === 0) {
          // Idle: show the saved copy (or put it back after a failure).
          const last = saved.get(id)
          if (last) setCachedView(qc, last)
          void qc.invalidateQueries({ queryKey: qk.views })
        }
      }
    }
    const next = (chains.get(id) ?? Promise.resolve()).then(run, run)
    chains.set(id, next)
    return next
  }

  return { patch, store }
}

const writers = new WeakMap<QueryClient, ViewWriter>()

/** useViewWriter returns the shared writer for quick view changes. */
export function useViewWriter(): ViewWriter {
  const qc = useQueryClient()
  return React.useMemo(() => {
    let w = writers.get(qc)
    if (!w) {
      w = createViewWriter(qc)
      writers.set(qc, w)
    }
    return w
  }, [qc])
}
