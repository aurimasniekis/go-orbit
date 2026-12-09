import type { Attachment, Item } from '@/lib/api/types'
import type { CardSize } from '../../options'

/**
 * Masonry placement for the gallery. Card heights are estimated up front from
 * the image's stored aspect ratio (Attachment.meta width/height), so nothing
 * jumps when images load. Each card goes to the shortest column (leftmost on
 * ties), which keeps reading order close to left-to-right, top-to-bottom.
 */

/** assignColumns returns, for each column, the indexes of the cards it holds (in order). */
export function assignColumns(heights: number[], columns: number, gap = 0): number[][] {
  const n = Math.max(1, Math.floor(columns))
  const cols: number[][] = Array.from({ length: n }, () => [])
  const filled = new Array<number>(n).fill(0)
  heights.forEach((h, i) => {
    let best = 0
    for (let c = 1; c < n; c++) if (filled[c]! < filled[best]! - 0.5) best = c
    cols[best]!.push(i)
    filled[best]! += h + (cols[best]!.length > 1 ? gap : 0)
  })
  return cols
}

/** columnCount picks 2–5 columns for the container width; the card size shifts it. */
export function columnCount(width: number, size: CardSize = 'md'): number {
  const target = size === 'sm' ? 200 : size === 'lg' ? 340 : 260
  const n = Math.floor((width + 16) / (target + 16))
  return Math.max(2, Math.min(5 + (size === 'sm' ? 1 : 0), n))
}

/** aspect is height ÷ width of an image, clamped so very tall or wide images stay reasonable. */
export function aspect(a: Attachment | undefined): number {
  const w = Number(a?.meta?.width)
  const h = Number(a?.meta?.height)
  if (!w || !h || !Number.isFinite(w) || !Number.isFinite(h)) return 0.75
  return Math.max(0.4, Math.min(1.8, h / w))
}

/** estimateHeight guesses a card's height in px at a column width (image + text + chips). */
export function estimateHeight(item: Item, width: number): number {
  const img = item.attachments.find((a) => a.kind === 'image')
  const audio = item.attachments.some((a) => a.kind === 'audio')
  const files = item.attachments.filter((a) => a.kind !== 'image' && a.kind !== 'audio').length
  let h = 0
  if (img) h += width * aspect(img)
  else if (!audio && !files) h += 96 // quote card text
  if (audio) h += 64
  h += files * 44
  h += 52 // title and padding
  if (Object.keys(item.labels).length || item.tags.length) h += 28
  return h
}
