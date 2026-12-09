import * as React from 'react'
import { ChevronLeft, ChevronRight, Download, PanelRightOpen } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import type { Attachment, Item } from '@/lib/api/types'

export interface LightboxEntry {
  item: Item
  image: Attachment
}

/**
 * Lightbox shows the gallery's images one at a time, full size; arrows (and
 * ←/→) step through every image in the view, and "Open item" goes to the
 * inspector.
 */
export function Lightbox({ entries, index, onIndex, onOpenItem }: { entries: LightboxEntry[]; index: number | null; onIndex: (i: number | null) => void; onOpenItem: (id: string) => void }) {
  const e = index !== null ? entries[index] : undefined
  const go = (d: number) => index !== null && entries.length > 1 && onIndex((index + d + entries.length) % entries.length)
  const [loaded, setLoaded] = React.useState<string | null>(null)
  return (
    <Dialog open={!!e} onOpenChange={(o) => !o && onIndex(null)}>
      <DialogContent
        title={e?.item.title ?? 'Image'}
        description={e?.image.filename}
        size="xl"
        onKeyDown={(ev) => {
          if (ev.key === 'ArrowRight') go(1)
          if (ev.key === 'ArrowLeft') go(-1)
        }}
      >
        {e && (
          <figure>
            <div className="relative flex min-h-48 items-center justify-center overflow-hidden rounded-md bg-canvas">
              <img
                key={e.image.id}
                src={e.image.url}
                alt={e.image.filename}
                onLoad={() => setLoaded(e.image.id)}
                className="max-h-[62vh] w-auto max-w-full object-contain transition-opacity duration-200 ease-orbit"
                style={{ opacity: loaded === e.image.id ? 1 : 0 }}
              />
              {loaded !== e.image.id && e.image.thumb_url && (
                <img src={e.image.thumb_url} alt="" aria-hidden="true" className="absolute inset-0 m-auto max-h-[62vh] w-auto max-w-full scale-[1.01] object-contain blur-md" />
              )}
              {entries.length > 1 && (
                <>
                  <IconButton label="Previous image" icon={<ChevronLeft />} variant="secondary" className="absolute left-2" onClick={() => go(-1)} />
                  <IconButton label="Next image" icon={<ChevronRight />} variant="secondary" className="absolute right-2" onClick={() => go(1)} />
                </>
              )}
            </div>
            <figcaption className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-muted">
              <span className="min-w-0 flex-1 truncate font-mono text-micro">
                {typeof e.image.meta.width === 'number' && typeof e.image.meta.height === 'number' ? `${e.image.meta.width}×${e.image.meta.height}` : ''}
                {entries.length > 1 ? ` · ${(index ?? 0) + 1} of ${entries.length}` : ''}
              </span>
              <Button asChild size="sm" variant="ghost">
                <a href={`${e.image.url}?download=1`} download={e.image.filename}>
                  <Download aria-hidden="true" /> Download
                </a>
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  const id = e.item.id
                  onIndex(null)
                  onOpenItem(id)
                }}
              >
                <PanelRightOpen aria-hidden="true" /> Open item
              </Button>
            </figcaption>
          </figure>
        )}
      </DialogContent>
    </Dialog>
  )
}
