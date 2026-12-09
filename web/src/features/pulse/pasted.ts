import type { DryRunEvent, LogEntryDetail } from './api'
import { eventSubjectProblem } from './subject'

/**
 * A pasted event for a dry run: `{subject, id?, type?, source?, time?,
 * payload}` (docs/contracts/pulse.md "Dry run"). parsePastedEvent checks it
 * the way the server will, and says where a JSON syntax error is.
 */

export type PastedResult = { ok: true; event: DryRunEvent } | { ok: false; message: string; position?: number }

const KEYS = ['subject', 'id', 'type', 'source', 'time', 'payload'] as const
const RFC3339 = /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})$/

/** jsonErrorPosition reads the offset out of the engine's JSON.parse message, when it gives one. */
export function jsonErrorPosition(message: string, text: string): number | undefined {
  const m = /position (\d+)/.exec(message)
  if (m) return Number(m[1])
  const lc = /line (\d+) column (\d+)/.exec(message)
  if (lc) {
    const lines = text.split('\n')
    let pos = 0
    for (let i = 0; i < Number(lc[1]) - 1 && i < lines.length; i++) pos += lines[i]!.length + 1
    return pos + Number(lc[2]) - 1
  }
  if (/end of (JSON|data) input|Unexpected end/i.test(message)) return text.length
  return undefined
}

export function parsePastedEvent(text: string): PastedResult {
  if (!text.trim()) return { ok: false, message: 'Paste an event, or pick one from the log' }
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch (e) {
    const msg = (e as Error).message
    return { ok: false, message: `This is not valid JSON: ${msg.replace(/^JSON\.parse: /, '')}`, position: jsonErrorPosition(msg, text) }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, message: 'Paste a JSON object: {"subject": "evt.…", "payload": {…}}' }
  const o = v as Record<string, unknown>
  const unknown = Object.keys(o).filter((k) => !(KEYS as readonly string[]).includes(k))
  if (unknown.length) return { ok: false, message: `Unknown ${unknown.length === 1 ? 'key' : 'keys'} ${unknown.map((k) => `“${k}”`).join(', ')}: an event has subject, id, type, source, time and payload` }
  if (typeof o.subject !== 'string') return { ok: false, message: 'Add a "subject" string, for example "evt.github.pr.review_requested"' }
  const sp = eventSubjectProblem(o.subject)
  if (sp) return { ok: false, message: sp }
  for (const [k, max] of [
    ['id', 128],
    ['type', 256],
    ['source', 256],
  ] as const) {
    const x = o[k]
    if (x === undefined) continue
    if (typeof x !== 'string') return { ok: false, message: `"${k}" must be a string` }
    if (x.length > max) return { ok: false, message: `"${k}" is longer than ${max} characters` }
  }
  if (o.time !== undefined && o.time !== null) {
    if (typeof o.time !== 'string' || !RFC3339.test(o.time) || Number.isNaN(Date.parse(o.time))) return { ok: false, message: '"time" must be an RFC 3339 time, for example "2026-11-15T09:00:00Z"' }
  }
  const event: DryRunEvent = { subject: o.subject.trim() }
  if (typeof o.id === 'string' && o.id) event.id = o.id
  if (typeof o.type === 'string' && o.type) event.type = o.type
  if (typeof o.source === 'string' && o.source) event.source = o.source
  if (typeof o.time === 'string') event.time = o.time
  if (o.payload !== undefined) event.payload = o.payload
  return { ok: true, event }
}

/** eventText is a logged event as pasteable JSON. A truncated or non-JSON payload stays text. */
export function eventText(d: Pick<LogEntryDetail, 'subject' | 'event_id' | 'type' | 'source' | 'event_time' | 'payload'>): string {
  let payload: unknown = d.payload
  try {
    payload = d.payload ? JSON.parse(d.payload) : undefined
  } catch {
    // Kept as text: the rule sees it as a string payload.
  }
  const o: Record<string, unknown> = { subject: d.subject }
  if (d.event_id) o.id = d.event_id
  if (d.type) o.type = d.type
  if (d.source) o.source = d.source
  if (d.event_time) o.time = d.event_time
  if (payload !== undefined) o.payload = payload
  return JSON.stringify(o, null, 2)
}

/** prettyPayload formats a stored payload for reading; text that is not JSON is shown as it is. */
export function prettyPayload(raw: string): { text: string; json: boolean } {
  if (!raw) return { text: '', json: false }
  try {
    return { text: JSON.stringify(JSON.parse(raw), null, 2), json: true }
  } catch {
    return { text: raw, json: false }
  }
}

/** payloadAt walks a dotted path (`pull_request.title`) into a sample payload, for completions. */
export function payloadAt(payload: unknown, path: string[]): unknown {
  let cur = payload
  for (const p of path) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return undefined
    cur = (cur as Record<string, unknown>)[p]
  }
  return cur
}
