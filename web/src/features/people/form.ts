import { compactIconStyle, iconStyleKey, type IconStyle } from '@/lib/icon-style'
import type { Person, PersonColor, PersonInput, PersonPatch } from './api'
import { normalizeHandle } from './handle'
import { buildHeaders, headersPatch, type HeaderRow, type HeadersMode } from './headers'

export interface BotFormState {
  handle: string
  displayName: string
  url: string
  when: string
  color: PersonColor
  icon: string
  iconStyle: IconStyle
  enabled: boolean
  headersMode: HeadersMode
  headerRows: HeaderRow[]
}

export function initialForm(p?: Person): BotFormState {
  return {
    handle: p?.handle ?? '',
    displayName: p?.display_name ?? '',
    url: p?.webhook?.url ?? '',
    when: p?.webhook?.when ?? '',
    color: p?.color ?? 'mcp',
    icon: p ? p.icon : 'bot',
    iconStyle: p?.icon_style ?? {},
    enabled: p?.webhook?.enabled ?? true,
    headersMode: 'keep',
    headerRows: [],
  }
}

/** urlProblem is a quick client-side check; the server still refuses private and loopback addresses. */
export function urlProblem(raw: string): string | undefined {
  const v = raw.trim()
  if (!v) return 'Enter the address that should receive the POST'
  try {
    const u = new URL(v)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'Use an http or https address'
    if (u.username || u.password) return 'Do not put credentials in the address; use a header instead'
  } catch {
    return 'Enter a full address, such as https://hooks.example.com/orbit'
  }
  return undefined
}

/** createInput builds the create request; optional fields are left out when empty. */
export function createInput(f: BotFormState): PersonInput {
  const headers = buildHeaders(f.headerRows)
  return {
    handle: normalizeHandle(f.handle),
    ...(f.displayName.trim() ? { display_name: f.displayName.trim() } : {}),
    color: f.color,
    icon: f.icon,
    ...(iconStyleKey(f.iconStyle) !== iconStyleKey({}) ? { icon_style: compactIconStyle(f.iconStyle) } : {}),
    url: f.url.trim(),
    enabled: f.enabled,
    ...(f.when.trim() ? { when: f.when.trim() } : {}),
    ...(Object.keys(headers).length ? { headers } : {}),
  }
}

/** patchFor sends only what changed. Headers appear only when the user chose to replace them. */
export function patchFor(p: Person, f: BotFormState): PersonPatch {
  const out: PersonPatch = {}
  if (normalizeHandle(f.handle) !== p.handle) out.handle = normalizeHandle(f.handle)
  if (f.displayName.trim() !== p.display_name) out.display_name = f.displayName.trim()
  if (f.color !== p.color) out.color = f.color
  if (f.icon !== p.icon) out.icon = f.icon
  if (iconStyleKey(f.iconStyle) !== iconStyleKey(p.icon_style)) out.icon_style = compactIconStyle(f.iconStyle)
  if (f.url.trim() !== (p.webhook?.url ?? '')) out.url = f.url.trim()
  if (f.enabled !== (p.webhook?.enabled ?? true)) out.enabled = f.enabled
  if (f.when.trim() !== (p.webhook?.when ?? '')) out.when = f.when.trim()
  const h = headersPatch(f.headersMode, f.headerRows)
  if (h) out.headers = h
  return out
}
