import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppIcon } from './AppIcon'

vi.mock('@iconify/react', () => ({
  Icon: ({ icon, className }: { icon: string; className?: string }) => <svg data-testid="iconify" data-icon={icon} className={className} />,
  iconLoaded: (n: string) => n === 'tabler:plane',
  loadIcon: (n: string) => (n === 'tabler:missing' ? Promise.reject(new Error('404')) : new Promise(() => {})),
}))

afterEach(() => vi.clearAllMocks())

describe('AppIcon', () => {
  it('renders curated names through lucide, with no Iconify involvement', () => {
    const { container } = render(<AppIcon name="flame" className="size-5" />)
    expect(container.querySelector('svg.lucide-flame')).toBeInTheDocument()
    expect(container.querySelector('[data-icon]')).toBeNull()
  })

  it('maps lucide:name of a curated icon to lucide-react', () => {
    const { container } = render(<AppIcon name="lucide:flame" />)
    expect(container.querySelector('svg.lucide-flame')).toBeInTheDocument()
  })

  it('renders a loaded Iconify icon', () => {
    const { container } = render(<AppIcon name="tabler:plane" className="size-5" />)
    const svg = container.querySelector('[data-icon="tabler:plane"]')
    expect(svg).toBeInTheDocument()
    expect(svg).toHaveClass('size-5')
  })

  it('shows a same-size placeholder while an Iconify icon loads', () => {
    const { container } = render(<AppIcon name="simple-icons:github" className="size-6" />)
    const ph = container.querySelector('[data-icon-loading="simple-icons:github"]')
    expect(ph).toBeInTheDocument()
    expect(ph).toHaveClass('size-6')
  })

  it('falls back when the Iconify icon cannot load', async () => {
    const { container } = render(<AppIcon name="tabler:missing" />)
    await vi.waitFor(() => expect(container.querySelector('[data-icon-error="tabler:missing"]')).toBeInTheDocument())
  })

  it('uses the fallback for unknown bare names and malformed values', () => {
    const { container } = render(
      <>
        <AppIcon name="not-an-icon" />
        <AppIcon name="a::b" />
        <AppIcon name="" />
      </>,
    )
    expect(container.querySelectorAll('svg.lucide-circle-dashed')).toHaveLength(3)
  })
})
