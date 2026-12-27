import type { Item } from '@/lib/api/types'

/**
 * A note is an item to keep, such as a link or a reference: it has no done
 * state, only open and archived (core-api.md "Item"). Everything that would
 * complete an item asks here first.
 */

export const NOTE_NO_DONE = 'Notes have no done state. Archive it, or turn it into a task.'

export function isNote(item: Pick<Item, 'kind'>): boolean {
  return item.kind === 'note'
}

/** isFinished: a done or archived item (struck through, never overdue). */
export function isFinished(item: Pick<Item, 'status'>): boolean {
  return item.status === 'done' || item.status === 'archived'
}

/** canBeOverdue: only an unfinished task falls behind; a note's date never does. */
export function canBeOverdue(item: Pick<Item, 'kind' | 'status'>): boolean {
  return !isNote(item) && !isFinished(item)
}

/** hasLink tells whether a note is mostly a link, which picks its icon. */
export function hasLink(item: Pick<Item, 'title' | 'body_md' | 'links'>): boolean {
  return !!item.links?.length || /https?:\/\//.test(`${item.title} ${item.body_md}`)
}
