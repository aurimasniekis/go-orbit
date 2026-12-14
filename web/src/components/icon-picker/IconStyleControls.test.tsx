import * as React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import type { IconStyle } from '@/lib/icon-style'
import { IconStyleControls } from './IconStyleControls'

/** A controlled harness: the style lives in state, onChange records every value. */
function setup(initial: IconStyle = {}) {
  const seen: IconStyle[] = []
  function Harness() {
    const [s, setS] = React.useState<IconStyle>(initial)
    return <IconStyleControls value={s} onChange={(n) => { seen.push(n); setS(n) }} />
  }
  render(<Harness />)
  return seen
}

afterEach(() => document.documentElement.style.removeProperty('--bg-surface'))

describe('IconStyleControls', () => {
  it('has labelled groups for colour, rotation and flips', () => {
    setup()
    expect(screen.getByRole('radiogroup', { name: 'Icon colour' })).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: 'Rotate icon' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Flip icon' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Default colour' })).toBeChecked()
  })

  it('picks a palette token, a rotation and flips, sending only non-default fields', async () => {
    const seen = setup()
    await userEvent.click(screen.getByRole('radio', { name: 'Rose' }))
    expect(seen.at(-1)).toEqual({ color: 'urgent' })
    expect(screen.getByRole('radio', { name: 'Rose' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: '90°' }))
    expect(seen.at(-1)).toEqual({ color: 'urgent', rotate: 90 })
    await userEvent.click(screen.getByRole('button', { name: 'Flip horizontally' }))
    await userEvent.click(screen.getByRole('button', { name: 'Flip vertically' }))
    expect(seen.at(-1)).toEqual({ color: 'urgent', rotate: 90, h_flip: true, v_flip: true })
    expect(screen.getByRole('button', { name: 'Flip horizontally' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Flip horizontally' }))
    expect(seen.at(-1)).toEqual({ color: 'urgent', rotate: 90, v_flip: true })
  })

  it('resets to the default style', async () => {
    const seen = setup({ color: 'time', rotate: 180, h_flip: true })
    const reset = screen.getByRole('button', { name: 'Reset style' })
    await userEvent.click(reset)
    expect(seen.at(-1)).toEqual({})
    expect(reset).toBeDisabled()
    expect(screen.getByRole('radio', { name: 'Default colour' })).toBeChecked()
  })

  it('takes a custom colour from the text field and ignores invalid ones', async () => {
    const seen = setup()
    await userEvent.click(screen.getByRole('radio', { name: 'Custom colour' }))
    expect(seen.at(-1)).toEqual({ color: '#6366f1' })
    const field = screen.getByLabelText('Custom colour (hex)')
    await userEvent.clear(field)
    await userEvent.type(field, '#12AB')
    expect(seen.at(-1)).toEqual({ color: '#6366f1' })
    expect(screen.getByText('Use #rrggbb')).toBeInTheDocument()
    await userEvent.type(field, 'EF')
    expect(seen.at(-1)).toEqual({ color: '#12abef' })
    expect(screen.queryByText('Use #rrggbb')).toBeNull()
  })

  it('warns, without blocking, when a custom colour is below 3:1 against the surface', async () => {
    document.documentElement.style.setProperty('--bg-surface', '#161920')
    const seen = setup({ color: '#1a1d25' })
    expect(screen.getByTestId('icon-contrast-warning')).toHaveTextContent(/Low contrast/)
    // The colour is still saved when changed to another low-contrast one.
    const field = screen.getByLabelText('Custom colour (hex)')
    await userEvent.clear(field)
    await userEvent.type(field, '#202530')
    expect(seen.at(-1)).toEqual({ color: '#202530' })
    expect(screen.getByTestId('icon-contrast-warning')).toBeInTheDocument()
    await userEvent.clear(field)
    await userEvent.type(field, '#f0f0f0')
    expect(screen.queryByTestId('icon-contrast-warning')).toBeNull()
  })

  it('follows outside value changes: Custom is never checked together with a token', () => {
    const onChange = () => {}
    const { rerender } = render(<IconStyleControls value={{ color: '#12abef' }} onChange={onChange} />)
    expect(screen.getByRole('radio', { name: 'Custom colour' })).toBeChecked()
    rerender(<IconStyleControls value={{ color: 'urgent' }} onChange={onChange} />)
    expect(screen.getByRole('radio', { name: 'Rose' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Custom colour' })).not.toBeChecked()
    expect(screen.queryByLabelText('Custom colour (hex)')).toBeNull()
    rerender(<IconStyleControls value={{ color: '#12abef' }} onChange={onChange} />)
    rerender(<IconStyleControls value={{}} onChange={onChange} />)
    expect(screen.getByRole('radio', { name: 'Default colour' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Custom colour' })).not.toBeChecked()
  })

  it('does not warn for palette tokens', () => {
    document.documentElement.style.setProperty('--bg-surface', '#161920')
    setup({ color: 'neutral' })
    expect(screen.queryByTestId('icon-contrast-warning')).toBeNull()
  })
})
