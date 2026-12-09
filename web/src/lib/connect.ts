import type { components } from '@/lib/api/schema.gen'

export type OAuthConsent = components['schemas']['OAuthConsent']
export type OAuthScopeInfo = components['schemas']['OAuthScopeInfo']

/**
 * initialSelection is what the consent page ticks first: the scopes the app
 * asks for plus the ones granted to it before, limited to permissions this
 * account can give. Required scopes are always on. (The server's own
 * preselection can miss a newly requested scope after an earlier consent, so
 * the page merges the two.)
 */
export function initialSelection(c: Pick<OAuthConsent, 'scopes' | 'requested_scopes' | 'preselected_scopes'>): string[] {
  const want = new Set<string>([...c.requested_scopes, ...c.preselected_scopes])
  return c.scopes.filter((s) => s.available && (s.required || want.has(s.name))).map((s) => s.name)
}

/** redirectTarget returns the URL to navigate to, or undefined when it is not a usable absolute URL. */
export function redirectTarget(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  try {
    const u = new URL(raw)
    if (u.protocol === 'javascript:' || u.protocol === 'data:' || u.protocol === 'vbscript:' || u.protocol === 'blob:') return undefined
    return raw
  } catch {
    return undefined
  }
}
