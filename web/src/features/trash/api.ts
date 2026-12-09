import { infiniteQueryOptions } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { Item, Page } from '@/lib/api/types'
import { trashKeys } from './keys'

export { trashKeys }

/** Trashed items per page. */
export const TRASH_PAGE_SIZE = 50

/** The caller's trash, most recently deleted first (list-trash). */
export const trashQuery = infiniteQueryOptions({
  queryKey: trashKeys.list,
  queryFn: ({ pageParam, signal }) => api<Page<Item>>('/trash', { query: { limit: TRASH_PAGE_SIZE, cursor: pageParam }, signal }),
  initialPageParam: undefined as string | undefined,
  getNextPageParam: (last) => last.next_cursor || undefined,
})

/** deleteForever permanently deletes one trashed item (owner only). */
export function deleteForever(id: string): Promise<void> {
  return api<void>(`/trash/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

/** emptyTrash permanently deletes every item the caller owns in the trash. */
export function emptyTrash(): Promise<{ deleted: number }> {
  return api<{ deleted: number }>('/trash', { method: 'DELETE' })
}
