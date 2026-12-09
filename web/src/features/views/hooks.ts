import * as React from 'react'
import type { Item } from '@/lib/api/types'

/** useNow returns the current time, refreshed every `everyMs` so relative dates stay true. */
export function useNow(everyMs = 60_000): Date {
  const [now, setNow] = React.useState(() => new Date())
  React.useEffect(() => {
    const t = setInterval(() => setNow(new Date()), everyMs)
    return () => clearInterval(t)
  }, [everyMs])
  return now
}

const COLLAPSE_KEY = 'orbit.groups.v1'

function readCollapsed(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(COLLAPSE_KEY)
    return raw ? (JSON.parse(raw) as Record<string, string[]>) : {}
  } catch {
    return {}
  }
}

/** useCollapsedGroups remembers collapsed group headers per view on this device. */
export function useCollapsedGroups(viewKey: string): [ReadonlySet<string>, (groupKey: string) => void] {
  const [set, setSet] = React.useState<ReadonlySet<string>>(() => new Set(readCollapsed()[viewKey] ?? []))
  const toggle = React.useCallback(
    (g: string) => {
      setSet((prev) => {
        const n = new Set(prev)
        if (n.has(g)) n.delete(g)
        else n.add(g)
        try {
          const all = readCollapsed()
          if (n.size) all[viewKey] = [...n]
          else delete all[viewKey]
          localStorage.setItem(COLLAPSE_KEY, JSON.stringify(all))
        } catch {
          // Storage unavailable: collapse state lasts for this visit only.
        }
        return n
      })
    },
    [viewKey],
  )
  return [set, toggle]
}

/** LINGER_MS is how long a just-completed row stays in a list that no longer matches it. */
export const LINGER_MS = 1600

/**
 * useLinger holds rows the user just completed at their position for a
 * moment, so the check is seen before the row leaves a view that hides done
 * items.
 */
export function useLinger(): { map: ReadonlyMap<string, { item: Item; index: number }>; hold: (item: Item, index: number) => void } {
  const [map, setMap] = React.useState<ReadonlyMap<string, { item: Item; index: number }>>(new Map())
  const timers = React.useRef(new Map<string, ReturnType<typeof setTimeout>>())
  React.useEffect(() => {
    const t = timers.current
    return () => t.forEach((x) => clearTimeout(x))
  }, [])
  const hold = React.useCallback((item: Item, index: number) => {
    setMap((m) => new Map(m).set(item.id, { item: { ...item, status: 'done' }, index }))
    clearTimeout(timers.current.get(item.id))
    timers.current.set(
      item.id,
      setTimeout(() => {
        timers.current.delete(item.id)
        setMap((m) => {
          const n = new Map(m)
          n.delete(item.id)
          return n
        })
      }, LINGER_MS),
    )
  }, [])
  return { map, hold }
}
