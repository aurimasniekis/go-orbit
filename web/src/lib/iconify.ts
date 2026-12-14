// Client for the public Iconify API. The browser talks to it directly: Orbit's
// server neither proxies nor caches it (the hosts are allowed in connect-src).

import * as React from 'react'

const HOSTS = ['https://api.iconify.design', 'https://api2.iconify.design']

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  let last: unknown = new Error('Iconify API unreachable')
  for (const host of HOSTS) {
    try {
      const r = await fetch(host + path, { signal })
      if (!r.ok) throw new Error(`Iconify API ${r.status}`)
      return (await r.json()) as T
    } catch (e) {
      if (signal?.aborted) throw e
      last = e
    }
  }
  throw last
}

export interface IconSet {
  prefix: string
  name: string
  total: number
  author: string
  license: string
  category: string
  samples: string[]
}

interface RawCollection {
  name?: string
  total?: number
  author?: { name?: string }
  license?: { title?: string; spdx?: string }
  category?: string
  samples?: string[]
}

/** fetchSets lists every Iconify collection, sorted by name. */
export async function fetchSets(signal?: AbortSignal): Promise<IconSet[]> {
  const raw = await get<Record<string, RawCollection>>('/collections', signal)
  return Object.entries(raw)
    .map(([prefix, c]) => ({
      prefix,
      name: c.name || prefix,
      total: c.total ?? 0,
      author: c.author?.name ?? '',
      license: c.license?.spdx || c.license?.title || '',
      category: c.category ?? '',
      samples: (c.samples ?? []).slice(0, 4),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export interface SetIcons {
  /** Category name to full "prefix:name" values; icons without a category are under "". */
  categories: Record<string, string[]>
  all: string[]
}

/** fetchSetIcons lists the icons of one set, grouped by the set's categories. */
export async function fetchSetIcons(prefix: string, signal?: AbortSignal): Promise<SetIcons> {
  const raw = await get<{ uncategorized?: string[]; categories?: Record<string, string[]> }>(`/collection?prefix=${encodeURIComponent(prefix)}`, signal)
  const full = (names: string[]) => names.map((n) => `${prefix}:${n}`)
  const categories: Record<string, string[]> = {}
  if (raw.uncategorized?.length) categories[''] = full(raw.uncategorized)
  for (const [c, names] of Object.entries(raw.categories ?? {})) categories[c] = full(names)
  const all = [...new Set(Object.values(categories).flat())].sort()
  return { categories, all }
}

/** searchIcons searches every set, or one set when prefix is given. */
export async function searchIcons(query: string, prefix: string | undefined, signal?: AbortSignal): Promise<string[]> {
  const p = new URLSearchParams({ query, limit: '120' })
  if (prefix) p.set('prefix', prefix)
  const raw = await get<{ icons?: string[] }>(`/search?${p}`, signal)
  return raw.icons ?? []
}

/** matchCurated returns the built-in Orbit icons whose name contains the query. */
export function matchCurated(names: readonly string[], query: string): string[] {
  const q = query.trim().toLowerCase()
  return names.filter((n) => n.includes(q))
}

/** mergeResults lists curated matches first, then Iconify results, without repeats. */
export function mergeResults(curated: string[], remote: string[] | undefined): string[] {
  return [...new Set([...curated, ...(remote ?? [])])]
}

/** useDebounced delays a fast-changing value (a search box) by ms. */
export function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = React.useState(v)
  React.useEffect(() => {
    const t = setTimeout(() => setD(v), ms)
    return () => clearTimeout(t)
  }, [v, ms])
  return d
}

// ---- Recent icons (this device) ---------------------------------------------------

const RECENT_KEY = 'orbit.icons.recent'
const RECENT_MAX = 24

export function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : []
  } catch {
    return []
  }
}

export function pushRecent(name: string): void {
  if (!name) return
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([name, ...readRecent().filter((n) => n !== name)].slice(0, RECENT_MAX)))
  } catch {
    // Storage may be unavailable (private mode); recents are a convenience.
  }
}
