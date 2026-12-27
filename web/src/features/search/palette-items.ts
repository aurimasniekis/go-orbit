import { Circle, CircleCheck, Link2, StickyNote } from 'lucide-react'
import type { PaletteEntry } from '@/components/shell/palette'
import { listItems } from '@/features/items/api'
import { hasLink, isFinished, isNote } from '@/features/items/notes'

/** The palette asks for items from this many characters on, and shows at most PALETTE_ITEMS. */
export const PALETTE_MIN_CHARS = 2
export const PALETTE_ITEMS = 5

/**
 * searchItemEntries is the command palette's async "Items" provider: the
 * items whose title or notes match the typed words (the same full-text `q` as
 * the Search page). Choosing one opens its inspector on the Search page, with
 * the query kept so Back and the results stay in reach.
 */
export async function searchItemEntries(query: string, signal: AbortSignal): Promise<PaletteEntry[]> {
  const q = query.trim()
  if (q.length < PALETTE_MIN_CHARS) return []
  // Best match first (list-items ranks by relevance whenever q is given).
  const page = await listItems({ q, limit: PALETTE_ITEMS, sort: 'relevance:desc' }, signal)
  return page.items.slice(0, PALETTE_ITEMS).map(
    (item): PaletteEntry => ({
      id: `item.${item.id}`,
      group: 'Items',
      label: item.title || 'Untitled',
      icon: isNote(item) ? (hasLink(item) ? Link2 : StickyNote) : isFinished(item) ? CircleCheck : Circle,
      // The palette's own filter hides entries whose words are not in the label or keywords; the server already matched.
      keywords: [q],
      perform: (ctx) => ctx.navigate(`/search?${new URLSearchParams({ q, item: item.id }).toString()}`),
    }),
  )
}
