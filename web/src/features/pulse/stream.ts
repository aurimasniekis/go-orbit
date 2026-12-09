import type { LogEntry } from './api'

/**
 * The live event list. The newest page (the "head") is refetched whenever the
 * change feed reports a new log row; this reducer merges each head into what
 * is on screen. While paused, new rows wait in `pending` (the "N new events"
 * pill) and the list does not move. Older pages are appended with a cursor.
 *
 * A head that shares no row with what is shown means more rows arrived than
 * one page holds; the list then restarts from that head (`gap`), because the
 * rows in between were never seen.
 */

export interface StreamState {
  rows: LogEntry[]
  pending: LogEntry[]
  paused: boolean
  /** Cursor for the page after the last shown row; undefined when there is none. */
  cursor: string | undefined
  loaded: boolean
  /** The pending rows do not join up with the shown ones. */
  gap: boolean
  gapCursor: string | undefined
}

export type StreamAction =
  | { type: 'head'; items: LogEntry[]; nextCursor?: string }
  | { type: 'older'; items: LogEntry[]; nextCursor?: string }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'reset' }

export const initialStream: StreamState = { rows: [], pending: [], paused: false, cursor: undefined, loaded: false, gap: false, gapCursor: undefined }

export function streamReducer(s: StreamState, a: StreamAction): StreamState {
  switch (a.type) {
    case 'reset':
      return { ...initialStream, paused: s.paused }
    case 'pause':
      return s.paused ? s : { ...s, paused: true }
    case 'resume': {
      if (!s.paused) return s
      if (s.gap) return { ...s, paused: false, rows: s.pending, pending: [], cursor: s.gapCursor, gap: false, gapCursor: undefined }
      return { ...s, paused: false, rows: [...s.pending, ...s.rows], pending: [] }
    }
    case 'head': {
      if (!s.loaded) return { ...s, rows: a.items, cursor: a.nextCursor, loaded: true }
      const shown = new Set(s.rows.map((r) => r.id))
      const waiting = new Set(s.pending.map((r) => r.id))
      // A gap only counts when the page is full: a short page is everything there is.
      const joins = s.rows.length === 0 || !a.nextCursor || a.items.some((r) => shown.has(r.id))
      if (!joins) {
        if (s.paused) return { ...s, pending: a.items, gap: true, gapCursor: a.nextCursor }
        return { ...s, rows: a.items, pending: [], cursor: a.nextCursor, gap: false, gapCursor: undefined }
      }
      const fresh = newerThan(a.items, s.rows[0]).filter((r) => !shown.has(r.id) && !waiting.has(r.id))
      if (!fresh.length) return s
      if (s.paused) return s.gap ? s : { ...s, pending: [...fresh, ...s.pending] }
      return { ...s, rows: [...fresh, ...s.rows] }
    }
    case 'older': {
      const known = new Set(s.rows.map((r) => r.id))
      return { ...s, rows: [...s.rows, ...a.items.filter((r) => !known.has(r.id))], cursor: a.nextCursor }
    }
  }
}

/** newerThan keeps the head rows above the newest shown row (log ids are time-ordered ULIDs, newest first). */
function newerThan(items: LogEntry[], top: LogEntry | undefined): LogEntry[] {
  if (!top) return items
  const i = items.findIndex((r) => r.id === top.id)
  return i === -1 ? items.filter((r) => r.id > top.id) : items.slice(0, i)
}

/** pendingLabel is the pill text while paused. */
export function pendingLabel(s: Pick<StreamState, 'pending' | 'gap'>): string {
  const n = s.pending.length
  if (!n) return ''
  if (s.gap) return `${n}+ new events`
  return n === 1 ? '1 new event' : `${n} new events`
}
