import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { resolveIcon } from '@/lib/icons'
import { resolveStyledIcon } from '@/lib/styled-icon'
import { AppIcon } from './AppIcon'

vi.mock('@iconify/react', () => ({
  // Records the props Orbit passes so the test can check Iconify's own transforms.
  Icon: ({ icon, className, style, rotate, hFlip, vFlip, fallback: _f, ...rest }: Record<string, unknown>) => (
    <svg
      className={className as string}
      style={style as React.CSSProperties}
      data-name={icon as string}
      data-rotate={rotate === undefined ? '' : String(rotate)}
      data-hflip={hFlip ? '1' : ''}
      data-vflip={vFlip ? '1' : ''}
      {...rest}
    />
  ),
  iconLoaded: () => true,
  loadIcon: () => Promise.resolve(),
}))

describe('AppIcon styles', () => {
  it('colours and transforms a lucide icon with CSS', () => {
    const { container } = render(<AppIcon name="flame" iconStyle={{ color: 'urgent', rotate: 90, h_flip: true }} />)
    const svg = container.querySelector('svg.lucide-flame') as SVGElement
    expect(svg).toBeInTheDocument()
    expect(svg.style.color).toBe('var(--accent-urgent-fg)')
    expect(svg.style.transform).toBe('rotate(90deg) scale(-1, 1)')
  })

  it('passes rotate and flips to Iconify as its own props, in quarter turns', async () => {
    const { container } = render(<AppIcon name="tabler:plane" iconStyle={{ color: '#112233', rotate: 270, v_flip: true }} />)
    const svg = await vi.waitFor(() => {
      const e = container.querySelector('[data-icon="tabler:plane"]') as SVGElement | null
      expect(e).toBeInTheDocument()
      return e!
    })
    expect(svg.dataset.rotate).toBe('3')
    expect(svg.dataset.vflip).toBe('1')
    expect(svg.dataset.hflip).toBe('')
    expect(svg.style.color).toBe('rgb(17, 34, 51)')
    expect(svg.style.transform).toBe('')
  })

  it('lets single props override the entity style', () => {
    const { container } = render(<AppIcon name="flame" iconStyle={{ color: 'urgent', rotate: 90 }} color="" rotate={0} vFlip />)
    const svg = container.querySelector('svg.lucide-flame') as SVGElement
    expect(svg.style.color).toBe('')
    expect(svg.style.transform).toBe('scale(1, -1)')
  })

  it('returns the plain icon for the default style, and one stable component per style', () => {
    expect(resolveStyledIcon('flame', {})).toBe(resolveIcon('flame'))
    expect(resolveStyledIcon('flame', null)).toBe(resolveIcon('flame'))
    expect(resolveStyledIcon('flame', { color: 'mcp' })).toBe(resolveStyledIcon('flame', { color: 'mcp', rotate: 0 }))
    expect(resolveStyledIcon('flame', { color: 'mcp' })).not.toBe(resolveStyledIcon('flame', { color: 'time' }))
  })
})
