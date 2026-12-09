import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse } from '../test-fixtures'
import { ReminderForm } from './ReminderForm'

// Local noon on 15 Nov 2026; the item is due at 18:00 the same day.
const now = new Date(2026, 10, 15, 12, 0)
const due = new Date(2026, 10, 15, 18, 0).toISOString()

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, { telegram: false, web_push: true, revision: 1 })))
})
afterEach(() => vi.unstubAllGlobals())

function setup(item: { due_at: string | null; start_at: string | null }) {
  const onAdd = vi.fn()
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <ReminderForm item={{ id: 'itm_1', all_day: false, ...item }} now={now} onAdd={onAdd} />
    </QueryClientProvider>,
  )
  return { onAdd, user: userEvent.setup() }
}

describe('ReminderForm', () => {
  it('adds a relative reminder on the due time with the channels from the preferences', async () => {
    const { onAdd, user } = setup({ due_at: due, start_at: null })
    // Telegram is off in the preferences, so it starts unselected.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Telegram', pressed: false })).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Push', pressed: true })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^15 min before/ }))
    expect(onAdd).toHaveBeenCalledWith({ offset: '-15m', anchor: 'due_at', channels: ['web_push', 'pulse'] })
  })

  it('shows when each preset would fire', () => {
    setup({ due_at: due, start_at: null })
    expect(screen.getByRole('button', { name: /^15 min before.*Today 17:45$/ })).toBeInTheDocument()
    // Yesterday 9:00 is behind us, so that preset cannot be picked.
    expect(screen.getByRole('button', { name: /^1 day before, 9:00.*Passed$/ })).toBeDisabled()
  })

  it('says so when every preset is already in the past', () => {
    setup({ due_at: new Date(2026, 10, 15, 11, 0).toISOString(), start_at: null })
    expect(screen.getByText('These times have passed. Pick a later time below.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^15 min before/ })).toBeDisabled()
  })

  it('disables the presets and says why when the item has no due or start time', () => {
    setup({ due_at: null, start_at: null })
    for (const b of screen.getAllByRole('button', { name: /before|At time/ })) expect(b).toBeDisabled()
    expect(screen.getByText('Set a due or start time to use these.')).toBeInTheDocument()
  })

  it('adds an absolute reminder from words', async () => {
    const { onAdd, user } = setup({ due_at: null, start_at: null })
    await user.type(screen.getByLabelText('In words'), 'tomorrow 8am{Enter}')
    expect(onAdd).toHaveBeenCalledTimes(1)
    const input = onAdd.mock.calls[0]![0] as { at: string }
    expect(new Date(input.at).getTime()).toBe(new Date(2026, 10, 16, 8, 0).getTime())
  })

  it('will not add without a channel', async () => {
    const { onAdd, user } = setup({ due_at: due, start_at: null })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Telegram', pressed: false })).toBeInTheDocument())
    for (const name of ['Telegram', 'Push', 'Pulse']) {
      const b = screen.getByRole('button', { name })
      if (b.getAttribute('aria-pressed') === 'true') await user.click(b)
    }
    expect(screen.getByText('Pick at least one channel.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^15 min before/ })).toBeDisabled()
    expect(onAdd).not.toHaveBeenCalled()
  })

  it('lets a dated item pick the start time as the anchor', async () => {
    const start = new Date(2026, 10, 16, 10, 0).toISOString()
    const { onAdd, user } = setup({ due_at: due, start_at: start })
    await user.click(screen.getByRole('radio', { name: 'Start' }))
    await user.click(screen.getByRole('button', { name: /^1 hour before/ }))
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ offset: '-1h', anchor: 'start_at' }))
  })
})
