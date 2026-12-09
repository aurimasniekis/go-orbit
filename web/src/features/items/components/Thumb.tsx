import * as React from 'react'
import type { Attachment, Item } from '@/lib/api/types'
import { cn } from '@/lib/utils'

/** firstImage is the item's first image attachment (the row thumbnail and card cover). */
export function firstImage(item: Item): Attachment | undefined {
  return item.attachments.find((a) => a.kind === 'image')
}

/** Thumb is a square image tile (radius 6) that fades in and hides itself when the image fails. */
export function Thumb({ attachment, size = 40, className }: { attachment: Attachment; size?: number; className?: string }) {
  const [state, setState] = React.useState<'loading' | 'ok' | 'error'>('loading')
  if (state === 'error') return null
  return (
    <span className={cn('relative block shrink-0 overflow-hidden rounded-sm border border-subtle bg-elevated', className)} style={{ width: size, height: size }}>
      <img
        src={attachment.thumb_url ?? attachment.url}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        onLoad={() => setState('ok')}
        onError={() => setState('error')}
        className={cn('size-full object-cover transition-opacity duration-150', state === 'ok' ? 'opacity-100' : 'opacity-0')}
      />
    </span>
  )
}
