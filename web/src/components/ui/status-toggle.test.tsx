import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { nextStatus, StatusToggle } from './status-toggle'

describe('StatusToggle', () => {
  it('exposes the three states as a tri-state checkbox', () => {
    const { rerender } = render(<StatusToggle status="open" label="Fix faucet" />)
    const box = screen.getByRole('checkbox', { name: 'Fix faucet' })
    expect(box).toHaveAttribute('aria-checked', 'false')
    expect(box).toHaveAttribute('data-status', 'open')
    rerender(<StatusToggle status="in_progress" label="Fix faucet" />)
    expect(box).toHaveAttribute('aria-checked', 'mixed')
    rerender(<StatusToggle status="done" label="Fix faucet" />)
    expect(box).toHaveAttribute('aria-checked', 'true')
    expect(box).toHaveAttribute('data-status', 'done')
  })

  it('completes open and in-progress items, and reopens done ones', async () => {
    const onToggle = vi.fn()
    const { rerender } = render(<StatusToggle status="open" label="A" onToggle={onToggle} />)
    await userEvent.click(screen.getByRole('checkbox'))
    rerender(<StatusToggle status="in_progress" label="A" onToggle={onToggle} />)
    await userEvent.click(screen.getByRole('checkbox'))
    rerender(<StatusToggle status="done" label="A" onToggle={onToggle} />)
    await userEvent.click(screen.getByRole('checkbox'))
    expect(onToggle.mock.calls.map((c) => c[0])).toEqual(['done', 'done', 'open'])
  })

  it('works from the keyboard', async () => {
    const onToggle = vi.fn()
    render(<StatusToggle status="open" label="A" onToggle={onToggle} />)
    await userEvent.tab()
    expect(screen.getByRole('checkbox')).toHaveFocus()
    await userEvent.keyboard(' ')
    expect(onToggle).toHaveBeenCalledWith('done')
  })

  it('does nothing when disabled', async () => {
    const onToggle = vi.fn()
    render(<StatusToggle status="open" label="A" onToggle={onToggle} disabled />)
    await userEvent.click(screen.getByRole('checkbox'))
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('nextStatus', () => {
    expect(nextStatus('open')).toBe('done')
    expect(nextStatus('in_progress')).toBe('done')
    expect(nextStatus('done')).toBe('open')
  })
})
