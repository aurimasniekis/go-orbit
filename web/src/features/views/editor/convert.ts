import { etagFor, listItems, updateItem } from '@/features/items/api'
import { ApiError, errorMessage } from '@/lib/api/client'
import type { Item } from '@/lib/api/types'
import { isQueued } from '@/lib/offline/items'

/**
 * "Turn these items into notes" in the view settings. Each item gets the
 * normal update (so reminders that already passed stay silent); one that
 * cannot be changed is reported by name and the rest carry on. It stops when
 * a change cannot be sent: a bulk change does not go on into the offline queue.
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
  /** Titles of repeating items, which cannot become notes and were not sent. */
  repeating?: string[]
  /** Items that changed meanwhile and no longer match, so they were not touched. */
  skipped?: number
  /** Set when it stopped early: items not changed yet, and how many of them wait in the offline queue. */
  stopped?: { left: number; queued: number }
}

/** 'skipped': no longer a task the view matches. */
type Outcome = 'changed' | 'queued' | 'skipped' | 'repeating'

async function toNote(item: Item, filter: string): Promise<Outcome> {
  const patch = async (it: Item): Promise<Outcome> => {
    if (it.repeat) return 'repeating'
    return isQueued(await updateItem(it.id, { kind: 'note' }, etagFor(it.revision))) ? 'queued' : 'changed'
  }
  try {
    return await patch(item)
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 412)) throw e
    // Changed since it was listed: apply to the latest copy, once, if it is still here.
    const latest = (await listTasks(filter)).find((i) => i.id === item.id)
    return latest ? patch(latest) : 'skipped'
  }
}

export async function turnIntoNotes(items: readonly Item[], filter: string): Promise<Converted> {
  const out: Converted = { changed: 0, failed: [] }
  // One at a time: a large view must not run into the rate limit.
  for (const [i, item] of items.entries()) {
    try {
      const outcome = await toNote(item, filter)
      if (outcome === 'queued') return { ...out, stopped: { left: items.length - i, queued: 1 } }
      if (outcome === 'changed') out.changed++
      if (outcome === 'repeating') (out.repeating ??= []).push(item.title || 'Untitled')
      if (outcome === 'skipped') out.skipped = (out.skipped ?? 0) + 1
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) return { ...out, stopped: { left: items.length - i, queued: 0 } }
      out.failed.push({ title: item.title || 'Untitled', reason: errorMessage(e) })
    }
  }
  return out
}

export const countItems = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`

/** convertSummary says how many changed and names every one that did not. */
export function convertSummary(r: Converted): string {
  let out = `Turned ${countItems(r.changed)} into ${r.changed === 1 ? 'a note' : 'notes'}.`
  if (r.failed.length) out += ` Could not change ${r.failed.map((f) => `“${f.title}” (${f.reason})`).join(', ')}.`
  if (r.repeating?.length) {
    const one = r.repeating.length === 1
    out += ` ${r.repeating.map((t) => `“${t}”`).join(', ')} ${one ? 'repeats, so it stays a task' : 'repeat, so they stay tasks'}. Stop repeating ${one ? 'it' : 'them'} first.`
  }
  if (r.skipped) out += ` ${r.skipped} no longer matched and ${r.skipped === 1 ? 'was' : 'were'} left alone.`
  if (r.stopped) {
    const { left, queued } = r.stopped
    out += ` Stopped because a change could not be sent: ${countItems(left)} ${left === 1 ? 'is' : 'are'} left.`
    if (queued) out += left === 1 ? ' It is waiting to sync.' : ` ${queued} of them is waiting to sync.`
  }
  return out
}
