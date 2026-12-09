/**
 * The Google OAuth callback redirects the browser to
 * `/settings/calendar?connected=<account id>` or `?error=<code>`
 * (docs/contracts/calendar.md). This reads those parameters from the URL.
 */

export interface CalendarSearch {
  connected?: string
  error?: string
}

const ID_RE = /^[A-Za-z0-9_]{1,64}$/
const CODE_RE = /^[a-z_]{1,32}$/

/** validateCalendarSearch is the route's validateSearch: anything else in the URL is dropped. */
export function validateCalendarSearch(search: Record<string, unknown>): CalendarSearch {
  const out: CalendarSearch = {}
  if (typeof search.connected === 'string' && ID_RE.test(search.connected)) out.connected = search.connected
  if (typeof search.error === 'string' && CODE_RE.test(search.error)) out.error = search.error
  return out
}

export type CallbackResult = { kind: 'connected'; accountId: string } | { kind: 'error'; code: string; message: string }

const ERRORS: Record<string, string> = {
  sign_in: 'Your session ended before Google replied. Sign in and connect again.',
  state: 'That connection attempt expired, was used already, or started in another browser session. Start again from here.',
  denied: 'Google Calendar was not connected: access was declined.',
  scope: 'Google Calendar was not connected: Orbit needs permission to write events and to list your calendars. Connect again and allow both.',
  no_refresh_token: 'Google did not give Orbit lasting access. Remove Orbit under Third-party connections in your Google account, then connect again.',
  failed: 'Google accepted the sign-in, but Orbit could not finish connecting. Try again in a moment.',
}

export const callbackErrorMessage = (code: string): string => ERRORS[code] ?? 'Google Calendar was not connected. Try again.'

/** readCallback tells what the redirect said, or null when the page was opened normally. An error wins over `connected`. */
export function readCallback(s: CalendarSearch): CallbackResult | null {
  if (s.error) return { kind: 'error', code: s.error, message: callbackErrorMessage(s.error) }
  if (s.connected) return { kind: 'connected', accountId: s.connected }
  return null
}
