import { afterEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse, makeItem } from '@/features/items/test-fixtures'
import { setOfflineHandler } from '@/lib/api/client'
import { convertSummary, listTasks, tasksFilter, turnIntoNotes } from './convert'

afterEach(() => vi.unstubAllGlobals())

describe('turn these items into notes', () => {
  it('lists only the tasks the view matches, all pages', async () => {
    expect(tasksFilter('  ')).toBe('kind == "task"')
    const seen: URL[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: URL | string) => {
      const u = new URL(String(url))
      seen.push(u)
      return jsonResponse(200, u.searchParams.has('cursor') ? { items: [makeItem({ id: 'itm_b' })] } : { items: [makeItem({ id: 'itm_a' })], next_cursor: 'c1' })
    }))
    expect((await listTasks('"a" in tags || "b" in tags')).map((i) => i.id)).toEqual(['itm_a', 'itm_b'])
    expect(seen[0]!.searchParams.get('filter')).toBe('("a" in tags || "b" in tags) && kind == "task"')
  })

  it('patches each item, retries a stale one once and names the failures', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: URL | string, init: RequestInit = {}) => {
      const id = new URL(String(url)).pathname.split('/').pop()!
      const match = new Headers(init.headers).get('If-Match')
      calls.push(`${init.method ?? 'GET'} ${id} ${match ?? ''}`.trim())
      if (init.method === 'PATCH') {
        expect(JSON.parse(String(init.body))).toEqual({ kind: 'note' })
        if (id === 'itm_stale' && match === '"r1"') return jsonResponse(412, { error: { code: 'precondition_failed', message: 'Changed.' } })
        if (id === 'itm_no') return jsonResponse(403, { error: { code: 'forbidden', message: 'Not yours.' } })
      }
      if (id === 'items') return jsonResponse(200, { items: [makeItem({ id: 'itm_stale', revision: 7 })] })
      return jsonResponse(200, makeItem({ id, revision: 7 }))
    }))
    const r = await turnIntoNotes([makeItem({ id: 'itm_stale' }), makeItem({ id: 'itm_no', title: 'Locked' })], '')
    expect(r).toEqual({ changed: 1, failed: [{ title: 'Locked', reason: expect.any(String) }] })
    expect(calls).toEqual(['PATCH itm_stale "r1"', 'GET items', 'PATCH itm_stale "r7"', 'PATCH itm_no "r1"'])
    expect(convertSummary(r)).toMatch(/^Turned 1 item into a note\. Could not change “Locked” \(.+\)\.$/)
  })

  const three = () => ['itm_a', 'itm_b', 'itm_c'].map((id) => makeItem({ id }))

  it('stops at the first change that is only queued offline', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, makeItem()))
    vi.stubGlobal('fetch', fetchMock)
    setOfflineHandler((r) => (r.path.endsWith('itm_b') ? Promise.resolve(Object.defineProperty(makeItem(), Symbol.for('orbit.offline.queued'), { value: true })) : undefined))
    const r = await turnIntoNotes(three(), '')
    setOfflineHandler(undefined)
    expect(r).toEqual({ changed: 1, failed: [], stopped: { left: 2, queued: 1 } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(convertSummary(r)).toBe('Turned 1 item into a note. Stopped because a change could not be sent: 2 items are left. 1 of them is waiting to sync.')
  })

  it('stops when the server cannot be reached', async () => {
    const fetchMock = vi.fn(async () => Promise.reject(new TypeError('offline')))
    vi.stubGlobal('fetch', fetchMock)
    const r = await turnIntoNotes(three(), '')
    expect(r).toEqual({ changed: 0, failed: [], stopped: { left: 3, queued: 0 } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('leaves alone a changed item the view no longer matches', async () => {
    const methods: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: URL | string, init: RequestInit = {}) => {
      methods.push(init.method ?? 'GET')
      if (init.method === 'PATCH') return jsonResponse(412, { error: { code: 'precondition_failed', message: 'Changed.' } })
      return jsonResponse(200, { items: [] })
    }))
    const r = await turnIntoNotes([makeItem()], '"a" in tags')
    expect(r).toEqual({ changed: 0, failed: [], skipped: 1 })
    expect(methods).toEqual(['PATCH', 'GET'])
    expect(convertSummary(r)).toBe('Turned 0 items into notes. 1 no longer matched and was left alone.')
  })

  it('leaves repeating items as tasks and names them', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, makeItem()))
    vi.stubGlobal('fetch', fetchMock)
    const rule = { every: 1, unit: 'week' as const, basis: 'schedule' as const, weekdays: [], until: null }
    const r = await turnIntoNotes([makeItem({ id: 'itm_a', title: 'Bins', repeat: rule }), makeItem({ id: 'itm_b' })], '')
    expect(r).toEqual({ changed: 1, failed: [], repeating: ['Bins'] })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(convertSummary(r)).toBe('Turned 1 item into a note. “Bins” repeats, so it stays a task. Stop repeating it first.')
  })

  it('words a single item that waits to sync', () => {
    expect(convertSummary({ changed: 2, failed: [], stopped: { left: 1, queued: 1 } })).toBe(
      'Turned 2 items into notes. Stopped because a change could not be sent: 1 item is left. It is waiting to sync.',
    )
  })
})
