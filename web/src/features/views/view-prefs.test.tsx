import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { qk } from '@/lib/api/queries'
import type { View } from '@/lib/api/types'
import { legacyPref, prefKey, setViewPref, useViewSettings, viewPrefs } from './view-prefs'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }) }))

const ME = 'usr_me'
const view = (over: Partial<View> = {}): View =>
  ({
    id: 'viw_today',
    slug: 'today',
    name: 'Today',
    owner_id: null,
    system: true,
    icon: 'sun',
    description: '',
    filter: 'x',
    layout: 'list',
    group_by: '',
    sort: '',
    visible_fields: [],
    options: {},
    shared_with: [],
    item_count: 3,
    personalized: false,
    position: 1,
    revision: 4,
    created_at: '2026-11-15T08:00:00Z',
    updated_at: '2026-11-15T08:00:00Z',
    ...over,
  }) as unknown as View

interface Call {
  method: string
  path: string
  body: Record<string, unknown> | undefined
}
let calls: Call[]

function setup(v: View) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  qc.setQueryData(qk.session, { authenticated: true, user: { id: ME, username: 'me' }, permissions: ['items.read', 'items.write'], csrf_token: 't', auth_config: {} })
  qc.setQueryData(qk.views, [v])
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  return { qc, ...renderHook(({ vv }) => useViewSettings(vv, vv.slug), { wrapper, initialProps: { vv: v } }) }
}

beforeEach(() => {
  calls = []
  viewPrefs.setState(() => ({}))
  localStorage.clear()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL | string, init: RequestInit = {}) => {
      const u = new URL(String(url))
      const c: Call = { method: init.method ?? 'GET', path: u.pathname.replace('/api/v1', ''), body: init.body ? JSON.parse(String(init.body)) : undefined }
      calls.push(c)
      if (c.method === 'PUT') return Response.json({ ...view(), ...c.body, personalized: true, revision: 5 })
      if (c.method === 'DELETE') return Response.json(view({ revision: 6 }))
      return Response.json({ items: [] })
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

describe('useViewSettings on a built-in view', () => {
  it('saves a layout switch to the server for this user, not to the device', async () => {
    const { result } = setup(view())
    expect(result.current.savesToServer).toBe(true)
    act(() => result.current.setLayout('board'))
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1))
    expect(calls[0]).toMatchObject({ method: 'PUT', path: '/views/viw_today', body: { layout: 'board', name: 'Today', filter: 'x' } })
    expect(localStorage.getItem('orbit.view-prefs.v1') ?? '{}').toBe('{}')
  })

  it('moves an old device preference to the server once, then removes it', async () => {
    setViewPref(prefKey(ME, 'viw_today'), () => ({ layout: 'timeline', options: { timeline: { show_now: false } } }))
    setViewPref(prefKey(ME, 'today'), () => ({ layout: 'grid' }))
    const { rerender } = setup(view())
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1))
    expect(calls[0]!.body).toMatchObject({ layout: 'timeline', options: { timeline: { show_now: false } } })
    expect(viewPrefs.state).toEqual({})
    rerender({ vv: view({ revision: 5 }) })
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1)
  })

  it('drops the device preference without sending when the view is already personalised', async () => {
    setViewPref(prefKey(ME, 'viw_upcoming'), () => ({ layout: 'grid' }))
    const v = view({ id: 'viw_upcoming', slug: 'upcoming', personalized: true })
    const { result } = setup(v)
    await waitFor(() => expect(viewPrefs.state).toEqual({}))
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0)
    expect(result.current.personalized).toBe(true)
    await act(() => result.current.resetToDefault())
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: '/views/viw_upcoming/preferences' })
  })
})

describe('useViewSettings on a view shared with you', () => {
  it('keeps quick changes on this device', async () => {
    const v = view({ id: 'viw_shared', slug: 'shared', system: false, owner_id: 'usr_other' })
    const { result } = setup(v)
    expect(result.current.savesToServer).toBe(false)
    act(() => result.current.setLayout('gallery'))
    await waitFor(() => expect(result.current.layout).toBe('gallery'))
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0)
    expect(viewPrefs.state[prefKey(ME, 'viw_shared')]).toEqual({ layout: 'gallery' })
  })
})

describe('legacyPref', () => {
  it('merges id and slug entries, the id entry winning', () => {
    const all = { [prefKey(ME, 'viw_a')]: { layout: 'board' as const, options: { board: { x: 1 } } }, [prefKey(ME, 'a')]: { layout: 'grid' as const, options: { board: { x: 2, y: 2 }, table: { z: 3 } } } }
    expect(legacyPref(all, ME, { id: 'viw_a', slug: 'a' })).toEqual({ keys: [prefKey(ME, 'viw_a'), prefKey(ME, 'a')], pref: { layout: 'board', options: { board: { x: 1, y: 2 }, table: { z: 3 } } } })
    expect(legacyPref({}, ME, { id: 'viw_a', slug: 'a' })).toEqual({ keys: [], pref: undefined })
  })
})
