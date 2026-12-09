import type { Item } from '@/lib/api/types'

const DAY = 86_400_000

function plural(n: number, unit: string) {
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}

/** deletedAgo: "today" within a day, then "N days ago". */
export function deletedAgo(trashedAt: string | null | undefined, now: Date = new Date()): string {
  if (!trashedAt) return ''
  const days = Math.floor((now.getTime() - new Date(trashedAt).getTime()) / DAY)
  return days < 1 ? 'today' : `${plural(days, 'day')} ago`
}

/** goneIn: how long until the purge, "in N days" (rounded up), "within a day" or "any moment". */
export function goneIn(purgeAt: string | null | undefined, now: Date = new Date()): string {
  if (!purgeAt) return ''
  const left = new Date(purgeAt).getTime() - now.getTime()
  if (left <= 0) return 'any moment'
  if (left < DAY) return 'within a day'
  return `in ${plural(Math.ceil(left / DAY), 'day')}`
}

/** trashTiming: "Deleted 3 days ago, gone in 27 days". */
export function trashTiming(item: Pick<Item, 'trashed_at' | 'purge_at'>, now: Date = new Date()): string {
  const gone = goneIn(item.purge_at, now)
  return `Deleted ${deletedAgo(item.trashed_at, now)}${gone ? `, gone ${gone}` : ''}`
}
