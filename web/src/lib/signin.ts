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

/** The longest next path accepted; it mirrors MaxNextLen in internal/auth/safenext.go. */
const MAX_NEXT_LEN = 2048

/**
 * safeNext returns a same-origin path to continue to after sign-in. Anything
 * that could leave the origin (`//host`, `/\host`, schemes, encoded slashes)
 * or loop back to the sign-in page falls back to Today.
 */
export function safeNext(next: string | undefined | null): string {
  return checkedNext(next) ?? DEFAULT_AFTER_SIGN_IN
}

/**
 * checkedNext is safeNext without the fallback: the safe path, or undefined.
 * It mirrors SafeNext in internal/auth/safenext.go; both run
 * testdata/safe-next-vectors.json, so change them together.
 */
export function checkedNext(next: string | undefined | null): string | undefined {
  if (!next || typeof next !== 'string') return undefined
  if (next.length > MAX_NEXT_LEN || !next.startsWith('/') || next.startsWith('//')) return undefined
  if ([...next].some((ch) => ch.charCodeAt(0) <= 0x20 || ch.charCodeAt(0) >= 0x7f || ch === '\\')) return undefined
  // Characters the URL grammar excludes, and malformed percent escapes anywhere
  // (path, query or fragment): refuse them the same way as the Go side.
  if (/[<>"{}`^]/.test(next) || /%(?![0-9a-fA-F]{2})/.test(next)) return undefined
  let url: URL
  try {
    url = new URL(next, 'http://orbit.invalid')
  } catch {
    return undefined
  }
  if (url.origin !== 'http://orbit.invalid') return undefined
  const rawPath = next.split(/[?#]/, 1)[0]
  // The browser must not normalise the path into something else.
  if (url.pathname !== rawPath) return undefined
  const decoded: string[] = []
  if (rawPath !== '/') {
    for (const seg of rawPath.slice(1).split('/')) {
      let d: string
      try {
        d = decodeURIComponent(seg)
      } catch {
        return undefined
      }
      if (d === '' || d === '.' || d === '..' || d.includes('/') || d.includes('\\')) return undefined
      // A decoded control character (/a%0ab, /a%00, /%7f) is refused, as in Go.
      if ([...d].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)) return undefined
      decoded.push(d)
    }
  }
  if (decoded[0] === 'sign-in' || (decoded[0] === 'api' && decoded.length > 1)) return undefined
  return next
}

/** oidcStartHref is the single sign-on start link, carrying a safe `next` through the provider round trip. */
export function oidcStartHref(next: string | undefined | null): string {
  const safe = checkedNext(next)
  return '/api/v1/auth/oidc/start?purpose=login' + (safe ? `&next=${encodeURIComponent(safe)}` : '')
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
