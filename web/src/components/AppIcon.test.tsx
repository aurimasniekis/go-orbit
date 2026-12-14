import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppIcon } from './AppIcon'

const bodies: Record<string, string> = {
  'tabler:plane': '<path d="M0 0h4"/>',
  'tabler:evil': '<script>alert(1)</script><style>*{}</style><a href="https://evil.example"><path d="M9 9"/></a><path d="M1 1" onload="x()"/>',
}
let fail = true
vi.mock('@iconify/react', () => ({
  // The icon is passed as data: a name would have @iconify/react draw the unsanitized stored body.
  Icon: ({ icon, className, ...rest }: { icon: string | { body: string }; className?: string }) =>
    typeof icon === 'string' ? <svg data-testid="by-name" /> : <svg className={className} data-body={icon.body} {...rest} />,
  iconLoaded: (n: string) => n in bodies,
  getIcon: (n: string) => (n in bodies ? { body: bodies[n], width: 24, height: 24 } : null),
  loadIcon: (n: string) => (n === 'tabler:missing' ? (fail ? Promise.reject(new Error('404')) : Promise.resolve()) : new Promise(() => {})),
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

  it('renders a loaded Iconify icon', async () => {
    const { container } = render(<AppIcon name="tabler:plane" className="size-5" />)
    const svg = await vi.waitFor(() => {
      const e = container.querySelector('[data-icon="tabler:plane"]')
      expect(e).toBeInTheDocument()
      return e
    })
    expect(svg).toHaveAttribute('data-body', '<path d="M0 0h4"></path>')
    expect(svg).toHaveClass('size-5')
    expect(container.querySelector('[data-testid="by-name"]')).toBeNull()
  })

  it('renders a malicious body only after it is sanitized', async () => {
    const { container } = render(<AppIcon name="tabler:evil" />)
    const svg = await vi.waitFor(() => {
      const e = container.querySelector('[data-icon="tabler:evil"]')
      expect(e).toBeInTheDocument()
      return e
    })
    expect(svg?.getAttribute('data-body')).toBe('<path d="M9 9"></path><path d="M1 1"></path>')
  })

  it('retries a failed icon on the next mount', async () => {
    fail = true
    const first = render(<AppIcon name="tabler:missing" />)
    await vi.waitFor(() => expect(first.container.querySelector('[data-icon-error="tabler:missing"]')).toBeInTheDocument())
    first.unmount()
    fail = false
    const second = render(<AppIcon name="tabler:missing" />)
    await vi.waitFor(() => expect(second.container.querySelector('[data-icon-loading="tabler:missing"], [data-icon-error="tabler:missing"]')).toBeInTheDocument())
    expect(second.container.querySelector('[data-icon-error="tabler:missing"]')).toBeNull()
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
