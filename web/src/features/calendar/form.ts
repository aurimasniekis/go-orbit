import type { Account, AccountInput, AccountPatch } from './api'
import { presetById, type PresetId } from './presets'

export interface CalDAVFormState {
  preset: PresetId
  serverUrl: string
  username: string
  /** Write-only: lives in component state until the request is sent. */
  password: string
  displayName: string
}

export interface CalDAVFormErrors {
  server_url?: string
  username?: string
  password?: string
  display_name?: string
}

export const emptyCalDAVForm = (preset: PresetId = 'icloud'): CalDAVFormState => ({ preset, serverUrl: presetById(preset).serverUrl, username: '', password: '', displayName: '' })

/**
 * isLocalNetworkHost mirrors the server's rule for plain http (calendar.md
 * "create-calendar-account"): a loopback or private address, `localhost`, a
 * single-label name, or a `.local`, `.lan`, `.home.arpa` or `.internal` name.
 */
export function isLocalNetworkHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (!h) return false
  if (h === 'localhost' || h.endsWith('.localhost')) return true
  if (/\.(local|lan|home\.arpa|internal)$/.test(h)) return true
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
  }
  if (h.includes(':')) return h === '::1' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h)
  return !h.includes('.')
}

/** urlProblem is a quick client-side check; the server also refuses private addresses and runs discovery. */
export function urlProblem(raw: string): string | undefined {
  const v = raw.trim()
  if (!v) return 'Enter the CalDAV server address'
  let u: URL
  try {
    u = new URL(v)
  } catch {
    return 'Enter a full address, such as https://caldav.example.com'
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'Use an http or https address'
  if (u.username || u.password) return 'Do not put a user name or password in the address; use the fields below'
  if (u.protocol === 'http:' && !isLocalNetworkHost(u.hostname)) return 'Use https. Plain http is only for a server on your local network'
  if (u.hostname === 'example.com' || u.hostname.endsWith('.example.com')) return 'Replace cloud.example.com with your own server'
  return undefined
}

/** validateCalDAV returns field errors; an empty object means the form can be sent. */
export function validateCalDAV(f: CalDAVFormState): CalDAVFormErrors {
  const e: CalDAVFormErrors = {}
  const url = urlProblem(f.serverUrl)
  if (url) e.server_url = url
  if (!f.username.trim()) e.username = 'Enter your user name'
  if (!f.password) e.password = 'Enter an app password'
  return e
}

/**
 * createPayload is the create request. Optional fields are left out when
 * empty; the default calendar is chosen afterwards, from the calendars the
 * server found.
 */
export function createPayload(f: CalDAVFormState): AccountInput {
  return {
    server_url: f.serverUrl.trim(),
    username: f.username.trim(),
    password: f.password,
    ...(f.displayName.trim() ? { display_name: f.displayName.trim() } : {}),
  }
}

export interface EditState {
  displayName: string
  defaultCalendarId: string
  serverUrl: string
  username: string
  /** A new app password; empty means "keep the stored one". */
  password: string
}

export function initialEdit(a: Account): EditState {
  return { displayName: a.display_name, defaultCalendarId: a.default_calendar_id, serverUrl: a.server_url ?? '', username: a.username, password: '' }
}

/**
 * patchPayload sends only what changed. The password is included only when a
 * new one was typed, so saving a rename never re-sends (or clears) it. Server
 * URL and user name are CalDAV-only.
 */
export function patchPayload(a: Account, e: EditState): AccountPatch {
  const p: AccountPatch = {}
  const name = e.displayName.trim()
  if (name && name !== a.display_name) p.display_name = name
  if (e.defaultCalendarId && e.defaultCalendarId !== a.default_calendar_id) p.default_calendar_id = e.defaultCalendarId
  if (a.provider === 'caldav') {
    const url = e.serverUrl.trim()
    if (url && url !== (a.server_url ?? '')) p.server_url = url
    const user = e.username.trim()
    if (user && user !== a.username) p.username = user
    if (e.password) p.password = e.password
  }
  return p
}

export const hasChanges = (p: AccountPatch): boolean => Object.keys(p).length > 0

/** isPrivateNetworkRefusal spots the server's "private, local or cloud metadata address" refusal, to add the config hint. */
export const isPrivateNetworkRefusal = (message: string | undefined): boolean => !!message && /allowed_cidrs|private, local|not allowed \(a private/i.test(message)
