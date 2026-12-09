import { CloudUpload, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { useOfflineQueue } from './index'

export function waitingText(n: number): string {
  return n === 1 ? '1 change waiting to sync' : `${n} changes waiting to sync`
}

/**
 * SyncStatus shows the offline writes that have not reached the server yet,
 * with "Retry now". `sidebar` sits under the connection status, `rail` is
 * the collapsed sidebar's icon, `card` is the phone More screen. Renders
 * nothing when the queue is empty.
 */
export function SyncStatus({ variant, className }: { variant: 'sidebar' | 'rail' | 'card'; className?: string }) {
  const q = useOfflineQueue()
  if (q.pending === 0) return null
  const text = waitingText(q.pending)
  if (variant === 'rail') {
    return (
      <Tooltip content={`${text}. Retry now`} side="right">
        <button
          type="button"
          onClick={q.retry}
          aria-label={`${text}. Retry now`}
          className="relative flex size-10 items-center justify-center rounded-md text-time-fg transition-colors duration-150 ease-orbit hover:bg-surface-hover"
        >
          <CloudUpload className={cn('size-4', q.flushing && 'motion-safe:animate-pulse')} strokeWidth={1.75} aria-hidden="true" />
          <span className="absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-time-soft px-1 font-mono text-[9.5px] leading-none font-semibold text-time-fg tabular">{q.pending}</span>
        </button>
      </Tooltip>
    )
  }
  if (variant === 'sidebar') {
    return (
      <div role="status" className={cn('mb-1.5 flex items-start gap-2 px-2 text-meta font-normal', className)}>
        <CloudUpload className={cn('mt-0.5 size-3.5 shrink-0 text-time-fg', q.flushing && 'motion-safe:animate-pulse')} strokeWidth={1.75} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-time-fg">{q.flushing ? 'Syncing…' : text}</p>
          {!q.flushing && (
            <button type="button" onClick={q.retry} className="-my-1 py-1 text-accent-fg hover:underline pointer-coarse:min-h-11">
              Retry now
            </button>
          )}
        </div>
      </div>
    )
  }
  return (
    <div role="status" className={cn('flex flex-col gap-3 rounded-lg border border-time/25 bg-surface p-3 sm:flex-row sm:items-center', className)}>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-time-soft text-time-fg">
          <CloudUpload className={cn('size-4', q.flushing && 'motion-safe:animate-pulse')} strokeWidth={1.75} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] leading-5 text-primary md:text-[14px]">{q.flushing ? 'Syncing…' : text}</p>
          <p className="text-meta font-normal text-muted">They sync on their own once Orbit is reachable.</p>
        </div>
      </div>
      <Button onClick={q.retry} disabled={q.flushing} className="w-full shrink-0 pointer-coarse:h-11 sm:w-auto">
        <RefreshCw aria-hidden="true" strokeWidth={1.75} /> Retry now
      </Button>
    </div>
  )
}
