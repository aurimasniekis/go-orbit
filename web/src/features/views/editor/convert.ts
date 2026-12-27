import { etagFor, getItem, listItems, updateItem } from '@/features/items/api'
import { ApiError, errorMessage } from '@/lib/api/client'
import type { Item } from '@/lib/api/types'

/**
 * "Turn these items into notes" in the view settings. Each item gets the
 * normal update (so reminders that already passed stay silent); one that
 * cannot be changed is reported by name and the rest carry on.
 */

/** tasksFilter narrows a view's filter to the items that are still tasks. */
export function tasksFilter(filter: string): string {
  return filter.trim() ? `(${filter}) && kind == "task"` : 'kind == "task"'
}

/** listTasks reads every task the view's filter matches, all pages. */
export async function listTasks(filter: string, signal?: AbortSignal): Promise<Item[]> {
  const out: Item[] = []
  let cursor: string | undefined
  do {
    const page = await listItems({ filter: tasksFilter(filter), cursor, limit: 100 }, signal)
    out.push(...page.items)
    cursor = page.next_cursor || undefined
  } while (cursor)
  return out
}

export interface Converted {
  changed: number
  failed: { title: string; reason: string }[]
}

async function toNote(item: Item): Promise<void> {
  try {
    await updateItem(item.id, { kind: 'note' }, etagFor(item.revision))
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 412)) throw e
    // Changed since it was listed: apply to the latest copy, once.
    const latest = await getItem(item.id)
    await updateItem(item.id, { kind: 'note' }, etagFor(latest.revision))
  }
}

export async function turnIntoNotes(items: readonly Item[]): Promise<Converted> {
  const out: Converted = { changed: 0, failed: [] }
  // One at a time: a large view must not run into the rate limit.
  for (const item of items) {
    try {
      await toNote(item)
      out.changed++
    } catch (e) {
      out.failed.push({ title: item.title || 'Untitled', reason: errorMessage(e) })
    }
  }
  return out
}

export const countItems = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`

/** convertSummary says how many changed and names every one that did not. */
export function convertSummary(r: Converted): string {
  const done = `Turned ${countItems(r.changed)} into ${r.changed === 1 ? 'a note' : 'notes'}.`
  if (!r.failed.length) return done
  return `${done} Could not change ${r.failed.map((f) => `“${f.title}” (${f.reason})`).join(', ')}.`
}
