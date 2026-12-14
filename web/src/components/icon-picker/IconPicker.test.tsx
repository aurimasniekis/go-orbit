import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { matchCurated, mergeResults, pushRecent, readRecent } from '@/lib/iconify'
import type { IconStyle } from '@/lib/icon-style'
import { IconPicker } from './IconPicker'

vi.mock('@/components/AppIcon', () => ({ AppIcon: ({ name }: { name: string }) => <svg data-testid="icon" data-name={name} /> }))

function setup(onChange = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <IconPicker value="flame" onChange={onChange} />
    </QueryClientProvider>,
  )
  return onChange
}

beforeEach(() => localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('icon helpers', () => {
  it('records recents once, newest first, capped at 24', () => {
    for (let i = 0; i < 30; i++) pushRecent(`tabler:i${i}`)
    pushRecent('tabler:i10')
    const r = readRecent()
    expect(r).toHaveLength(24)
    expect(r[0]).toBe('tabler:i10')
    expect(r.filter((n) => n === 'tabler:i10')).toHaveLength(1)
  })

  it('lists curated matches before Iconify results without repeats', () => {
    expect(mergeResults(['plane'], ['tabler:plane', 'plane'])).toEqual(['plane', 'tabler:plane'])
    expect(matchCurated(['plane', 'flame'], ' PLA ')).toEqual(['plane'])
  })
})

describe('IconPicker popover', () => {
  it('opens on recent icons from any set, then suggestions', async () => {
    pushRecent('tabler:plane')
    setup()
    await userEvent.click(screen.getByRole('button', { name: /Change icon/ }))
    const listbox = await screen.findByRole('listbox', { name: 'Icons' })
    expect(screen.getByRole('group', { name: 'Recent' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Suggestions' })).toBeInTheDocument()
    expect(listbox.querySelector('[data-name="tabler:plane"]')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Search all icons')).toBeInTheDocument()
  })

  it('searches every Iconify set and records the pick', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ icons: ['mdi:airplane', 'tabler:plane'] }), { status: 200 })))
    const onChange = setup()
    await userEvent.click(screen.getByRole('button', { name: /Change icon/ }))
    await userEvent.type(await screen.findByLabelText('Search icons'), 'plane')
    const opt = await screen.findByRole('option', { name: 'airplane (mdi)' }, { timeout: 3000 })
    await userEvent.click(opt)
    expect(onChange).toHaveBeenCalledWith('mdi:airplane')
    expect(readRecent()[0]).toBe('mdi:airplane')
  })

  it('falls back to built-in matches with a message when Iconify is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    setup()
    await userEvent.click(screen.getByRole('button', { name: /Change icon/ }))
    await userEvent.type(await screen.findByLabelText('Search icons'), 'plane')
    await waitFor(() => expect(screen.getByText(/Can't reach the Iconify/)).toBeInTheDocument(), { timeout: 4000 })
    expect(screen.getByRole('option', { name: 'plane' })).toBeInTheDocument()
  })
})

describe('IconPicker style', () => {
  function styled(onChange = vi.fn(), onStyleChange = vi.fn()) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const initial: IconStyle = { color: 'urgent' }
    render(
      <QueryClientProvider client={qc}>
        <IconPicker value="flame" onChange={onChange} iconStyle={initial} onStyleChange={onStyleChange} />
      </QueryClientProvider>,
    )
    return { onChange, onStyleChange }
  }

  it('shows no style controls without onStyleChange', async () => {
    setup()
    await userEvent.click(screen.getByRole('button', { name: /Change icon/ }))
    await screen.findByRole('listbox', { name: 'Icons' })
    expect(screen.queryByRole('group', { name: 'Icon style' })).toBeNull()
  })

  it('saves a style change and keeps the popover open', async () => {
    const { onStyleChange, onChange } = styled()
    await userEvent.click(screen.getByRole('button', { name: /Change icon/ }))
    expect(screen.getByRole('radio', { name: 'Rose' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: '270°' }))
    expect(onStyleChange).toHaveBeenCalledWith({ color: 'urgent', rotate: 270 })
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('listbox', { name: 'Icons' })).toBeInTheDocument()
  })

  it('previews and saves the style from the full dialog together with the icon', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })))
    Element.prototype.scrollTo = vi.fn()
    const { onStyleChange, onChange } = styled()
    await userEvent.click(screen.getByRole('button', { name: /Change icon/ }))
    await userEvent.click(screen.getByRole('button', { name: 'More icons…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose an icon' })
    const select = screen.getByRole('button', { name: 'Select' })
    expect(select).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Flip vertically', hidden: false }))
    expect(dialog).toBeInTheDocument()
    expect(select).toBeEnabled()
    await userEvent.click(select)
    expect(onChange).toHaveBeenCalledWith('flame')
    expect(onStyleChange).toHaveBeenCalledWith({ color: 'urgent', v_flip: true })
  })
})
