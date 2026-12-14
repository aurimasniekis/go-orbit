import { compactIconStyle, type IconStyle } from '@/lib/icon-style'
import type { LabelColor, LabelKey, LabelKeyType } from '@/lib/api/types'
import { LABEL_KEY_RE, LABEL_VALUE_MAX } from '@/features/items/labels'
import type { LabelKeyInput } from './api'

/** The editable shape of a label key in the editor sheet. */
export interface KeyDraft {
  key: string
  name: string
  type: LabelKeyType
  icon: string
  icon_style: IconStyle
  values: ValueDraft[]
}

export interface ValueDraft {
  /** A stable id for drag and drop and React keys (not sent). */
  uid: string
  value: string
  name: string
  color: LabelColor
}

/** The colours a value can take: the semantic token palette (core-api.md "Label key"). */
export const LABEL_COLORS: { color: LabelColor; name: string }[] = [
  { color: 'neutral', name: 'Grey' },
  { color: 'primary', name: 'Blue' },
  { color: 'time', name: 'Amber' },
  { color: 'location', name: 'Green' },
  { color: 'urgent', name: 'Red' },
  { color: 'mcp', name: 'Violet' },
]

export const TYPES: { type: LabelKeyType; name: string; hint: string }[] = [
  { type: 'text', name: 'Text', hint: 'Any value; suggestions come from the values in use.' },
  { type: 'enum', name: 'Choice', hint: 'One of a list. The list order is the group and sort order.' },
  { type: 'number', name: 'Number', hint: 'Sorts and filters as a number.' },
  { type: 'date', name: 'Date', hint: 'A calendar date, stored as YYYY-MM-DD.' },
  { type: 'duration', name: 'Duration', hint: 'A length of time like 45m or 1h 30m.' },
]

export function typeName(t: LabelKeyType): string {
  return TYPES.find((x) => x.type === t)?.name ?? t
}

let uidSeq = 0
export const newUid = () => `v${++uidSeq}`

export function emptyDraft(): KeyDraft {
  return { key: '', name: '', type: 'text', icon: '', icon_style: {}, values: [] }
}

export function draftFrom(k: LabelKey): KeyDraft {
  return {
    key: k.key,
    name: k.name,
    type: k.type,
    icon: k.icon,
    icon_style: { ...k.icon_style },
    values: k.values.map((v) => ({ uid: newUid(), value: v.value, name: v.name || v.value, color: (v.color || 'neutral') as LabelColor })),
  }
}

/** suggestKey turns a display name into a key: "Due soon" → "due_soon". */
export function suggestKey(name: string): string {
  const k = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, 32)
  return k.replace(/_+$/, '')
}

/** valueFromName is the stored value for a new choice typed as a display name ("Very high" → "very-high"). */
export function valueFromName(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-')
      .slice(0, LABEL_VALUE_MAX) || name.trim()
  )
}

export type DraftErrors = Partial<Record<'key' | 'name' | 'values', string>> & { value?: Record<string, string> }

/**
 * validateDraft mirrors the server's checks (labels.validate) so the sheet
 * can say what is wrong before saving: the key format and uniqueness on
 * create, name length, and each choice's value (1–200 characters, unique).
 */
export function validateDraft(d: KeyDraft, existing: readonly string[], creating: boolean): DraftErrors {
  const e: DraftErrors = {}
  if (creating) {
    if (!d.key) e.key = 'Enter a key'
    else if (!LABEL_KEY_RE.test(d.key)) e.key = 'Use lower-case letters, digits and _, starting with a letter (up to 32)'
    else if (existing.includes(d.key)) e.key = `A field “${d.key}” already exists`
  }
  if (d.name.trim().length > 80) e.name = 'Use at most 80 characters'
  if (d.type === 'enum') {
    if (d.values.length > 100) e.values = 'A field takes at most 100 choices'
    const seen = new Map<string, string>()
    const value: Record<string, string> = {}
    for (const v of d.values) {
      const val = v.value.trim()
      if (!val) value[v.uid] = 'Enter a value'
      else if (val.length > LABEL_VALUE_MAX) value[v.uid] = `Use at most ${LABEL_VALUE_MAX} characters`
      else if (seen.has(val)) value[v.uid] = `“${val}” is listed twice`
      else if (v.name.trim().length > 80) value[v.uid] = 'Use at most 80 characters for the name'
      seen.set(val, v.uid)
    }
    if (Object.keys(value).length) e.value = value
  }
  return e
}

