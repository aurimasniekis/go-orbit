import { describe, expect, it } from 'vitest'
import { DEFAULT_AFTER_SIGN_IN, safeNext, signInErrorText, stepFor } from './signin'

describe('sign-in steps', () => {
  it('starts at the password step without a session', () => {
    expect(stepFor(undefined)).toBe('password')
    expect(stepFor({ authenticated: false, limit: '' })).toBe('password')
  })

  it('asks for the authenticator code after a password when two-factor is on', () => {
    expect(stepFor({ authenticated: true, limit: 'second_factor_required' })).toBe('code')
  })

  it('requires enrolment when the server demands two-factor', () => {
    expect(stepFor({ authenticated: true, limit: 'totp_enrollment_required' })).toBe('enroll')
  })

  it('is done once the session is complete', () => {
    expect(stepFor({ authenticated: true, limit: '' })).toBe('done')
    expect(stepFor({ authenticated: true })).toBe('done')
  })
})

describe('safeNext', () => {
  it('keeps same-origin paths with query and hash', () => {
    expect(safeNext('/inbox')).toBe('/inbox')
    expect(safeNext('/views/diy?layout=board#x')).toBe('/views/diy?layout=board#x')
  })

  it('falls back to Today for anything that could leave the origin or loop', () => {
    for (const bad of [undefined, null, '', 'inbox', 'https://evil.example', '//evil.example', '/\\evil.example', '/%2fevil.example', '/%5Cevil', 'javascript:alert(1)', '/sign-in', '/sign-in?next=/x', '/api/v1/auth/sign-out', '/foo\nbar']) {
      expect(safeNext(bad), String(bad)).toBe(DEFAULT_AFTER_SIGN_IN)
    }
  })
})

describe('sign-in error codes', () => {
  it('maps known codes to fixed text and unknown ones to a generic message', () => {
    expect(signInErrorText('oidc_denied')).toBe('Single sign-on was cancelled.')
    expect(signInErrorText('<script>')).toBe('Sign-in failed. Try again.')
    expect(signInErrorText(undefined)).toBeUndefined()
  })
})
