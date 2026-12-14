import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse } from '@/features/items/test-fixtures'
import { qk } from '@/lib/api/queries'
import type { Folder } from '@/lib/api/types'
import { FolderDialogsHost } from './FolderDialogsHost'
import { closeFolderDialog, openEditFolder, openNewFolder } from './folder-dialogs'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }) }))

const trips = {
  id: 'vfd_1',
  name: 'Trips',
  icon: 'plane',
  icon_style: {},
  description: '',
  shared_with: [],
  position: 1,
  revision: 2,
  created_at: '2026-11-15T08:00:00Z',
  updated_at: '2026-11-15T08:00:00Z',
} as unknown as Folder

let calls: { method: string; path: string; body: Record<string, unknown> | undefined }[]

beforeEach(() => {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL | string, init: RequestInit = {}) => {
      const c = { method: init.method ?? 'GET', path: new URL(String(url)).pathname.replace('/api/v1', ''), body: init.body ? JSON.parse(String(init.body)) : undefined }
      calls.push(c)
      return jsonResponse(c.method === 'POST' ? 201 : 200, { ...trips, ...c.body })
    }),
  )
})
afterEach(() => {
  act(() => closeFolderDialog())
  vi.unstubAllGlobals()
})

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  qc.setQueryData(qk.session, { authenticated: true, user: { id: 'usr_1', username: 'me' }, permissions: ['items.read', 'items.write'], csrf_token: 't', auth_config: {} })
  render(
    <QueryClientProvider client={qc}>
      <FolderDialogsHost />
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

describe('folder dialog icon style', () => {
  it('saves the style of an edited folder', async () => {
    const user = setup()
    act(() => openEditFolder(trips))
    const dialog = await screen.findByRole('dialog', { name: 'Edit folder' })
    await user.click(within(dialog).getByRole('button', { name: /Change icon/ }))
    await user.click(await screen.findByRole('radio', { name: 'Amber' }))
    await user.click(screen.getByRole('button', { name: 'Flip horizontally' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toBeDefined())
    expect(calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ icon: 'plane', icon_style: { color: 'time', h_flip: true } })
  })

  it('creates a folder with its style', async () => {
    const user = setup()
    act(() => openNewFolder(''))
    const dialog = await screen.findByRole('dialog', { name: 'New folder' })
    await user.type(within(dialog).getByRole('textbox', { name: /^Name/ }), 'Work')
    await user.click(within(dialog).getByRole('button', { name: /Change icon/ }))
    await user.click(await screen.findByRole('radio', { name: 'Green' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Create folder' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toBeDefined())
    expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ name: 'Work', icon_style: { color: 'location' } })
  })
})
