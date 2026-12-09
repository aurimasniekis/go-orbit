import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { announce } from '@/lib/announce'
import { ApiError, errorMessage } from '@/lib/api/client'
import type { Item, Page } from '@/lib/api/types'
import { qk } from '@/lib/api/queries'
import { removeItemFromLists } from '@/features/items/cache'
import { invalidateAfterWrite, useItemActions } from '@/features/items/mutations'
import { deleteForever, emptyTrash } from './api'
import { trashKeys } from './keys'

interface TrashPages {
  pages: Page<Item>[]
  pageParams: unknown[]
}

/** useTrashActions: restore, delete forever and empty trash, each updating the trash list at once. */
export function useTrashActions() {
  const qc = useQueryClient()
  const items = useItemActions()

  return React.useMemo(() => {
    const dropFromTrash = (ids: ReadonlySet<string> | 'all') =>
      qc.setQueryData<TrashPages>(trashKeys.list, (data) =>
        data ? { ...data, pages: data.pages.map((p) => ({ ...p, items: ids === 'all' ? [] : p.items.filter((i) => !ids.has(i.id)) })) } : data,
      )

    return {
      /** restore puts the item back (it appears in its lists again). */
      async restore(item: Item) {
        const res = await items.restore(item)
        if (res) dropFromTrash(new Set([item.id]))
        void qc.invalidateQueries({ queryKey: trashKeys.all })
        return !!res
      },
      /** deleteForever deletes the item for good; the caller confirms first. */
      async deleteForever(item: Item) {
        try {
          await deleteForever(item.id)
        } catch (e) {
          if (!(e instanceof ApiError && (e.status === 404 || e.status === 409))) {
            announce(errorMessage(e), 'error')
            throw e
          }
        }
        dropFromTrash(new Set([item.id]))
        qc.removeQueries({ queryKey: qk.item(item.id), exact: true })
        removeItemFromLists(qc, item.id)
        invalidateAfterWrite(qc)
        announce(`Deleted “${item.title}” for good`, 'success')
      },
      /** empty deletes everything the caller owns in the trash; the caller confirms first. */
      async empty() {
        try {
          const { deleted } = await emptyTrash()
          announce(deleted === 1 ? 'Deleted 1 item for good' : `Deleted ${deleted} items for good`, 'success')
        } catch (e) {
          announce(errorMessage(e), 'error')
          throw e
        }
        dropFromTrash('all')
        invalidateAfterWrite(qc)
      },
    }
  }, [qc, items])
}
