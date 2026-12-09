import { AudioLines, File as FileIcon, FileText, Film, RotateCw, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatDuration } from './audio'
import { removeUpload, retryUpload, type Upload } from './state'

/** formatBytes renders "1.8 MB", "640 KB". */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

/** AttachmentStrip lists the composer's uploads: thumbnails, audio pills with duration, file pills. */
export function AttachmentStrip({ uploads }: { uploads: Upload[] }) {
  if (!uploads.length) return null
  return (
    <ul aria-label="Attachments" className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 py-1">
      {uploads.map((u) => (
        <li key={u.localId} className="shrink-0">
          <AttachmentCard upload={u} />
        </li>
      ))}
    </ul>
  )
}

function AttachmentCard({ upload: u }: { upload: Upload }) {
  const failed = u.status === 'error'
  const uploading = u.status === 'uploading'
  const Icon = u.kind === 'audio' ? AudioLines : u.kind === 'video' ? Film : u.kind === 'pdf' ? FileText : FileIcon
  const meta = failed
    ? u.error
    : uploading
      ? `Uploading ${Math.round(u.progress * 100)}%`
      : u.kind === 'audio' && u.duration !== undefined
        ? formatDuration(u.duration)
        : formatBytes(u.size)

  return (
    <div
      data-attachment={u.kind}
      data-status={u.status}
      className={cn(
        'relative flex h-14 max-w-[260px] items-center gap-2.5 overflow-hidden rounded-md border bg-canvas pr-1 text-left',
        failed ? 'border-urgent/40' : 'border-default',
        u.kind === 'image' && u.previewUrl ? 'pl-0' : 'pl-2.5',
      )}
    >
      {u.kind === 'image' && u.previewUrl ? (
        <img src={u.previewUrl} alt="" className="h-full w-14 shrink-0 object-cover" draggable={false} />
      ) : (
        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-sm', u.kind === 'audio' ? 'bg-mcp-soft text-mcp-fg' : 'bg-elevated text-secondary')}>
          <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-meta text-primary">{u.filename}</span>
        <span className={cn('flex items-center gap-2 truncate text-micro tabular', failed ? 'text-urgent-fg' : 'text-muted')}>
          {u.kind === 'audio' && u.waveform && !failed && <Waveform bars={u.waveform} />}
          {meta}
        </span>
      </span>
      {failed && (
        <button
          type="button"
          onClick={() => retryUpload(u.localId)}
          aria-label={`Retry ${u.filename}`}
          className="flex size-8 shrink-0 items-center justify-center rounded-sm text-secondary hover:bg-elevated-hover hover:text-primary pointer-coarse:size-10"
        >
          <RotateCw className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        onClick={() => removeUpload(u.localId)}
        aria-label={`Remove ${u.filename}`}
        className="flex size-8 shrink-0 items-center justify-center rounded-sm text-muted hover:bg-elevated-hover hover:text-primary pointer-coarse:size-10"
      >
        <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
      </button>
      {uploading && (
        <span
          role="progressbar"
          aria-label={`Uploading ${u.filename}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(u.progress * 100)}
          className="absolute inset-x-0 bottom-0 h-0.5 bg-subtle"
        >
          <span className="block h-full bg-accent transition-[width]" style={{ width: `${Math.max(4, u.progress * 100)}%` }} />
        </span>
      )}
    </div>
  )
}

/** Waveform draws the audio levels as a row of small bars. */
function Waveform({ bars }: { bars: number[] }) {
  const step = Math.max(1, Math.floor(bars.length / 24))
  const shown = bars.filter((_, i) => i % step === 0).slice(0, 24)
  return (
    <span aria-hidden="true" className="flex h-3 shrink-0 items-center gap-px">
      {shown.map((b, i) => (
        <span key={i} className="w-0.5 rounded-full bg-mcp-fg/70" style={{ height: `${Math.max(15, b * 100)}%` }} />
      ))}
    </span>
  )
}
