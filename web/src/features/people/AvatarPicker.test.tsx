import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pushRecent, readRecent } from '@/lib/iconify'
import { AvatarPicker } from './AvatarPicker'

vi.mock('@/components/AppIcon', () => ({ AppIcon: ({ name }: { name: string }) => <svg data-testid="icon" data-name={name} /> }))

function setup(onIcon = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <AvatarPicker name="Ada" color="primary" icon="bot" onColor={vi.fn()} onIcon={onIcon} />
    </QueryClientProvider>,
  )
  return onIcon
}

beforeEach(() => localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('AvatarPicker', () => {
  it('lists recent icons before the built-in avatar icons', () => {
    pushRecent('tabler:plane')
    setup()
    const radios = screen.getAllByRole('radio', { name: /./ }).filter((r) => r.closest('[aria-label="Icon"]'))
    expect(radios[0]).toHaveAccessibleName('plane (tabler)')
    expect(screen.getByRole('radio', { name: 'Initials' })).toBeInTheDocument()
  })

  it('searches every Iconify set and records the pick', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ icons: ['mdi:airplane'] }), { status: 200 })))
    const onIcon = setup()
    await userEvent.type(screen.getByLabelText('Search icons'), 'airplane')
    await userEvent.click(await screen.findByRole('radio', { name: 'airplane (mdi)' }, { timeout: 3000 }))
    expect(onIcon).toHaveBeenCalledWith('mdi:airplane')
    expect(readRecent()[0]).toBe('mdi:airplane')
  })

  it('saves the icon style with the avatar when style handlers are given', async () => {
    const onIconStyle = vi.fn()
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <AvatarPicker name="Ada" color="primary" icon="bot" iconStyle={{ color: 'mcp' }} onColor={vi.fn()} onIcon={vi.fn()} onIconStyle={onIconStyle} />
      </QueryClientProvider>,
    )
    expect(within(screen.getByRole('radiogroup', { name: 'Icon colour' })).getByRole('radio', { name: 'Violet' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: '180°' }))
    expect(onIconStyle).toHaveBeenCalledWith({ color: 'mcp', rotate: 180 })
    await userEvent.click(screen.getByRole('button', { name: 'Reset style' }))
    expect(onIconStyle).toHaveBeenLastCalledWith({})
  })

  it('clears the style when Initials is chosen, as Remove icon does for label keys', async () => {
    const onIconStyle = vi.fn()
    const onIcon = vi.fn()
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <AvatarPicker name="Ada" color="primary" icon="bot" iconStyle={{ color: 'mcp', rotate: 90 }} onColor={vi.fn()} onIcon={onIcon} onIconStyle={onIconStyle} />
      </QueryClientProvider>,
    )
    await userEvent.click(screen.getByRole('radio', { name: 'Initials' }))
    expect(onIcon).toHaveBeenCalledWith('')
    expect(onIconStyle).toHaveBeenLastCalledWith({})
  })

  it('says so when nothing matches, or when Iconify cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
    setup()
    await userEvent.type(screen.getByLabelText('Search icons'), 'zzqq')
    expect(await screen.findByText(/Can't reach the Iconify icon service/, undefined, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.getByText('No icon matches.')).toBeInTheDocument()
  })
})
