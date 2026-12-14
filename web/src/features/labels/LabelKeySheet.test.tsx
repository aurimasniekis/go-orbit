import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse } from '@/features/items/test-fixtures'
import { qk } from '@/lib/api/queries'
import type { LabelKey } from '@/lib/api/types'
import { labelKeysWithValuesQuery } from './api'
import { closeLabelKeyEditor, openLabelKeyEditor } from './editor-store'
import { LabelKeyEditorHost } from './LabelKeySheet'

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMock }))

const urgency = {
  id: 'lbk_1',
  key: 'urgency',
  name: 'Urgency',
  type: 'enum',
  icon: 'flame',
  values: [
    { value: 'high', name: 'High', color: 'urgent' },
    { value: 'low', name: 'Low', color: 'neutral' },
  ],
  known_values: [
    { value: 'high', count: 4 },
    { value: 'someday', count: 2 },
  ],
  position: 0,
  item_count: 6,
  revision: 3,
  created_at: '2026-11-15T08:00:00Z',
  updated_at: '2026-11-15T08:00:00Z',
} as LabelKey

let calls: { method: string; path: string; body: Record<string, unknown> | undefined; ifMatch: string | null }[]

beforeEach(() => {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL | string, init: RequestInit = {}) => {
      const c = { method: init.method ?? 'GET', path: new URL(String(url)).pathname.replace('/api/v1', ''), body: init.body ? JSON.parse(String(init.body)) : undefined, ifMatch: new Headers(init.headers).get('If-Match') }
      calls.push(c)
      if (c.method === 'POST') return jsonResponse(201, { ...urgency, id: 'lbk_2', ...c.body, values: [], revision: 1 })
      if (c.method === 'PUT') return jsonResponse(200, { ...urgency, ...c.body, revision: 4 })
      return jsonResponse(200, { items: [urgency] })
    }),
  )
})
afterEach(() => {
  act(() => closeLabelKeyEditor())
  vi.unstubAllGlobals()
})

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  qc.setQueryData(qk.session, { authenticated: true, user: { id: 'usr_1', username: 'me' }, permissions: ['items.read', 'items.write'], csrf_token: 't', auth_config: {} })
  qc.setQueryData(qk.labelKeys, [urgency])
  qc.setQueryData(labelKeysWithValuesQuery.queryKey, [urgency])
  render(
    <QueryClientProvider client={qc}>
      <LabelKeyEditorHost />
    </QueryClientProvider>,
  )
  return { qc, user: userEvent.setup() }
}

describe('LabelKeyEditorHost', () => {
  it('creates a field, suggesting the key from the name and checking it', async () => {
    const { user } = setup()
    act(() => openLabelKeyEditor(null))
    const dialog = await screen.findByRole('dialog', { name: 'New field' })
    await user.type(within(dialog).getByLabelText('Display name'), 'Urgency')
    expect(within(dialog).getByLabelText('Key')).toHaveValue('urgency')
    await user.click(screen.getByRole('button', { name: 'Create field' }))
    expect(within(dialog).getByText('A field “urgency” already exists')).toBeInTheDocument()
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0)
    await user.clear(within(dialog).getByLabelText('Display name'))
    await user.type(within(dialog).getByLabelText('Display name'), 'Budget (EUR)')
    expect(within(dialog).getByLabelText('Key')).toHaveValue('budget_eur')
    await user.click(screen.getByRole('button', { name: 'Create field' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/label-keys', body: { key: 'budget_eur', name: 'Budget (EUR)', type: 'text' } }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('edits choices: the key is fixed, values in use can be added, and save sends If-Match', async () => {
    const { user } = setup()
    act(() => openLabelKeyEditor('urgency'))
    const dialog = await screen.findByRole('dialog', { name: 'Urgency' })
    expect(within(dialog).getByLabelText('Key')).toHaveAttribute('readonly')
    expect(within(dialog).getByText('6 items you can see carry this field.')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Add someday to values' }))
    expect(within(dialog).getByRole('list', { name: 'Choices' }).querySelectorAll('[data-choice]')).toHaveLength(3)
    await user.type(within(dialog).getByLabelText('New choice'), 'Medium{Enter}')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toBeDefined())
    const put = calls.find((c) => c.method === 'PUT')!
    expect(put.ifMatch).toBe('"r3"')
    expect(put.path).toBe('/label-keys/urgency')
    expect((put.body!.values as { value: string }[]).map((v) => v.value)).toEqual(['high', 'low', 'someday', 'medium'])
  })

  it('saves the icon style chosen in the icon popover', async () => {
    const { user } = setup()
    act(() => openLabelKeyEditor('urgency'))
    const dialog = await screen.findByRole('dialog', { name: 'Urgency' })
    await user.click(within(dialog).getByRole('button', { name: /Change icon/ }))
    await user.click(await screen.findByRole('radio', { name: 'Rose' }))
    await user.click(screen.getByRole('radio', { name: '90°' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toBeDefined())
    expect(calls.find((c) => c.method === 'PUT')!.body).toMatchObject({ icon: 'flame', icon_style: { color: 'urgent', rotate: 90 } })
  })

  it('asks before removing a choice that items use', async () => {
    const { user } = setup()
    act(() => openLabelKeyEditor('urgency'))
    const dialog = await screen.findByRole('dialog', { name: 'Urgency' })
    await user.click(within(dialog).getByRole('button', { name: 'Remove Low' }))
    expect(within(dialog).getByRole('list', { name: 'Choices' }).querySelectorAll('[data-choice]')).toHaveLength(1)
    await user.click(within(dialog).getByRole('button', { name: 'Remove High' }))
    const confirm = await screen.findByRole('alertdialog', { name: 'Remove “High”?' })
    expect(confirm).toHaveTextContent('4 items you can see use this value')
  })
})
