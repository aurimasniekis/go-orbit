import { describe, expect, it } from 'vitest'
import vectors from '../../../testdata/safe-next-vectors.json'
import { checkedNext, DEFAULT_AFTER_SIGN_IN, oidcStartHref, safeNext, signInErrorText, stepFor } from './signin'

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

describe('shared safe-next vectors (testdata/safe-next-vectors.json)', () => {
  it('accepts and refuses the same paths as the Go implementation', () => {
    expect(vectors.length).toBeGreaterThan(20)
    for (const v of vectors) {
      expect(checkedNext(v.next), String(v.next)).toBe(v.ok ? v.next : undefined)
    }
  })
})

describe('oidcStartHref', () => {
  it('carries a safe next and drops an unsafe one', () => {
    expect(oidcStartHref('/connect?request=x')).toBe('/api/v1/auth/oidc/start?purpose=login&next=%2Fconnect%3Frequest%3Dx')
    expect(oidcStartHref('https://evil.example')).toBe('/api/v1/auth/oidc/start?purpose=login')
    expect(oidcStartHref(undefined)).toBe('/api/v1/auth/oidc/start?purpose=login')
  })
})

describe('sign-in error codes', () => {
  it('maps known codes to fixed text and unknown ones to a generic message', () => {
    expect(signInErrorText('oidc_denied')).toBe('Single sign-on was cancelled.')
    expect(signInErrorText('<script>')).toBe('Sign-in failed. Try again.')
    expect(signInErrorText(undefined)).toBeUndefined()
  })
})
