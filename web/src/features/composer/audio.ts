/**
 * Audio metadata computed in the browser (Web Audio) and stored on the
 * attachment as `duration_sec` and `waveform` (core-api.md "Attachment":
 * up to 1024 numbers 0..1).
 */

export const WAVEFORM_BARS = 48

export interface AudioMeta {
  duration_sec: number
  waveform: number[]
}

/** waveformFrom reduces samples to `bars` peak levels scaled to 0..1 (loudest bar = 1). */
export function waveformFrom(samples: Float32Array, bars = WAVEFORM_BARS): number[] {
  if (samples.length === 0 || bars <= 0) return []
  const n = Math.min(bars, samples.length)
  const size = samples.length / n
  const peaks: number[] = []
  for (let b = 0; b < n; b++) {
    const from = Math.floor(b * size)
    const to = Math.max(from + 1, Math.floor((b + 1) * size))
    let peak = 0
    for (let i = from; i < to; i++) {
      const v = Math.abs(samples[i]!)
      if (v > peak) peak = v
    }
    peaks.push(peak)
  }
  const max = Math.max(...peaks)
  return peaks.map((p) => (max > 0 ? Math.round((p / max) * 100) / 100 : 0))
}

/** formatDuration renders seconds as "0:42" or "1:02:05". */
export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
}

type AudioCtor = typeof AudioContext

/** analyseAudio decodes a file and returns its duration and waveform, or null when the browser cannot decode it. */
export async function analyseAudio(file: Blob): Promise<AudioMeta | null> {
  const Ctor: AudioCtor | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext
  if (!Ctor) return null
  const ctx = new Ctor()
  try {
    const buf = await ctx.decodeAudioData(await file.arrayBuffer())
    return { duration_sec: Math.round(buf.duration * 10) / 10, waveform: waveformFrom(buf.getChannelData(0)) }
  } catch {
    return null
  } finally {
    void ctx.close().catch(() => {})
  }
}
