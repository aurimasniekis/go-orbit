import { describe, expect, it } from 'vitest'
import type { Account } from './api'
import { createPayload, emptyCalDAVForm, hasChanges, initialEdit, isPrivateNetworkRefusal, patchPayload, urlProblem, validateCalDAV } from './form'

const account = { id: 'cal_1', provider: 'caldav', display_name: 'Fastmail', server_url: 'https://caldav.fastmail.com', username: 'ann@fastmail.com', default_calendar_id: '/a/', default_calendar_name: 'Home', calendars: [], status: 'needs_reauth', links: 0, revision: 2 } as unknown as Account

describe('create payload', () => {
  it('trims, leaves optional fields out and sends the password untouched', () => {
    const f = { ...emptyCalDAVForm('fastmail'), username: ' ann@fastmail.com ', password: ' abcd efgh ' }
    expect(createPayload(f)).toEqual({ server_url: 'https://caldav.fastmail.com', username: 'ann@fastmail.com', password: ' abcd efgh ' })
    expect(createPayload({ ...f, displayName: ' Mine ' })).toMatchObject({ display_name: 'Mine' })
  })

  it('validates before sending', () => {
    expect(validateCalDAV(emptyCalDAVForm('icloud'))).toEqual({ username: 'Enter your user name', password: 'Enter an app password' })
    expect(validateCalDAV({ ...emptyCalDAVForm('icloud'), username: 'a', password: 'b' })).toEqual({})
    expect(urlProblem('https://cloud.example.com/remote.php/dav')).toMatch(/Replace/)
    expect(urlProblem('ftp://x.org')).toMatch(/http/)
    expect(urlProblem('https://u:p@x.org')).toMatch(/user name/)
    expect(urlProblem('nope')).toMatch(/full address/)
  })

  it('accepts plain http only for a server on the local network, like the server', () => {
    for (const ok of ['http://192.168.1.20:5232', 'http://10.0.0.2', 'http://127.0.0.1:8080', 'http://localhost:5232', 'http://nas', 'http://radicale.lan', 'http://nas.local/dav', 'http://cal.home.arpa', 'http://dav.internal', 'http://[::1]:5232', 'https://caldav.fastmail.com']) {
      expect(urlProblem(ok), ok).toBeUndefined()
    }
    for (const bad of ['http://caldav.fastmail.com', 'http://8.8.8.8', 'http://dav.example.org']) expect(urlProblem(bad), bad).toMatch(/Use https/)
  })
})

describe('patch payload', () => {
  it('never includes the password unless a new one was typed', () => {
    const e = initialEdit(account)
    expect(patchPayload(account, e)).toEqual({})
    expect(hasChanges(patchPayload(account, e))).toBe(false)
    expect(patchPayload(account, { ...e, displayName: 'Work' })).toEqual({ display_name: 'Work' })
    expect('password' in patchPayload(account, { ...e, displayName: 'Work' })).toBe(false)
    expect(patchPayload(account, { ...e, password: 'new-app-pw' })).toEqual({ password: 'new-app-pw' })
  })

  it('sends only changed fields', () => {
    const e = { ...initialEdit(account), defaultCalendarId: '/b/', serverUrl: 'https://other.example.org', username: 'bob' }
    expect(patchPayload(account, e)).toEqual({ default_calendar_id: '/b/', server_url: 'https://other.example.org', username: 'bob' })
  })

  it('google accounts only change name and default calendar', () => {
    const g = { ...account, provider: 'google', server_url: undefined } as unknown as Account
    expect(patchPayload(g, { ...initialEdit(g), displayName: 'G', username: 'x', password: 'y', serverUrl: 'https://z' })).toEqual({ display_name: 'G' })
  })
})

describe('private network refusal', () => {
  it('spots the server messages', () => {
    expect(isPrivateNetworkRefusal('points to a private, local or cloud metadata address; private ranges can be allowed with calendar.allowed_cidrs')).toBe(true)
    expect(isPrivateNetworkRefusal('the calendar server could not be reached')).toBe(false)
    expect(isPrivateNetworkRefusal(undefined)).toBe(false)
  })
})
