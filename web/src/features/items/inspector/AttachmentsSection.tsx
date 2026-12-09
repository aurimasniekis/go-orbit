import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Download, File, FileText, Film, ImagePlus, Paperclip, X } from 'lucide-react'
import { Button, buttonVariants, IconButton } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { announce } from '@/lib/announce'
import { errorMessage } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import type { Attachment, Item } from '@/lib/api/types'
import { uploadFile } from '@/lib/api/upload'
import { cn } from '@/lib/utils'
import { deleteAttachment } from '../api'
import { patchItemInCaches } from '../cache'
import { invalidateAfterWrite } from '../mutations'
import { formatBytes } from '../text'
import { AudioPlayer } from './AudioPlayer'
import { Section } from './Section'

interface Upload {
  key: number
  name: string
  progress: number
}

export interface AttachmentUploader {
  uploads: Upload[]
  upload: (files: FileList | File[]) => void
}

let uploadSeq = 0

/** useAttachmentUploader uploads files to an item with progress, then refreshes it. */
export function useAttachmentUploader(itemId: string): AttachmentUploader {
  const qc = useQueryClient()
  const [uploads, setUploads] = React.useState<Upload[]>([])
  const upload = React.useCallback(
    (files: FileList | File[]) => {
      for (const file of Array.from(files)) {
        const key = ++uploadSeq
        setUploads((u) => [...u, { key, name: file.name || 'Pasted file', progress: 0 }])
        uploadFile(file, { itemId, onProgress: (p) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, progress: p } : x))) })
          .then((att) => {
            patchItemInCaches(qc, itemId, (it) => (it.attachments.some((a) => a.id === att.id) ? it : { ...it, attachments: [...it.attachments, att] }))
            void qc.invalidateQueries({ queryKey: qk.item(itemId) })
            invalidateAfterWrite(qc)
          })
          .catch((e) => announce(`${file.name || 'File'} was not attached: ${errorMessage(e)}`, 'error'))
          .finally(() => setUploads((u) => u.filter((x) => x.key !== key)))
      }
    },
    [itemId, qc],
  )
  return { uploads, upload }
}

const kindIcon = { image: ImagePlus, audio: Paperclip, video: Film, pdf: FileText, file: File }

