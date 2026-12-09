import type { components } from '@/lib/api/schema.gen'

export type OAuthConsent = components['schemas']['OAuthConsent']
export type OAuthScopeInfo = components['schemas']['OAuthScopeInfo']

/**
 * initialSelection is what the consent page ticks first: the server's
 * preselection (the scopes granted before, or the requested ones on a first
 * connection) plus the required scope, limited to permissions this account can
 * give. It does not add requested scopes on top: a scope the user unticked
 * last time stays unticked.
 */
export function initialSelection(c: Pick<OAuthConsent, 'scopes' | 'preselected_scopes'>): string[] {
  const want = new Set<string>(c.preselected_scopes)
  return c.scopes.filter((s) => s.available && (s.required || want.has(s.name))).map((s) => s.name)
}

/** redirectTarget returns the URL to navigate to, or undefined when it is not a usable absolute URL (or, given expected, not the consent's redirect address). */
export function redirectTarget(raw: string | undefined, expected?: string): string | undefined {
  if (!raw) return undefined
  try {
    const u = new URL(raw)
    if (u.protocol === 'javascript:' || u.protocol === 'data:' || u.protocol === 'vbscript:' || u.protocol === 'blob:') return undefined
    if (expected !== undefined) {
      // The server sends the browser to the redirect address the app registered, with the answer appended.
      const e = new URL(expected)
      if (u.protocol !== e.protocol || u.host !== e.host || u.pathname !== e.pathname) return undefined
    }
    return raw
  } catch {
    return undefined
  }
}
