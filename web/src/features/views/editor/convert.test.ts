import { afterEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse, makeItem } from '@/features/items/test-fixtures'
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
      return jsonResponse(200, makeItem({ id, revision: 7 }))
    }))
    const r = await turnIntoNotes([makeItem({ id: 'itm_stale' }), makeItem({ id: 'itm_no', title: 'Locked' })])
    expect(r).toEqual({ changed: 1, failed: [{ title: 'Locked', reason: expect.any(String) }] })
    expect(calls).toEqual(['PATCH itm_stale "r1"', 'GET itm_stale', 'PATCH itm_stale "r7"', 'PATCH itm_no "r1"'])
    expect(convertSummary(r)).toMatch(/^Turned 1 item into a note\. Could not change “Locked” \(.+\)\.$/)
  })
})