/** AttachmentsSection: image thumbnails with a lightbox, audio players, file pills; upload by button, drop or paste. */
export function AttachmentsSection({
  item,
  uploader,
  viewing,
  onViewing,
}: {
  item: Item
  uploader: AttachmentUploader
  /** The image shown in the lightbox (index into the item's images); owned by the inspector so the title thumbnail can open it. */
  viewing: number | null
  onViewing: (i: number | null) => void
}) {
  const qc = useQueryClient()
  const input = React.useRef<HTMLInputElement>(null)
  const setViewing = onViewing
  const [deleting, setDeleting] = React.useState<Attachment | null>(null)
  const images = item.attachments.filter((a) => a.kind === 'image')
  const audio = item.attachments.filter((a) => a.kind === 'audio')
  const files = item.attachments.filter((a) => a.kind !== 'image' && a.kind !== 'audio')
  const empty = item.attachments.length === 0 && uploader.uploads.length === 0

  const remove = async (a: Attachment) => {
    try {
      await deleteAttachment(a.id)
      patchItemInCaches(qc, item.id, (it) => ({ ...it, attachments: it.attachments.filter((x) => x.id !== a.id) }))
      void qc.invalidateQueries({ queryKey: qk.item(item.id) })
      invalidateAfterWrite(qc)
    } catch (e) {
      announce(errorMessage(e), 'error')
      throw e
    }
  }

  return (
    <Section
      icon={Paperclip}
      title="Attachments"
      action={
        <Button variant="ghost" size="sm" onClick={() => input.current?.click()}>
          <ImagePlus aria-hidden="true" strokeWidth={1.75} /> Add
        </Button>
      }
    >
      <input
        ref={input}
        type="file"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          if (e.target.files?.length) uploader.upload(e.target.files)
          e.target.value = ''
        }}
      />
      {empty && (
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="flex w-full flex-col items-center gap-1 rounded-md border border-dashed border-default px-3 py-4 text-center text-[13px] text-muted transition-colors hover:border-strong hover:text-secondary"
        >
          <span>Drop files here, paste an image, or choose files</span>
        </button>
      )}
      {images.length > 0 && (
        <ul className="grid grid-cols-3 gap-2" aria-label="Images">
          {images.map((a, i) => (
            <li key={a.id} className="group/att relative">
              <button
                type="button"
                onClick={() => setViewing(i)}
                aria-label={`View ${a.filename}`}
                className="block aspect-square w-full overflow-hidden rounded-sm border border-subtle bg-elevated"
              >
                <img src={a.thumb_url ?? a.url} alt="" loading="lazy" className="size-full object-cover transition-transform duration-200 group-hover/att:scale-[1.03]" />
              </button>
              <RemoveButton name={a.filename} onClick={() => setDeleting(a)} />
            </li>
          ))}
        </ul>
      )}
      {audio.length > 0 && (
        <ul className={cn('flex flex-col gap-2', images.length && 'mt-3')} aria-label="Audio">
          {audio.map((a) => (
            <li key={a.id} className="group/att relative">
              <AudioPlayer attachment={a} className="pr-9 pointer-coarse:pr-11" />
              <RemoveButton name={a.filename} onClick={() => setDeleting(a)} inline />
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <ul className={cn('flex flex-col gap-1.5', (images.length || audio.length) && 'mt-3')} aria-label="Files">
          {files.map((a) => {
            const Icon = kindIcon[a.kind]
            return (
              <li key={a.id} className="flex items-center gap-2.5 rounded-md border border-subtle bg-canvas py-1.5 pr-1 pl-2.5">
                <Icon className={cn('size-4 shrink-0', a.kind === 'pdf' ? 'text-urgent-fg' : 'text-muted')} strokeWidth={1.75} aria-hidden="true" />
                <a href={a.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-[13px] text-primary hover:underline">
                  {a.filename}
                </a>
                <span className="shrink-0 font-mono text-micro text-muted">{formatBytes(a.size_bytes)}</span>
                <a href={`${a.url}?download=1`} download={a.filename} aria-label={`Download ${a.filename}`} className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}>
                  <Download aria-hidden="true" strokeWidth={1.75} />
                </a>
                <IconButton label={`Delete ${a.filename}`} icon={<X />} size="icon-sm" tooltip={false} onClick={() => setDeleting(a)} />
              </li>
            )
          })}
        </ul>
      )}
      {uploader.uploads.length > 0 && (
        <ul className="mt-3 flex flex-col gap-1.5" aria-label="Uploading">
          {uploader.uploads.map((u) => (
            <li key={u.key} className="rounded-md border border-subtle bg-canvas px-2.5 py-2">
              <div className="flex items-center justify-between gap-2 text-[13px]">
                <span className="truncate text-secondary">{u.name}</span>
                <span className="shrink-0 font-mono text-micro text-muted">{Math.round(u.progress * 100)}%</span>
              </div>
              <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-elevated" role="progressbar" aria-label={`Uploading ${u.name}`} aria-valuenow={Math.round(u.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full rounded-full bg-accent transition-[width] duration-150" style={{ width: `${u.progress * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <Lightbox images={images} index={viewing} onIndex={setViewing} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete attachment?"
        description={deleting ? `${deleting.filename} will be removed from this item.` : undefined}
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => deleting && remove(deleting)}
      />
    </Section>
  )
}

function RemoveButton({ name, onClick, inline }: { name: string; onClick: () => void; inline?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Delete ${name}`}
      className={cn(
        'absolute flex size-6 items-center justify-center rounded-full bg-canvas/80 text-secondary backdrop-blur transition-opacity hover:text-primary pointer-coarse:size-8',
        inline ? 'top-1/2 right-2 -translate-y-1/2' : 'top-1 right-1',
        // Always visible (no hover-only actions); quieter until the tile is hovered.
        'opacity-100 pointer-fine:opacity-75 pointer-fine:group-hover/att:opacity-100',
      )}
    >
      <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
    </button>
  )
}

function Lightbox({ images, index, onIndex }: { images: Attachment[]; index: number | null; onIndex: (i: number | null) => void }) {
  const a = index !== null ? images[index] : undefined
  const go = (d: number) => index !== null && images.length > 1 && onIndex((index + d + images.length) % images.length)
  return (
    <Dialog open={!!a} onOpenChange={(o) => !o && onIndex(null)}>
      <DialogContent
        title={a?.filename ?? 'Image'}
        size="xl"
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') go(1)
          if (e.key === 'ArrowLeft') go(-1)
        }}
      >
        {a && (
          <figure>
            <div className="relative flex items-center justify-center overflow-hidden rounded-md bg-canvas">
              <img src={a.url} alt={a.filename} className="max-h-[64vh] w-auto max-w-full object-contain" />
              {images.length > 1 && (
                <>
                  <IconButton label="Previous image" icon={<ChevronLeft />} variant="secondary" className="absolute left-2" onClick={() => go(-1)} />
                  <IconButton label="Next image" icon={<ChevronRight />} variant="secondary" className="absolute right-2" onClick={() => go(1)} />
                </>
              )}
            </div>
            <figcaption className="mt-3 flex items-center gap-3 text-[13px] text-muted">
              <span className="min-w-0 flex-1 truncate">
                {formatBytes(a.size_bytes)}
                {typeof a.meta.width === 'number' && typeof a.meta.height === 'number' ? ` · ${a.meta.width}×${a.meta.height}` : ''}
                {images.length > 1 ? ` · ${(index ?? 0) + 1} of ${images.length}` : ''}
              </span>
              <Button asChild size="sm">
                <a href={`${a.url}?download=1`} download={a.filename}>
                  <Download aria-hidden="true" /> Download
                </a>
              </Button>
            </figcaption>
          </figure>
        )}
      </DialogContent>
    </Dialog>
  )
}
