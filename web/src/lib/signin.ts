import type { SessionInfo } from './session'

/** The steps of the sign-in screen. `done` means the session is complete. */
export type SignInStep = 'password' | 'code' | 'enroll' | 'done'

/**
 * stepFor derives the sign-in step from the session the server returned:
 * a password sign-in may still need the authenticator code, or (when the
 * configuration requires two-factor) an authenticator to be enrolled.
 */
export function stepFor(s: Pick<SessionInfo, 'authenticated' | 'limit'> | undefined): SignInStep {
  if (s?.limit === 'second_factor_required') return 'code'
  if (s?.limit === 'totp_enrollment_required') return 'enroll'
  if (s?.authenticated) return 'done'
  return 'password'
}

export const DEFAULT_AFTER_SIGN_IN = '/today'

/**
 * safeNext returns a same-origin path to continue to after sign-in. Anything
 * that could leave the origin (`//host`, `/\host`, schemes, encoded slashes)
 * or loop back to the sign-in page falls back to Today.
 */
export function safeNext(next: string | undefined | null): string {
  if (!next || typeof next !== 'string') return DEFAULT_AFTER_SIGN_IN
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return DEFAULT_AFTER_SIGN_IN
  if (next.includes('\\') || [...next].some((ch) => ch.charCodeAt(0) < 0x20)) return DEFAULT_AFTER_SIGN_IN
  if (/^\/(%2f|%5c)/i.test(next)) return DEFAULT_AFTER_SIGN_IN
  let url: URL
  try {
    url = new URL(next, 'http://orbit.invalid')
  } catch {
    return DEFAULT_AFTER_SIGN_IN
  }
  if (url.origin !== 'http://orbit.invalid') return DEFAULT_AFTER_SIGN_IN
  if (url.pathname === '/sign-in' || url.pathname.startsWith('/api/')) return DEFAULT_AFTER_SIGN_IN
  return url.pathname + url.search + url.hash
}

const errorText: Record<string, string> = {
  oidc_unlinked: 'That single sign-on account is not linked to an Orbit user. Sign in with your password and link it from Security settings, or ask an administrator.',
  oidc_expired: 'The single sign-on attempt expired. Start again.',
  oidc_denied: 'Single sign-on was cancelled.',
  oidc_failed: 'Single sign-on failed. Try again, or use your password if it is enabled.',
  oidc_unavailable: 'The identity provider could not be reached. Try again later, or ask an administrator about break-glass access.',
  sign_in_first: 'Sign in before linking a single sign-on account.',
}

/** signInErrorText maps an `?error=` code from a redirect to fixed text; unknown codes get a generic message. */
export function signInErrorText(code: string | undefined | null): string | undefined {
  if (!code) return undefined
  return errorText[code] ?? 'Sign-in failed. Try again.'
}
