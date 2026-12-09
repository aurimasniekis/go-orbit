import * as React from 'react'
import { ExternalLink, Globe } from 'lucide-react'
import { cn } from '@/lib/utils'
import { linkHost, linkSite, linkTitle, previewImage, safeHref, type ItemLink } from '../links'

/**
 * LinkPreview is the compact preview of one link (DESIGN.md: hairline card,
 * radius 10): a site tile (the preview image when the page may show it, else
 * a globe), the page title and the site. `card` is the inspector and composer
 * size; `tile` fills a grid card's 16:10 lead.
 */
export function LinkPreview({ link, variant = 'card', className, onClick }: { link: ItemLink; variant?: 'card' | 'tile'; className?: string; onClick?: (e: React.MouseEvent) => void }) {
  const href = safeHref(link.url)
  const title = linkTitle(link)
  const site = linkSite(link)
  const image = previewImage(link.image)
  if (variant === 'tile') {
    return (
      <div className={cn('flex aspect-[16/10] flex-col justify-end gap-1 border-b border-subtle bg-accent-soft px-3 py-2.5', className)} data-link-preview="">
        <span className="flex min-w-0 items-center gap-1.5 text-accent-fg">
          <Globe className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span className="min-w-0 truncate font-mono text-micro">{site}</span>
        </span>
        {title !== site && <span className="line-clamp-2 text-[13px] leading-5 font-medium text-primary">{title}</span>}
      </div>
    )
  }
  const body = (
    <>
      <span className="relative flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-accent-soft text-accent-fg">
        {image ? <img src={image} alt="" loading="lazy" decoding="async" className="size-full object-cover" /> : <Globe className="size-4" strokeWidth={1.75} aria-hidden="true" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] leading-5 font-medium text-primary">{title}</span>
        <span className="truncate font-mono text-micro text-muted">{site}</span>
      </span>
      {href && <ExternalLink className="size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />}
    </>
  )
  const cls = cn('flex min-h-14 min-w-0 items-center gap-3 rounded-[10px] border border-subtle bg-surface px-2.5 py-2', className)
  if (!href) return <div className={cls} data-link-preview="">{body}</div>
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      onClick={onClick}
      data-link-preview=""
      aria-label={`${title} (${linkHost(link.url)}, opens in a new tab)`}
      className={cn(cls, 'transition-colors duration-150 ease-orbit hover:border-default hover:bg-surface-hover focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none')}
    >
      {body}
    </a>
  )
}
