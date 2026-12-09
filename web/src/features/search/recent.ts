/** Recent searches: the last few queries, newest first, kept in this browser only (localStorage). */

export const RECENT_KEY = 'orbit.search.recent'
export const RECENT_MAX = 8

function read(storage: Storage): string[] {
  try {
    const v: unknown = JSON.parse(storage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, RECENT_MAX) : []
  } catch {
    return []
  }
}

function write(storage: Storage, list: string[]) {
  try {
    if (list.length === 0) storage.removeItem(RECENT_KEY)
    else storage.setItem(RECENT_KEY, JSON.stringify(list))
  } catch {
    // Private mode or a full quota: recents are a convenience, so losing them is fine.
  }
}

const store = (): Storage | null => (typeof localStorage === 'undefined' ? null : localStorage)

export function loadRecent(storage: Storage | null = store()): string[] {
  return storage ? read(storage) : []
}

/** pushRecent puts a query first (case-insensitive duplicates collapse) and keeps the newest RECENT_MAX. */
export function pushRecent(q: string, storage: Storage | null = store()): string[] {
  const text = q.trim().replace(/\s+/g, ' ')
  if (!storage || !text) return loadRecent(storage)
  const next = [text, ...read(storage).filter((x) => x.toLowerCase() !== text.toLowerCase())].slice(0, RECENT_MAX)
  write(storage, next)
  return next
}

export function removeRecent(q: string, storage: Storage | null = store()): string[] {
  if (!storage) return []
  const next = read(storage).filter((x) => x !== q)
  write(storage, next)
  return next
}

export function clearRecent(storage: Storage | null = store()): string[] {
  if (storage) write(storage, [])
  return []
}
