import * as React from 'react'
import { Pause, Play } from 'lucide-react'
import type { Attachment } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import { formatDuration } from '../text'

/** AudioPlayer: play button, waveform (or a bar when none is stored), elapsed and total time. */
export function AudioPlayer({ attachment, className }: { attachment: Attachment; className?: string }) {
  const ref = React.useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = React.useState(false)
  const [time, setTime] = React.useState(0)
  const [duration, setDuration] = React.useState(() => Number(attachment.meta.duration_sec) || 0)
  const wave = Array.isArray(attachment.meta.waveform) ? (attachment.meta.waveform as number[]) : null
  // As many 3 px bars (2 px apart) as the waveform's width holds, so narrow cards never push the time label over it.
  const [slots, setSlots] = React.useState(48)
  const waveRef = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const el = waveRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => {
      const w = e?.contentRect.width ?? 0
      if (w > 0) setSlots(barsFor(w))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const bars = React.useMemo(() => (wave ? downsample(wave, slots) : null), [wave, slots])
  const progress = duration ? Math.min(1, time / duration) : 0

  const toggle = () => {
    const a = ref.current
    if (!a) return
    if (a.paused) void a.play()
    else a.pause()
  }
  const seek = (fraction: number) => {
    const a = ref.current
    if (a && duration) a.currentTime = fraction * duration
  }

  return (
    <div className={cn('flex items-center gap-3 rounded-lg border border-subtle bg-canvas px-2.5 py-2', className)}>
      {/* Voice notes and uploads carry no caption track to offer. */}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <audio
        ref={ref}
        src={attachment.url}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setDuration(e.currentTarget.duration)}
      />
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? `Pause ${attachment.filename}` : `Play ${attachment.filename}`}
        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-solid text-on-accent transition-colors hover:bg-accent-solid-hover pointer-coarse:size-10"
      >
        {playing ? <Pause className="size-3.5" fill="currentColor" strokeWidth={1.75} aria-hidden="true" /> : <Play className="ml-0.5 size-3.5" fill="currentColor" strokeWidth={1.75} aria-hidden="true" />}
      </button>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Position"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(time)}
        aria-valuetext={`${formatDuration(time)} of ${formatDuration(duration)}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          seek((e.clientX - r.left) / r.width)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') seek(Math.min(1, progress + 0.05))
          if (e.key === 'ArrowLeft') seek(Math.max(0, progress - 0.05))
        }}
        ref={waveRef}
        className="flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-[2px] overflow-hidden rounded-sm"
      >
        {bars ? (
          bars.map((v, i) => (
            <span
              key={i}
              aria-hidden="true"
              className={cn('w-[3px] min-w-px flex-1 rounded-full', i / bars.length < progress ? 'bg-accent-fg' : 'bg-strong')}
              style={{ height: `${Math.max(12, v * 100)}%` }}
            />
          ))
        ) : (
          <span aria-hidden="true" className="relative h-1 w-full overflow-hidden rounded-full bg-strong">
            <span className="absolute inset-y-0 left-0 rounded-full bg-accent-fg" style={{ width: `${progress * 100}%` }} />
          </span>
        )}
      </div>
      <span className="shrink-0 font-mono text-micro text-muted tabular">
        {playing || time > 0 ? formatDuration(time) : formatDuration(duration)}
      </span>
    </div>
  )
}

/** barsFor is how many 3 px bars with 2 px gaps fit in `width` px (12–48). */
export function barsFor(width: number): number {
  return Math.max(12, Math.min(48, Math.floor((width + 2) / 5)))
}

/** downsample averages a waveform into n bars (0..1). */
export function downsample(w: number[], n: number): number[] {
  if (w.length <= n) return w.map((v) => Math.max(0, Math.min(1, v)))
  const out: number[] = []
  const step = w.length / n
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * step)
    const b = Math.max(a + 1, Math.floor((i + 1) * step))
    let s = 0
    for (let j = a; j < b; j++) s += w[j] ?? 0
    out.push(Math.max(0, Math.min(1, s / (b - a))))
  }
  return out
}
