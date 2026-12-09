import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { collectAsyncPaletteEntries, registerAsyncPaletteEntries, type PaletteEntry, type PaletteEnv } from '@/components/shell/palette'
import { jsonResponse, makeItem } from '../items/test-fixtures'
import { PALETTE_ITEMS, searchItemEntries } from './palette-items'

let urls: URL[]
beforeEach(() => {
  urls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL | string) => {
      const u = new URL(String(url))
      urls.push(u)
      return jsonResponse(200, { items: [makeItem({ id: 'itm_a', title: 'Fix leaky kitchen faucet' }), makeItem({ id: 'itm_b', title: 'Old', status: 'done' })] })
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

describe('searchItemEntries', () => {
  it('asks for at most five matching items and links each to the search page', async () => {
    const entries = await searchItemEntries('  fau ', new AbortController().signal)
    expect(urls).toHaveLength(1)
    expect(urls[0]!.searchParams.get('q')).toBe('fau')
    expect(urls[0]!.searchParams.get('limit')).toBe(String(PALETTE_ITEMS))
    expect(urls[0]!.searchParams.get('sort')).toBe('relevance:desc')
    expect(entries.map((e) => [e.id, e.group, e.label])).toEqual([
      ['item.itm_a', 'Items', 'Fix leaky kitchen faucet'],
      ['item.itm_b', 'Items', 'Old'],
    ])
    const go = vi.fn()
    entries[0]!.perform({ navigate: go, signOut: () => {}, query: 'fau' })
    expect(go).toHaveBeenCalledWith('/search?q=fau&item=itm_a')
  })

  it('does not ask for fewer than two characters', async () => {
    expect(await searchItemEntries('f', new AbortController().signal)).toEqual([])
    expect(urls).toHaveLength(0)
  })
})

describe('async palette providers', () => {
  const env = { session: undefined, views: { smart: [], custom: [], status: 'ready' }, layout: 'desktop' } as unknown as PaletteEnv
  const entry = (id: string): PaletteEntry => ({ id, group: 'Test', label: id, icon: (() => null) as never, perform: () => {} })

  it('runs providers whose minimum length is reached and ignores failures', async () => {
    const off = [
      registerAsyncPaletteEntries('t.ok', async () => [entry('a'), entry('a')], { minChars: 2 }),
      registerAsyncPaletteEntries('t.long', async () => [entry('long')], { minChars: 5 }),
      registerAsyncPaletteEntries('t.fail', async () => Promise.reject(new Error('boom')), { minChars: 2 }),
    ]
    const ids = async (q: string) => (await collectAsyncPaletteEntries(q, env, new AbortController().signal)).filter((e) => e.group === 'Test').map((e) => e.id)
    expect(await ids('ab')).toEqual(['a'])
    expect(await ids('abcde')).toEqual(['a', 'long'])
    off.forEach((f) => f())
  })
})
