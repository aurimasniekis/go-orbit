import * as React from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { announce } from '@/lib/announce'
import { errorMessage } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import type { Folder, View } from '@/lib/api/types'
import { arrange, type Arrangement } from './folder-api'
import { applyArrangement } from './tree'

/**
 * createArrangeSaver saves moves and reorders with one arrange-views call
 * each. The cached lists show the new arrangement at once; calls are sent one
 * at a time and only the newest answer is applied, so a slow earlier answer
 * never puts an older arrangement back. A refusal restores what the server
 * last confirmed and says why.
 */
export function createArrangeSaver(qc: QueryClient) {
  let chain: Promise<unknown> = Promise.resolve()
  let generation = 0
  let confirmed: { views: View[] | null | undefined; folders: Folder[] | undefined } | undefined
  return (a: Arrangement): Promise<boolean> => {
    const gen = ++generation
    const views = qc.getQueryData<View[] | null>(qk.views)
    const folders = qc.getQueryData<Folder[]>(qk.viewFolders)
    confirmed ??= { views, folders }
    void qc.cancelQueries({ queryKey: qk.views })
    void qc.cancelQueries({ queryKey: qk.viewFolders })
    if (views && folders) {
      const next = applyArrangement(views, folders, a)
      qc.setQueryData<View[] | null>(qk.views, next.views)
      qc.setQueryData<Folder[]>(qk.viewFolders, next.folders)
    }
    const run = async (): Promise<boolean> => {
      try {
        const res = await arrange(a)
        confirmed = { views: res.views, folders: res.folders }
        if (gen === generation) {
          qc.setQueryData<View[] | null>(qk.views, res.views)
          qc.setQueryData<Folder[]>(qk.viewFolders, res.folders)
        }
        return true
      } catch (e) {
        if (gen === generation) {
          if (confirmed?.views) qc.setQueryData<View[] | null>(qk.views, confirmed.views)
          if (confirmed?.folders) qc.setQueryData<Folder[]>(qk.viewFolders, confirmed.folders)
          announce(`Not saved: ${errorMessage(e)}`, 'error')
        }
        return false
      } finally {
        if (gen === generation) {
          confirmed = undefined
          void qc.invalidateQueries({ queryKey: qk.views })
          void qc.invalidateQueries({ queryKey: qk.viewFolders })
        }
      }
    }
    const next = chain.then(run, run)
    chain = next
    return next
  }
}

const savers = new WeakMap<QueryClient, ReturnType<typeof createArrangeSaver>>()

/** useArrange returns the shared arrange saver (see createArrangeSaver). */
export function useArrange(): ReturnType<typeof createArrangeSaver> {
  const qc = useQueryClient()
  return React.useMemo(() => {
    let s = savers.get(qc)
    if (!s) {
      s = createArrangeSaver(qc)
      savers.set(qc, s)
    }
    return s
  }, [qc])
}
