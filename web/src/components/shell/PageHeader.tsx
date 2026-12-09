import * as React from 'react'
import { Link } from '@tanstack/react-router'
import type { LucideIcon } from 'lucide-react'
import { ChevronLeft } from 'lucide-react'
import { useIsMobile } from '@/lib/platform'
import { cn } from '@/lib/utils'

/** PageContainer: content column, max 1100 px for list layouts (DESIGN.md "Shape, space"). */
export function PageContainer({ className, wide, ...props }: React.ComponentProps<'div'> & { wide?: boolean }) {
  return <div className={cn('mx-auto w-full px-4 sm:px-6 lg:px-10', wide ? 'max-w-[1400px]' : 'max-w-[1100px]', className)} {...props} />
}

interface PageHeaderProps {
  title: string
  icon?: LucideIcon
  /** One line under the title. */
  description?: React.ReactNode
  /** Small line above the description, e.g. today's date. */
  eyebrow?: React.ReactNode
  /** Right side: layout switcher, primary action. */
  actions?: React.ReactNode
  /** Phone-only back link (list → detail screens). */
  back?: { to: string; label: string }
  className?: string
}

/**
 * PageHeader: icon + title, optional one-line description and right-side
 * actions. On phones the title is large (iOS style) and the icon is hidden;
 * once it scrolls away a compact bar with the title takes its place at the
 * top (CompactTitle). Sets the document title.
 */
export function PageHeader({ title, icon: Icon, description, eyebrow, actions, back, className }: PageHeaderProps) {
  const titleRef = React.useRef<HTMLHeadingElement>(null)
  const mobile = useIsMobile()
  React.useEffect(() => {
    document.title = `${title} · Orbit`
  }, [title])
  return (
    <header className={cn('pt-4 pb-5 md:pt-9 md:pb-6', className)}>
      {mobile && <CompactTitle title={title} target={titleRef} />}
      {back && (
        <Link to={back.to} className="-ml-1.5 mb-1 inline-flex h-9 items-center gap-0.5 rounded-md pr-2 text-[15px] text-accent-fg md:hidden">
          <ChevronLeft className="size-5" strokeWidth={2} aria-hidden="true" />
          {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-center gap-3">
          {Icon && (
            <span className="hidden size-8 shrink-0 items-center justify-center rounded-md border border-subtle bg-surface text-accent-fg md:flex">
              <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </span>
          )}
          <div className="min-w-0">
            <h1 ref={titleRef} className="truncate text-large-title text-primary md:text-title">{title}</h1>
          </div>
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {(eyebrow || description) && (
        <div className={cn('mt-1 md:mt-1.5', Icon && 'md:pl-11')}>
          {eyebrow && <p className="text-[13px] font-medium text-secondary">{eyebrow}</p>}
          {description && <p className="max-w-prose text-[13px] leading-5 text-muted">{description}</p>}
        </div>
      )}
    </header>
  )
}

/**
 * CompactTitle: the phone's collapsed header. It appears, fixed under the
 * status bar, once the large title has scrolled under it (tapping the
 * status bar scrolls back up, as anywhere on iOS). It repeats the h1, so it
 * is hidden from assistive tech. Sticky section headers on phones sit below it
 * (`--compact-header-height`).
 */
function CompactTitle({ title, target }: { title: string; target: React.RefObject<HTMLElement | null> }) {
  const [shown, setShown] = React.useState(false)
  const bar = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const el = target.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    // The bar is laid out (transparent) from the start, so its height, safe area included, is known.
    const top = bar.current?.offsetHeight ?? 44
    const io = new IntersectionObserver(([e]) => setShown(!!e && !e.isIntersecting && e.boundingClientRect.top < top), { rootMargin: `-${top}px 0px 0px 0px` })
    io.observe(el)
    return () => io.disconnect()
  }, [target])
  return (
    <div
      ref={bar}
      aria-hidden="true"
      data-compact-title=""
      data-shown={shown || undefined}
      className={cn(
        'fixed inset-x-0 top-0 z-30 border-b border-subtle bg-canvas/95 pt-[env(safe-area-inset-top)] backdrop-blur-xl backdrop-saturate-150',
        shown ? 'opacity-100' : 'pointer-events-none opacity-0',
      )}
    >
      <div className="flex h-[var(--compact-header-height)] items-center justify-center px-14">
        <span className="truncate text-[15px] font-semibold text-primary">{title}</span>
      </div>
    </div>
  )
}
