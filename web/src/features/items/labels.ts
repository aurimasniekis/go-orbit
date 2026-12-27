import { tintFor, type ChipTone } from '@/components/ui/chip'
import type { ItemSource, ItemStatus, LabelColor, LabelKey } from '@/lib/api/types'

/** Label key and tag grammar (docs/contracts/core-api.md "Item"). */
export const LABEL_KEY_RE = /^[a-z][a-z0-9_]{0,31}$/
export const TAG_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/
export const LABEL_VALUE_MAX = 200

/** normaliseTag lower-cases and strips a leading #, as the server stores tags. */
export function normaliseTag(raw: string): string {
  return raw.trim().replace(/^#+/, '').toLowerCase()
}

/** titleCase turns a key into the default display name: "due_soon" → "Due soon". */
export function keyName(key: string, def?: LabelKey): string {
  if (def?.name) return def.name
  const s = key.replace(/_/g, ' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export function colorTone(c: LabelColor | '' | undefined | null): ChipTone {
  return c ? c : 'neutral'
}

/**
 * labelValue resolves a stored value to its display name and colour ("high"
 * → High, urgent). A value the key does not list (any value of a text key,
 * or one added outside the key's list) gets a muted tint picked from its
 * text, so it is still styled and always the same colour. Numbers, dates and
 * durations are quantities, not categories, and stay neutral.
 */
export function labelValue(def: LabelKey | undefined, value: string): { name: string; tone: ChipTone } {
  const v = def?.values.find((x) => x.value === value)
  if (!v) return { name: value, tone: def && def.type !== 'text' && def.type !== 'enum' ? 'neutral' : tintFor(value) }
  return { name: v.name || value, tone: colorTone(v.color) }
}

export const STATUS_META: Record<ItemStatus, { name: string; tone: ChipTone }> = {
  open: { name: 'Open', tone: 'neutral' },
  in_progress: { name: 'In progress', tone: 'primary' },
  done: { name: 'Done', tone: 'location' },
  archived: { name: 'Archived', tone: 'neutral' },
}

export const STATUS_ORDER: ItemStatus[] = ['open', 'in_progress', 'done', 'archived']

/** A note is only open or archived. */
export const NOTE_STATUS_ORDER: ItemStatus[] = ['open', 'archived']

export const SOURCE_META: Record<ItemSource, { name: string; tone: ChipTone }> = {
  user: { name: 'You', tone: 'neutral' },
  mcp: { name: 'AI via MCP', tone: 'mcp' },
  pulse: { name: 'Pulse', tone: 'primary' },
  telegram: { name: 'Telegram', tone: 'primary' },
  api: { name: 'API', tone: 'neutral' },
}

export const SOURCE_ORDER: ItemSource[] = ['mcp', 'pulse', 'telegram', 'api', 'user']

/** sourceAgent names who captured an item from its provenance: "Claude via MCP". */
export function sourceAgent(source: ItemSource, meta: Record<string, unknown> | undefined): string {
  const agent = typeof meta?.agent === 'string' ? meta.agent : typeof meta?.client === 'string' ? meta.client : ''
  const pretty = agent ? agent.charAt(0).toUpperCase() + agent.slice(1) : ''
  switch (source) {
    case 'mcp':
      return pretty ? `${pretty} via MCP` : 'AI assistant via MCP'
    case 'pulse':
      return 'Pulse automation'
    case 'telegram':
      return 'Telegram'
    case 'api':
      return pretty ? `${pretty} via the API` : 'API token'
    default:
      return 'You'
  }
}
