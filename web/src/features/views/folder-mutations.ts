import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { announce } from '@/lib/announce'
import { ApiError, errorMessage } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import type { Folder, FolderDeleted, FolderInput } from '@/lib/api/types'
import { createFolder, deleteFolder, getFolder, putFolder, toFolderInput } from './folder-api'

/** Folder changes with their cache refresh. Errors are thrown; callers show them. */
export function useFolderActions() {
  const qc = useQueryClient()
  return React.useMemo(() => {
    const refresh = () => {
      void qc.invalidateQueries({ queryKey: qk.viewFolders })
      void qc.invalidateQueries({ queryKey: qk.views })
      void qc.invalidateQueries({ queryKey: qk.itemLists, predicate: (q) => typeof q.queryKey[2] === 'object' && q.queryKey[2] !== null && 'folder' in q.queryKey[2] })
    }
    return {
      create: async (input: FolderInput): Promise<Folder> => {
        const f = await createFolder(input)
        refresh()
        return f
      },
      /** update saves `change` on top of the latest copy of the folder (one re-read when someone else saved first). */
      update: async (folder: Folder, change: (input: FolderInput) => FolderInput): Promise<Folder> => {
        let f: Folder
        try {
          f = await putFolder(folder.id, change(toFolderInput(folder)), folder.revision)
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 412)) throw e
          const fresh = await getFolder(folder.id)
          f = await putFolder(folder.id, change(toFolderInput(fresh)), fresh.revision)
        }
        refresh()
        return f
      },
      remove: async (folder: Folder, deleteViews: boolean): Promise<FolderDeleted> => {
        const r = await deleteFolder(folder.id, folder.revision, deleteViews)
        refresh()
        return r
      },
      refresh,
      fail: (e: unknown) => announce(errorMessage(e), 'error'),
    }
  }, [qc])
}
