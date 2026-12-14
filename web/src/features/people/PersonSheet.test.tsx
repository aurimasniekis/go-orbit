import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse } from '@/features/items/test-fixtures'
import { qk } from '@/lib/api/queries'
import { peopleQuery } from './api'
import type { Person } from './api'
import { PersonSheet } from './PersonSheet'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }) }))

const me = {
  id: 'per_me',
  handle: 'me',
  display_name: 'Me',
  kind: 'human',
  user_id: 'usr_1',
  color: 'primary',
  icon: 'bot',
  icon_style: {},
  created_at: '2026-11-15T09:00:00Z',
  updated_at: '2026-11-15T09:00:00Z',
  revision: 2,
} as unknown as Person

let calls: { method: string; path: string; body: Record<string, unknown> | undefined }[]

beforeEach(() => {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL | string, init: RequestInit = {}) => {
      const c = { method: init.method ?? 'GET', path: new URL(String(url)).pathname.replace('/api/v1', ''), body: init.body ? JSON.parse(String(init.body)) : undefined }
      calls.push(c)
      return jsonResponse(200, c.method === 'GET' ? { items: [me] } : { ...me, ...c.body })
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

describe('own profile icon style', () => {
  it('saves the avatar icon style with the profile', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    qc.setQueryData(qk.session, { authenticated: true, user: { id: 'usr_1', username: 'me' }, permissions: ['items.read', 'items.write'], csrf_token: 't', auth_config: {} })
    qc.setQueryData(peopleQuery.queryKey, [me])
    render(
      <QueryClientProvider client={qc}>
        <PersonSheet target={{ kind: 'person', id: 'per_me' }} onClose={vi.fn()} onOpenPerson={vi.fn()} />
      </QueryClientProvider>,
    )
    const user = userEvent.setup()
    await user.click(within(await screen.findByRole('radiogroup', { name: 'Icon colour' })).getByRole('radio', { name: 'Rose' }))
    await user.click(screen.getByRole('radio', { name: '270°' }))
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toBeDefined())
    const patch = calls.find((c) => c.method === 'PATCH')!
    expect(patch.path).toBe('/people/me')
    expect(patch.body).toMatchObject({ icon: 'bot', icon_style: { color: 'urgent', rotate: 270 } })
  })
})