export function hasErrors(e: DraftErrors): boolean {
  return !!(e.key || e.name || e.values || (e.value && Object.keys(e.value).length))
}

/** toInput is the PUT/POST body. Choices are kept for every type (the server stores them), so switching type back loses nothing. */
export function toInput(d: KeyDraft, position?: number): LabelKeyInput {
  return {
    key: d.key,
    name: d.name.trim(),
    type: d.type,
    icon: d.icon,
    icon_style: compactIconStyle(d.icon_style),
    values: d.values.map((v) => ({ value: v.value.trim(), name: v.name.trim() || v.value.trim(), color: v.color })),
    ...(position !== undefined ? { position } : {}),
  }
}

/** usage returns how many visible items carry each value (from known_values). */
export function usage(k: Pick<LabelKey, 'known_values'> | undefined): Map<string, number> {
  return new Map((k?.known_values ?? []).map((f) => [f.value, f.count]))
}

/** undefinedValues are values in use on items that the key does not list yet, most used first. */
export function undefinedValues(k: Pick<LabelKey, 'known_values'> | undefined, values: readonly { value: string }[]): { value: string; count: number }[] {
  const listed = new Set(values.map((v) => v.value))
  return (k?.known_values ?? []).filter((f) => !listed.has(f.value)).map((f) => ({ value: f.value, count: f.count }))
}

/** displayName is a value's default name: "very-high" → "Very high". */
export function displayName(value: string): string {
  const s = value.replace(/[-_]+/g, ' ').trim()
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** optimisticKey is how the list shows a key while its save is in flight. */
export function optimisticKey(base: LabelKey | undefined, input: LabelKeyInput, now: string): LabelKey {
  const values = (input.values ?? []).map((v) => ({ value: v.value, name: v.name || v.value, color: (v.color || 'neutral') as LabelColor }))
  return {
    id: base?.id ?? `lbk_pending_${input.key}`,
    key: base?.key ?? input.key ?? '',
    name: input.name || base?.name || displayName(input.key ?? ''),
    type: (input.type || 'text') as LabelKeyType,
    icon: input.icon ?? '',
    icon_style: input.icon_style ?? base?.icon_style ?? {},
    values,
    position: input.position ?? base?.position ?? 1e6,
    item_count: base?.item_count ?? 0,
    known_values: base?.known_values,
    revision: base?.revision ?? 0,
    created_at: base?.created_at ?? now,
    updated_at: now,
  }
}

/** nextColor picks the first palette colour not used yet (after grey), so new choices are told apart. */
export function nextColor(values: readonly { color?: string | null }[], offset = 0): LabelColor {
  const used = new Set(values.map((v) => v.color || 'neutral'))
  const free = LABEL_COLORS.map((c) => c.color).filter((c) => c !== 'neutral' && !used.has(c))
  return free[offset] ?? 'neutral'
}

/** withValue is the update body that appends one choice to a key (inline "Create value…"). */
export function withValue(k: LabelKey, value: string, name: string): LabelKeyInput {
  return {
    key: k.key,
    name: k.name,
    type: k.type,
    icon: k.icon,
    values: [...k.values.map((v) => ({ value: v.value, name: v.name || v.value, color: v.color || 'neutral' })), { value, name, color: nextColor(k.values) }],
  }
}
